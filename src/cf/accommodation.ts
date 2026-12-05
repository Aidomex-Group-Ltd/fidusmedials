// src/cf/accommodation.ts
// Configurable accommodation packages, ward/room/bed hierarchy and
// admission-time billing.
//
// Design rules:
//   * Package prices/benefits live in D1 and are editable by administrators.
//   * The agreed rate is snapshotted onto the admission, so later price edits
//     never rewrite an existing stay's bill.
//   * Billable nights are derived from the actual admission/discharge times.
//   * Invoicing is idempotent: an admission with an invoice_id is never billed
//     twice.

import * as auth from './auth';
import * as records from './patient_records';
import {
  calculateNights,
  calculateAccommodationCharge,
  buildAccommodationBreakdown,
  toDate,
} from './accommodation_math';

type Ctx = ExecutionContext;

const DB = (): any => (auth as any).getEnv?.()?.DB;
const uid = (p = 'acc_') => p + crypto.randomUUID().replace(/-/g, '');
const rows = (res: any): any[] => (Array.isArray(res) ? res : res?.results || []);

const ok = (data: any, status = 200) => ({ status, json: { success: true, data } });
const err = (message: string, status = 400) => ({ status, json: { success: false, message } });

const ADMIN_ROLES = ['System Administrator', 'Administrator', 'Facility Administrator'];

async function requireAdmin(ctx: Ctx, token: string | null, ip?: string) {
  return auth.requireRole(ctx, token, ADMIN_ROLES, ip);
}

async function requireStaff(ctx: Ctx, token: string | null, ip?: string) {
  const a = await auth.requireAuth(ctx, token, ip);
  if (!a.ok) return a;
  if (a.user!.role === 'Patient') {
    return { ok: false, status: 403, json: { success: false, message: 'Staff access required.' } } as any;
  }
  return a;
}

function actorOf(user: any) {
  return { id: user.sub, email: user.email, role: user.role };
}

function parseList(value: any): any[] {
  if (!value) return [];
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeServices(input: any): string[] {
  if (Array.isArray(input)) return input.map((v) => String(v).trim()).filter(Boolean);
  if (typeof input === 'string') return input.split(/[\n,]+/).map((v) => v.trim()).filter(Boolean);
  return [];
}

function dateOnly(value: any): string | null {
  const d = toDate(value);
  if (!d) return null;
  return d.toISOString().slice(0, 10);
}

function dateTime(value: any): string | null {
  const d = toDate(value);
  return d ? d.toISOString() : null;
}

function mapPackage(row: any) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description || '',
    nightlyRate: Number(row.nightly_rate || 0),
    currency: row.currency || 'UGX',
    includedServices: parseList(row.included_services),
    maxOccupancy: Number(row.max_occupancy || 1),
    effectiveFrom: row.effective_from,
    active: !!row.active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWard(row: any) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    category: row.category || null,
    floor: row.floor || null,
    active: !!row.active,
  };
}

function mapRoom(row: any) {
  return {
    id: row.id,
    wardId: row.ward_id,
    roomNumber: row.room_number,
    roomType: row.room_type || null,
    floor: row.floor || null,
    active: !!row.active,
  };
}

// ---------------------------------------------------------------------------
// Runtime flags (public)
// ---------------------------------------------------------------------------

/**
 * Lets the SPA decide, at runtime, whether credential-free testing is on for
 * this deployment. Production omits DISABLE_AUTH so this is false there.
 */
export async function getRuntimeConfig(_ctx?: Ctx) {
  const env = (auth as any).getEnv?.() || {};
  const authDisabled = env.NODE_ENV !== 'production' && env.DISABLE_AUTH === 'true';
  return ok({
    authDisabled,
    // Report the actual configured NODE_ENV honestly (never leak secrets).
    nodeEnv: env.NODE_ENV || 'unknown',
    environment: env.NODE_ENV === 'production' ? 'production' : 'development',
    accommodationBilling: true,
  });
}

// ---------------------------------------------------------------------------
// Accommodation packages (admin-configurable)
// ---------------------------------------------------------------------------

export async function listPackages(_ctx: Ctx, token: string | null, url: string | null, ip?: string) {
  const a = await requireStaff(_ctx, token, ip);
  if (!a.ok) return a;
  const activeOnly = (url ? new URL(url).searchParams.get('active') : '') === '1';
  const db = DB();
  const res = await db
    .prepare(
      `SELECT * FROM accommodation_packages
        WHERE (? = 0 OR active = 1)
        ORDER BY nightly_rate ASC, name ASC`,
    )
    .bind(activeOnly ? 1 : 0)
    .all();
  return ok({ items: rows(res).map(mapPackage) });
}

export async function savePackage(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();

  const code = String(body?.code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_');
  const name = String(body?.name || '').trim();
  const nightlyRate = Math.round(Number(body?.nightlyRate ?? body?.nightly_rate ?? 0));
  if (!name) return err('Package name is required.');
  if (!code) return err('Package code is required.');
  if (!Number.isFinite(nightlyRate) || nightlyRate < 0) return err('Nightly rate must be zero or greater.');

  const existingById = body?.id
    ? await db.prepare(`SELECT * FROM accommodation_packages WHERE id = ?`).bind(String(body.id)).first<any>()
    : null;
  const existingByCode = await db
    .prepare(`SELECT * FROM accommodation_packages WHERE code = ?`)
    .bind(code)
    .first<any>();
  const id = existingById?.id || existingByCode?.id || uid('pkg_');

  if (existingById && existingByCode && existingById.id !== existingByCode.id) {
    return err(`Package code ${code} is already used by another package.`, 409);
  }

  const included = normalizeServices(body?.includedServices ?? body?.included_services);
  const maxOccupancy = Math.max(1, Math.floor(Number(body?.maxOccupancy ?? body?.max_occupancy ?? 1)));
  const effectiveFrom =
    dateOnly(body?.effectiveFrom ?? body?.effective_from) || existingById?.effective_from || dateOnly(new Date());
  const active = body?.active === false || body?.active === 0 ? 0 : 1;
  const currency = String(body?.currency || existingById?.currency || 'UGX').toUpperCase().slice(0, 8);
  const description = String(body?.description || '').slice(0, 1000) || null;

  await db
    .prepare(
      `INSERT INTO accommodation_packages
         (id, code, name, description, nightly_rate, currency, included_services, max_occupancy,
          effective_from, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         code = excluded.code,
         name = excluded.name,
         description = excluded.description,
         nightly_rate = excluded.nightly_rate,
         currency = excluded.currency,
         included_services = excluded.included_services,
         max_occupancy = excluded.max_occupancy,
         effective_from = excluded.effective_from,
         active = excluded.active,
         updated_at = datetime('now')`,
    )
    .bind(
      id,
      code,
      name,
      description,
      nightlyRate,
      currency,
      JSON.stringify(included),
      maxOccupancy,
      effectiveFrom,
      active,
    )
    .run();

  await auth.audit(ctx, 'accommodation_package_saved', actorOf(a.user), id, 'accommodation_package', {
    code,
    nightlyRate,
    active,
  }, ip);

  const saved = await db.prepare(`SELECT * FROM accommodation_packages WHERE id = ?`).bind(id).first<any>();
  return ok({ package: mapPackage(saved) }, existingById || existingByCode ? 200 : 201);
}

// ---------------------------------------------------------------------------
// Wards, rooms and bed assignment
// ---------------------------------------------------------------------------

export async function listWards(_ctx: Ctx, token: string | null, ip?: string) {
  const a = await requireStaff(_ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  const [wardRes, roomRes, bedRes] = await Promise.all([
    db.prepare(`SELECT * FROM wards ORDER BY name ASC`).all(),
    db.prepare(`SELECT * FROM rooms ORDER BY room_number ASC`).all(),
    db
      .prepare(
        `SELECT rb.*, b.bed_number, b.status, b.ward_type
           FROM room_beds rb JOIN beds b ON b.id = rb.bed_id
          ORDER BY b.bed_number ASC`,
      )
      .all(),
  ]);

  const roomsByWard = new Map<string, any[]>();
  for (const room of rows(roomRes)) {
    const list = roomsByWard.get(room.ward_id) || [];
    list.push({ ...mapRoom(room), beds: [] });
    roomsByWard.set(room.ward_id, list);
  }

  for (const link of rows(bedRes)) {
    const wardRooms = roomsByWard.get(link.ward_id);
    if (!wardRooms) continue;
    const room = wardRooms.find((r) => r.id === link.room_id);
    if (!room) continue;
    room.beds.push({
      bedId: link.bed_id,
      bedNumber: link.bed_number,
      status: link.status,
      wardType: link.ward_type,
      packageId: link.package_id || null,
    });
  }

  return ok({
    items: rows(wardRes).map((ward) => ({ ...mapWard(ward), rooms: roomsByWard.get(ward.id) || [] })),
  });
}

export async function createWard(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const name = String(body?.name || '').trim();
  const code = String(body?.code || name)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_');
  if (!name || !code) return err('Ward name and code are required.');
  const id = String(body?.id || uid('ward_'));
  const db = DB();
  await db
    .prepare(
      `INSERT OR IGNORE INTO wards (id, code, name, category, floor, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))`,
    )
    .bind(id, code, name, String(body?.category || '').slice(0, 120) || null, String(body?.floor || '').slice(0, 80) || null)
    .run();
  const saved = await db.prepare(`SELECT * FROM wards WHERE code = ?`).bind(code).first<any>();
  await auth.audit(ctx, 'ward_saved', actorOf(a.user), saved?.id || id, 'ward', { code }, ip);
  return ok({ ward: mapWard(saved) }, 201);
}

export async function createRoom(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  const wardId = String(body?.wardId || body?.ward_id || '').trim();
  const roomNumber = String(body?.roomNumber || body?.room_number || '').trim();
  if (!wardId || !roomNumber) return err('Ward and room number are required.');
  const ward = await db.prepare(`SELECT * FROM wards WHERE id = ?`).bind(wardId).first<any>();
  if (!ward) return err('Ward not found.', 404);

  const id = String(body?.id || uid('room_'));
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO rooms (id, ward_id, room_number, room_type, floor, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))`,
      )
      .bind(id, wardId, roomNumber, String(body?.roomType || '').slice(0, 120) || null, String(body?.floor || ward.floor || '').slice(0, 80) || null)
      .run();
  } catch (e: any) {
    return err(e?.message || 'Could not create room.', 400);
  }
  const saved = await db
    .prepare(`SELECT * FROM rooms WHERE ward_id = ? AND room_number = ?`)
    .bind(wardId, roomNumber)
    .first<any>();
  await auth.audit(ctx, 'room_saved', actorOf(a.user), saved?.id || id, 'room', { wardId, roomNumber }, ip);
  return ok({ room: mapRoom(saved) }, 201);
}

export async function assignBed(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  const bedId = String(body?.bedId || body?.bed_id || '').trim();
  const wardId = String(body?.wardId || body?.ward_id || '').trim() || null;
  const roomId = String(body?.roomId || body?.room_id || '').trim() || null;
  const packageId = String(body?.packageId || body?.package_id || '').trim() || null;
  if (!bedId) return err('Select a bed to assign.');

  const bed = await db.prepare(`SELECT * FROM beds WHERE id = ?`).bind(bedId).first<any>();
  if (!bed) return err('Bed not found.', 404);
  if (roomId && wardId) {
    const room = await db.prepare(`SELECT * FROM rooms WHERE id = ? AND ward_id = ?`).bind(roomId, wardId).first<any>();
    if (!room) return err('That room does not belong to the selected ward.', 400);
  }
  if (packageId) {
    const pkg = await db.prepare(`SELECT id FROM accommodation_packages WHERE id = ?`).bind(packageId).first<any>();
    if (!pkg) return err('Accommodation package not found.', 404);
  }

  await db
    .prepare(
      `INSERT INTO room_beds (bed_id, ward_id, room_id, package_id, bed_kind, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(bed_id) DO UPDATE SET
         ward_id = excluded.ward_id,
         room_id = excluded.room_id,
         package_id = excluded.package_id,
         bed_kind = excluded.bed_kind,
         updated_at = datetime('now')`,
    )
    .bind(bedId, wardId, roomId, packageId, bed.ward_type || null)
    .run();

  await auth.audit(ctx, 'bed_assigned', actorOf(a.user), bedId, 'bed', { wardId, roomId, packageId }, ip);
  return ok({ bedId, wardId, roomId, packageId }, 201);
}

// ---------------------------------------------------------------------------
// Admissions + quotes
// ---------------------------------------------------------------------------

export async function listAdmissions(_ctx: Ctx, token: string | null, url: string | null, ip?: string) {
  const a = await requireStaff(_ctx, token, ip);
  if (!a.ok) return a;
  const activeOnly = (url ? new URL(url).searchParams.get('active') : '') === '1';
  const db = DB();
  const res = await db
    .prepare(
      `SELECT ba.*, u.name AS patient_name, p.patient_number,
              b.bed_number, b.ward_type, b.room_number,
              aa.package_code, aa.package_name, aa.nightly_rate, aa.currency AS acc_currency,
              aa.expected_discharge_at, aa.nights, aa.accommodation_total, aa.invoice_id
         FROM bed_admissions ba
         JOIN users u ON u.id = ba.patient_user_id
         LEFT JOIN patient_profiles p ON p.user_id = ba.patient_user_id
         LEFT JOIN beds b ON b.id = ba.bed_id
         LEFT JOIN admission_accommodations aa ON aa.admission_id = ba.id
        WHERE (? = 0 OR ba.discharged_at IS NULL)
        ORDER BY ba.admitted_at DESC LIMIT 200`,
    )
    .bind(activeOnly ? 1 : 0)
    .all();

  return ok({
    items: rows(res).map((row) => ({
      id: row.id,
      bedId: row.bed_id,
      bedNumber: row.bed_number,
      wardType: row.ward_type,
      roomNumber: row.room_number,
      patientUserId: row.patient_user_id,
      patientName: row.patient_name,
      patientNumber: row.patient_number,
      admittedAt: row.admitted_at,
      dischargedAt: row.discharged_at,
      expectedDischargeAt: row.expected_discharge_at,
      packageCode: row.package_code,
      packageName: row.package_name,
      nightlyRate: Number(row.nightly_rate || 0),
      currency: row.acc_currency || 'UGX',
      nights: row.nights == null ? null : Number(row.nights),
      accommodationTotal: row.accommodation_total == null ? null : Number(row.accommodation_total),
      invoiceId: row.invoice_id,
      notes: row.notes,
      dischargeNotes: row.discharge_notes,
    })),
  });
}

export async function quote(_ctx: Ctx, token: string | null, url: string | null, ip?: string) {
  const a = await requireStaff(_ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  const params = url ? new URL(url).searchParams : new URLSearchParams();
  const bedId = String(params.get('bedId') || '').trim();
  const packageId = String(params.get('packageId') || '').trim();
  const expectedDischargeAt = params.get('expectedDischargeAt');
  const explicitNights = Number(params.get('nights') || 0);

  const bed = bedId ? await db.prepare(`SELECT * FROM beds WHERE id = ?`).bind(bedId).first<any>() : null;
  if (bedId && !bed) return err('Bed not found.', 404);

  const pkg = packageId
    ? await db.prepare(`SELECT * FROM accommodation_packages WHERE id = ? AND active = 1`).bind(packageId).first<any>()
    : null;
  if (packageId && !pkg) return err('Accommodation package is not available.', 404);

  const nightlyRate = pkg ? Number(pkg.nightly_rate || 0) : Number(bed?.daily_rate || 0);
  const nights = explicitNights > 0
    ? Math.floor(explicitNights)
    : calculateNights(bed?.admitted_at || new Date(), expectedDischargeAt || new Date());

  return ok({
    ...buildAccommodationBreakdown({
      packageName: pkg?.name,
      packageCode: pkg?.code,
      nightlyRate,
      nights,
      currency: pkg?.currency || bed?.currency || 'UGX',
    }),
    bedId: bed?.id || null,
    expectedDischargeAt: expectedDischargeAt || null,
  });
}

/**
 * Freeze the chosen package/rate onto an admission. Called by the bed
 * admission flow immediately after the admission row is created.
 */
export async function attachAdmissionAccommodation(
  _ctx: Ctx,
  admissionId: string,
  bed: any,
  body: any,
  ip?: string,
) {
  const rawPackage = String(body?.packageId || body?.package_id || body?.packageCode || '').trim();
  if (!rawPackage) return null;
  const db = DB();
  const pkg = await db
    .prepare(
      `SELECT * FROM accommodation_packages
        WHERE active = 1 AND (id = ? OR code = ?)
        LIMIT 1`,
    )
    .bind(rawPackage, rawPackage.toUpperCase())
    .first<any>();
  if (!pkg) throw new Error('Selected accommodation package is not available.');

  const expected = dateTime(body?.expectedDischargeAt || body?.expected_discharge_at);
  const included = parseList(pkg.included_services);

  await db
    .prepare(
      `INSERT INTO admission_accommodations
         (admission_id, package_id, package_code, package_name, nightly_rate, currency,
          included_services_json, expected_discharge_at, period_start_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT admitted_at FROM bed_admissions WHERE id=?), datetime('now')), datetime('now'), datetime('now'))
       ON CONFLICT(admission_id) DO UPDATE SET
         package_id = excluded.package_id,
         package_code = excluded.package_code,
         package_name = excluded.package_name,
         nightly_rate = excluded.nightly_rate,
         currency = excluded.currency,
         included_services_json = excluded.included_services_json,
         expected_discharge_at = excluded.expected_discharge_at,
         period_start_at = COALESCE(admission_accommodations.period_start_at, excluded.period_start_at),
         updated_at = datetime('now')`,
    )
    .bind(
      admissionId,
      pkg.id,
      pkg.code,
      pkg.name,
      Number(pkg.nightly_rate || 0),
      pkg.currency || 'UGX',
      JSON.stringify(included),
      expected,
      admissionId,
    )
    .run();

  await auth.audit(_ctx, 'admission_accommodation_attached', { id: 'system', email: 'system', role: 'system' }, admissionId, 'bed_admission', {
    packageId: pkg.id,
    packageCode: pkg.code,
    nightlyRate: Number(pkg.nightly_rate || 0),
    expectedDischargeAt: expected,
  }, ip);

  return {
    packageId: pkg.id,
    packageCode: pkg.code,
    packageName: pkg.name,
    nightlyRate: Number(pkg.nightly_rate || 0),
    currency: pkg.currency || 'UGX',
    includedServices: included,
    expectedDischargeAt: expected,
  };
}

/**
 * Calculate the final accommodation charge and issue an invoice exactly once.
 * Returns the breakdown the UI shows on discharge.
 */
export async function finalizeAdmissionAccommodation(
  ctx: Ctx,
  params: { bed: any; actor: any; dischargedAt?: any; notes?: string | null; ip?: string },
) {
  const { bed, actor, dischargedAt, ip } = params;
  const db = DB();
  const admission = await db
    .prepare(
      `SELECT * FROM bed_admissions
        WHERE bed_id = ? AND discharged_at IS NULL
        ORDER BY admitted_at DESC LIMIT 1`,
    )
    .bind(bed.id)
    .first<any>();
  if (!admission) return null;

  const acc = await db
    .prepare(`SELECT * FROM admission_accommodations WHERE admission_id = ?`)
    .bind(admission.id)
    .first<any>();
  if (!acc) {
    return {
      admissionId: admission.id,
      packageName: null,
      packageCode: null,
      nightlyRate: 0,
      nights: 0,
      total: 0,
      currency: 'UGX',
      invoiceId: null,
      invoiceNumber: null,
      message: 'No accommodation package was attached to this admission.',
    };
  }

  const periodStart = toDate((acc as any).period_start_at) || toDate(admission.admitted_at) || new Date();
  const nights = calculateNights(periodStart, dischargedAt || new Date());
  const total = calculateAccommodationCharge(acc.nightly_rate, nights);
  const currency = acc.currency || 'UGX';

  if (acc.invoice_id) {
    return {
      ...buildAccommodationBreakdown({
        packageName: acc.package_name,
        packageCode: acc.package_code,
        nightlyRate: Number(acc.nightly_rate || 0),
        nights,
        currency,
      }),
      admissionId: admission.id,
      invoiceId: acc.invoice_id,
      invoiceNumber: null,
      alreadyInvoiced: true,
    };
  }

  if (total <= 0) {
    await db
      .prepare(
        `UPDATE admission_accommodations
            SET nights = ?, accommodation_total = ?, updated_at = datetime('now')
          WHERE admission_id = ?`,
      )
      .bind(nights, total, admission.id)
      .run();
    return {
      ...buildAccommodationBreakdown({
        packageName: acc.package_name,
        packageCode: acc.package_code,
        nightlyRate: Number(acc.nightly_rate || 0),
        nights,
        currency,
      }),
      admissionId: admission.id,
      invoiceId: null,
      invoiceNumber: null,
    };
  }

  const invoiceId = uid('inv_');
  const invoiceNumber = 'INV-' + Date.now().toString(36).toUpperCase();
  const patientRefRow = await db
    .prepare(`SELECT patient_number FROM patient_profiles WHERE user_id = ?`)
    .bind(admission.patient_user_id)
    .first<any>();
  const patientRef = patientRefRow?.patient_number || null;
  const description = `${acc.package_name || 'Accommodation'} — ${nights} night(s) @ ${currency} ${Number(acc.nightly_rate || 0).toLocaleString()}`;
  const itemsJson = JSON.stringify([
    {
      description,
      quantity: nights,
      unit_price: Number(acc.nightly_rate || 0),
      amount: total,
    },
  ]);

  // The invoice and the admission snapshot are written atomically so a retry
  // cannot bill the same stay twice.
  await db.batch([
    db
      .prepare(
        `INSERT INTO invoices
           (id, number, patient_user_id, patient_ref, appointment_id, facility, service, items_json,
            subtotal, discount, tax, total, amount_paid, currency, status, issued_at, due_at,
            created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, 'Accommodation', ?, ?, 0, 0, ?, 0, ?, 'issued',
                 datetime('now'), NULL, ?, datetime('now'), datetime('now'))`,
      )
      .bind(
        invoiceId,
        invoiceNumber,
        admission.patient_user_id,
        patientRef,
        'Fidus Medical Center',
        itemsJson,
        total,
        total,
        currency,
        actor?.sub || null,
      ),
    db
      .prepare(
        `UPDATE admission_accommodations
            SET nights = ?, accommodation_total = ?, invoice_id = ?, updated_at = datetime('now')
          WHERE admission_id = ?`,
      )
      .bind(nights, total, invoiceId, admission.id),
  ]);

  try {
    await records.notifyPatient(
      ctx,
      {
        type: 'patient.invoice.issued',
        patientUserId: admission.patient_user_id,
        title: 'Accommodation invoice issued',
        message: `${invoiceNumber} — ${currency} ${total.toLocaleString()} for ${nights} night(s) (${acc.package_name || 'accommodation'}).`,
        relatedType: 'invoice',
        relatedId: invoiceId,
        actorName: actor?.email || 'Care team',
      },
      ip,
    );
  } catch {
    // Notification failure must not roll back billing.
  }

  await auth.audit(ctx, 'accommodation_invoiced', actorOf(actor), admission.id, 'bed_admission', {
    invoiceId,
    invoiceNumber,
    nights,
    nightlyRate: Number(acc.nightly_rate || 0),
    total,
  }, ip);

  return {
    ...buildAccommodationBreakdown({
      packageName: acc.package_name,
      packageCode: acc.package_code,
      nightlyRate: Number(acc.nightly_rate || 0),
      nights,
      currency,
    }),
    admissionId: admission.id,
    invoiceId,
    invoiceNumber,
  };
}


export async function changeAccommodationCategory(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireStaff(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  const admissionId = String(body?.admissionId || body?.admission_id || '').trim();
  const rawPackage = String(body?.packageId || body?.package_id || body?.packageCode || '').trim();
  if (!admissionId) return err('admissionId is required.');
  if (!rawPackage) return err('packageId is required.');
  const admission = await db.prepare(`SELECT * FROM bed_admissions WHERE id=?`).bind(admissionId).first<any>();
  if (!admission) return err('Admission not found.', 404);
  if (admission.discharged_at) return err('Cannot change accommodation category for a discharged admission.', 409);
  const acc = await db.prepare(`SELECT * FROM admission_accommodations WHERE admission_id=?`).bind(admissionId).first<any>();
  if (!acc) return err('No accommodation package is attached to this admission.', 409);
  if (acc.invoice_id) return err('This admission has already been billed. Category cannot be changed after invoicing.', 409);
  const pkg = await db.prepare(`SELECT * FROM accommodation_packages WHERE active=1 AND (id=? OR code=?)`).bind(rawPackage, rawPackage.toUpperCase()).first<any>();
  if (!pkg) return err('Selected accommodation package is not available.', 404);
  if (pkg.id === acc.package_id) return err('Patient is already on this accommodation package.', 409);

  const changeAt = toDate(body?.effectiveAt || body?.effective_at || new Date()) || new Date();
  const periodStart = toDate(acc.period_start_at) || toDate(admission.admitted_at) || changeAt;
  if (changeAt.getTime() < periodStart.getTime()) return err('Effective change time cannot be before the current period start.', 400);
  const nights = calculateNights(periodStart, changeAt);
  const nightlyRate = Number(acc.nightly_rate || 0);
  const amount = calculateAccommodationCharge(nightlyRate, nights);
  const currency = acc.currency || 'UGX';
  const reason = String(body?.reason || '').slice(0, 500) || null;
  const patientRefRow = await db.prepare(`SELECT patient_number FROM patient_profiles WHERE user_id=?`).bind(admission.patient_user_id).first<any>();
  const patientRef = patientRefRow?.patient_number || null;

  const stmts: any[] = [];
  let invoiceId: string | null = null;
  let invoiceNumber: string | null = null;
  if (amount > 0) {
    invoiceId = uid('inv_');
    invoiceNumber = 'INV-' + Date.now().toString(36).toUpperCase();
    const description = `${acc.package_name || 'Accommodation'} (category change) — ${nights} night(s) @ ${currency} ${nightlyRate.toLocaleString()}`;
    const itemsJson = JSON.stringify([{ description, quantity: nights, unit_price: nightlyRate, amount, meta: { admissionId, fromPackageId: acc.package_id, toPackageId: pkg.id, periodStart: periodStart.toISOString(), periodEnd: changeAt.toISOString() } }]);
    stmts.push(db.prepare(`INSERT INTO invoices (id, number, patient_user_id, patient_ref, appointment_id, facility, service, items_json, subtotal, discount, tax, total, amount_paid, currency, status, issued_at, due_at, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, ?, 'Accommodation', ?, ?, 0, 0, ?, 0, ?, 'issued', datetime('now'), NULL, ?, datetime('now'), datetime('now'))`)
      .bind(invoiceId, invoiceNumber, admission.patient_user_id, patientRef, 'Fidus Medical Center', itemsJson, amount, amount, currency, a.user.sub));
  }
  const changeId = uid('accchg_');
  stmts.push(db.prepare(`INSERT INTO admission_accommodation_changes (id, admission_id, from_package_id, from_package_code, from_package_name, to_package_id, to_package_code, to_package_name, period_start_at, period_end_at, nights, nightly_rate, amount, currency, invoice_id, changed_by, reason, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`)
    .bind(changeId, admissionId, acc.package_id, acc.package_code, acc.package_name, pkg.id, pkg.code, pkg.name, periodStart.toISOString(), changeAt.toISOString(), nights, nightlyRate, amount, currency, invoiceId, a.user.sub, reason));
  stmts.push(db.prepare(`UPDATE admission_accommodations SET previous_package_id=?, package_id=?, package_code=?, package_name=?, nightly_rate=?, currency=?, included_services_json=?, period_start_at=?, change_reason=?, updated_at=datetime('now') WHERE admission_id=?`)
    .bind(acc.package_id, pkg.id, pkg.code, pkg.name, Number(pkg.nightly_rate||0), pkg.currency||'UGX', JSON.stringify(parseList(pkg.included_services)), changeAt.toISOString(), reason, admissionId));

  await db.batch(stmts);
  await auth.audit(ctx, 'accommodation_category_changed', actorOf(a.user), admissionId, 'bed_admission', { fromPackageId: acc.package_id, fromPackageCode: acc.package_code, toPackageId: pkg.id, toPackageCode: pkg.code, nights, amount, currency, invoiceId, reason }, ip);
  return ok({ admissionId, changeId, from: { id: acc.package_id, code: acc.package_code, name: acc.package_name, nightlyRate }, to: { id: pkg.id, code: pkg.code, name: pkg.name, nightlyRate: Number(pkg.nightly_rate||0) }, period: { start: periodStart.toISOString(), end: changeAt.toISOString(), nights, amount, currency, invoiceId, invoiceNumber } });
}
// ---------------------------------------------------------------------------
// Service catalogue (admin-configurable)
// ---------------------------------------------------------------------------

function mapService(row: any) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    category: row.category,
    department: row.department || null,
    unitPrice: Number(row.unit_price || 0),
    currency: row.currency || 'UGX',
    active: !!row.active,
    effectiveFrom: row.effective_from,
  };
}

export async function listServices(_ctx: Ctx, token: string | null, url: string | null, ip?: string) {
  const a = await requireStaff(_ctx, token, ip);
  if (!a.ok) return a;
  const category = (url ? new URL(url).searchParams.get('category') : '') || '';
  const res = await DB()
    .prepare(
      `SELECT * FROM service_catalog
        WHERE (? = '' OR category = ?)
        ORDER BY category ASC, name ASC`,
    )
    .bind(category, category)
    .all();
  return ok({ items: rows(res).map(mapService) });
}

export async function saveService(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  const code = String(body?.code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_');
  const name = String(body?.name || '').trim();
  const category = String(body?.category || '').trim();
  const unitPrice = Math.round(Number(body?.unitPrice ?? body?.unit_price ?? 0));
  if (!code || !name || !category) return err('Service code, name and category are required.');
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return err('Unit price must be zero or greater.');

  const existingByCode = await db.prepare(`SELECT * FROM service_catalog WHERE code = ?`).bind(code).first<any>();
  const id = String(body?.id || existingByCode?.id || uid('svc_'));
  const active = body?.active === false || body?.active === 0 ? 0 : 1;

  await db
    .prepare(
      `INSERT INTO service_catalog
         (id, code, name, category, department, unit_price, currency, active, effective_from, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         code = excluded.code,
         name = excluded.name,
         category = excluded.category,
         department = excluded.department,
         unit_price = excluded.unit_price,
         currency = excluded.currency,
         active = excluded.active,
         effective_from = excluded.effective_from,
         updated_at = datetime('now')`,
    )
    .bind(
      id,
      code,
      name,
      category,
      String(body?.department || '').slice(0, 120) || null,
      unitPrice,
      String(body?.currency || 'UGX').toUpperCase().slice(0, 8),
      active,
      dateOnly(body?.effectiveFrom ?? body?.effective_from) || existingByCode?.effective_from || dateOnly(new Date()),
    )
    .run();

  await auth.audit(ctx, 'service_saved', actorOf(a.user), id, 'service', { code, unitPrice, active }, ip);
  const saved = await db.prepare(`SELECT * FROM service_catalog WHERE id = ?`).bind(id).first<any>();
  return ok({ service: mapService(saved) }, existingByCode ? 200 : 201);
}
