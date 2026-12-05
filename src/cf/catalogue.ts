// src/cf/catalogue.ts
// Centralized pricing catalogue backed by the Fidus Master Price List.
//
// The workbook is imported through `importCatalogue` (dry-run first, then a
// staged, set-based commit). Every price mutation writes catalogue_price_history
// and an audit event. Invoices and clinical orders snapshot the catalogue
// identity and the applicable price so historical records never change when a
// price is edited later.

import * as auth from './auth';
import {
  buildInvoiceLine,
  canManageFacilityPrices,
  canManageGlobalPrices,
  CATEGORY_BY_CODE,
  CATEGORY_BY_NAME,
  CURRENCY,
  isSelectablePrice,
  normalizeCode,
  normalizeName,
  normalizePriceStatus,
  normalizeUnit,
  parsePrice,
  prepareImportRows,
  resolveEffectivePrice,
  PRICE_STATUS,
} from './catalogue_core';

type Ctx = ExecutionContext;

const DB = (): any => (auth as any).getEnv?.()?.DB;
const rows = (res: any): any[] => (Array.isArray(res) ? res : res?.results || []);
const uid = (p = 'cat_') => p + crypto.randomUUID().replace(/-/g, '');
const nowDate = () => new Date().toISOString().slice(0, 10);

const ok = (data: any, status = 200) => ({ status, json: { success: true, data } });
const err = (message: string, status = 400) => ({ status, json: { success: false, message } });

function actorOf(user: any) {
  return { id: user.sub, email: user.email, role: user.role };
}

import { AUTH_BYPASS_USER_ID } from './auth/bypass';
// Foreign-key-safe actor reference. The credential-free staging bypass uses a
// synthetic identity that has no `users` row, so FK columns that reference
// users(id) must store NULL for it. The audit log keeps the synthetic id.
function actorRef(user: any): string | null {
  const id = user?.sub;
  if (!id || id === AUTH_BYPASS_USER_ID) return null;
  return id;
}

async function requireStaff(ctx: Ctx, token: string | null, ip?: string) {
  const a = await auth.requireAuth(ctx, token, ip);
  if (!a.ok) return a;
  if (a.user!.role === 'Patient') {
    return { ok: false, status: 403, json: { success: false, message: 'Staff access required.' } } as any;
  }
  return a;
}

async function requireGlobalAdmin(ctx: Ctx, token: string | null, ip?: string) {
  const a = await auth.requireAuth(ctx, token, ip);
  if (!a.ok) return a;
  if (!canManageGlobalPrices(a.user!.role)) {
    return { ok: false, status: 403, json: { success: false, message: 'Only a System Administrator may change global prices.' } } as any;
  }
  return a;
}

async function requireFacilityAdmin(ctx: Ctx, token: string | null, ip?: string) {
  const a = await auth.requireAuth(ctx, token, ip);
  if (!a.ok) return a;
  if (!canManageFacilityPrices(a.user!.role)) {
    return { ok: false, status: 403, json: { success: false, message: 'Facility administrator access required for price overrides.' } } as any;
  }
  return a;
}

function todayString(value: any, fallback: string | null = null): string | null {
  if (!value) return fallback;
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : fallback;
}

async function resolveFacility(db: any, requested?: string | null) {
  const id = String(requested || 'fac_default').trim() || 'fac_default';
  const found = await db.prepare(`SELECT * FROM facilities WHERE id = ?`).bind(id).first<any>();
  if (found) return found;
  return db.prepare(`SELECT * FROM facilities ORDER BY active DESC, name ASC LIMIT 1`).first<any>();
}

function mapItem(row: any) {
  const override = row.override_id
    ? {
        id: row.override_id,
        unit_price: row.override_price,
        price_min: row.override_price_min,
        price_max: row.override_price_max,
        currency: row.override_currency,
        active: row.override_active,
      }
    : null;
  const effective = resolveEffectivePrice(row, override);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description || '',
    categoryCode: row.category_code,
    categoryName: row.category_name,
    department: row.department || null,
    unit: row.unit || null,
    unitPrice: effective.unitPrice,
    priceMin: effective.priceMin,
    priceMax: effective.priceMax,
    currency: effective.currency,
    priceStatus: effective.priceStatus,
    priceSource: effective.source,
    active: Number(row.active) === 1,
    effectiveFrom: row.effective_from,
    sourceSheet: row.source_sheet || null,
    sourceRow: row.source_row == null ? null : Number(row.source_row),
    globalPrice: row.unit_price == null ? null : Number(row.unit_price),
    overridePrice: row.override_price == null ? null : Number(row.override_price),
    hasOverride: Boolean(row.override_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapOverride(row: any) {
  return {
    id: row.id,
    facilityId: row.facility_id,
    facilityName: row.facility_name || null,
    itemId: row.item_id,
    itemCode: row.item_code || null,
    itemName: row.item_name || null,
    unitPrice: Number(row.unit_price || 0),
    priceMin: row.price_min == null ? null : Number(row.price_min),
    priceMax: row.price_max == null ? null : Number(row.price_max),
    currency: row.currency || CURRENCY,
    active: Number(row.active) === 1,
    effectiveFrom: row.effective_from,
    reason: row.reason || null,
    updatedBy: row.updated_by || null,
    updatedAt: row.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Read APIs
// ---------------------------------------------------------------------------

export async function listCatalogue(ctx: Ctx, token: string | null, url: string | null, ip?: string) {
  const a = await requireStaff(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);

  const params = url ? new URL(url).searchParams : new URLSearchParams();
  const facility = await resolveFacility(db, params.get('facilityId'));
  const facilityId = facility?.id || 'fac_default';

  const q = String(params.get('q') || '').trim();
  const category = String(params.get('category') || '').trim();
  const department = String(params.get('department') || '').trim();
  const code = String(params.get('code') || '').trim().toUpperCase();
  const priceStatus = String(params.get('priceStatus') || '').trim();
  const includeInactive = params.get('includeInactive') === '1' || params.get('all') === '1';
  const limit = Math.min(Math.max(Number(params.get('limit') || 50) || 50, 1), 200);
  const offset = Math.max(Number(params.get('offset') || 0) || 0, 0);
  const sort = String(params.get('sort') || 'name');
  const dir = String(params.get('dir') || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const orderBy = {
    name: 'ci.name',
    code: 'ci.code',
    price: 'COALESCE(fpo.unit_price, ci.unit_price)',
    category: 'ci.category_name',
    updated: 'ci.updated_at',
  }[sort] || 'ci.name';

  const where: string[] = [];
  const binds: any[] = [];
  if (q) {
    where.push('(ci.name LIKE ? OR ci.code LIKE ? OR ci.description LIKE ?)');
    const like = `%${q}%`;
    binds.push(like, like, like);
  }
  if (category) {
    where.push('(ci.category_code = ? OR ci.category_name = ?)');
    binds.push(category, category);
  }
  if (department) {
    where.push('ci.department = ?');
    binds.push(department);
  }
  if (code) {
    where.push('ci.code = ?');
    binds.push(code);
  }
  if (priceStatus) {
    where.push('ci.price_status = ?');
    binds.push(priceStatus);
  }
  if (!includeInactive) {
    where.push('ci.active = 1');
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const baseFrom = `FROM catalogue_items ci
    LEFT JOIN facility_price_overrides fpo
      ON fpo.item_id = ci.id AND fpo.facility_id = ? AND fpo.active = 1`;
  const select = `SELECT ci.*,
      fpo.id AS override_id, fpo.unit_price AS override_price,
      fpo.price_min AS override_price_min, fpo.price_max AS override_price_max,
      fpo.currency AS override_currency, fpo.active AS override_active
    ${baseFrom}
    ${whereSql}
    ORDER BY ${orderBy} ${dir}, ci.code ASC
    LIMIT ? OFFSET ?`;

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS total ${baseFrom} ${whereSql}`)
    .bind(facilityId, ...binds)
    .first<any>();
  const result = await db
    .prepare(select)
    .bind(facilityId, ...binds, limit, offset)
    .all();

  return ok({
    facility: facility ? { id: facility.id, code: facility.code, name: facility.name } : null,
    items: rows(result).map(mapItem),
    total: Number(countRow?.total || 0),
    limit,
    offset,
  });
}

export async function getCatalogueMeta(ctx: Ctx, token: string | null, ip?: string) {
  const a = await requireStaff(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);

  const categories = rows(
    await db
      .prepare(
        `SELECT c.code AS category_code, c.name AS category_name, c.department,
                COUNT(ci.id) AS item_count,
                SUM(CASE WHEN ci.active = 1 THEN 1 ELSE 0 END) AS active_count
           FROM catalogue_categories c
           LEFT JOIN catalogue_items ci ON ci.category_code = c.code
          WHERE c.active = 1
          GROUP BY c.code, c.name, c.department, c.sort_order
          ORDER BY c.sort_order ASC, c.code ASC`,
      )
      .all(),
  ).map((row) => ({
    code: row.category_code,
    name: row.category_name,
    department: row.department || null,
    itemCount: Number(row.item_count || 0),
    activeCount: Number(row.active_count || 0),
  }));

  const departments = rows(
    await db
      .prepare(
        `SELECT department, COUNT(*) AS item_count,
                SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END) AS active_count
           FROM catalogue_items
          WHERE department IS NOT NULL AND department <> ''
          GROUP BY department ORDER BY department ASC`,
      )
      .all(),
  ).map((row) => ({
    name: row.department,
    itemCount: Number(row.item_count || 0),
    activeCount: Number(row.active_count || 0),
  }));

  const facilities = rows(await db.prepare(`SELECT * FROM facilities ORDER BY active DESC, name ASC`).all()).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    active: Number(row.active) === 1,
  }));

  return ok({ categories, departments, facilities });
}

export async function getCatalogueItem(ctx: Ctx, token: string | null, url: string | null, ip?: string) {
  const a = await requireStaff(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);
  const params = url ? new URL(url).searchParams : new URLSearchParams();
  const id = String(params.get('id') || '').trim();
  const code = normalizeCode(params.get('code') || '');
  if (!id && !code) return err('Provide an item id or code.');
  const facility = await resolveFacility(db, params.get('facilityId'));
  const facilityId = facility?.id || 'fac_default';

  const row = await db
    .prepare(
      `SELECT ci.*,
              fpo.id AS override_id, fpo.unit_price AS override_price,
              fpo.price_min AS override_price_min, fpo.price_max AS override_price_max,
              fpo.currency AS override_currency, fpo.active AS override_active
         FROM catalogue_items ci
         LEFT JOIN facility_price_overrides fpo
           ON fpo.item_id = ci.id AND fpo.facility_id = ? AND fpo.active = 1
        WHERE ${id ? 'ci.id = ?' : 'ci.code = ?'}`,
    )
    .bind(facilityId, id || code)
    .first<any>();
  if (!row) return err('Catalogue item not found.', 404);
  return ok({ item: mapItem(row) });
}

export async function listPriceHistory(ctx: Ctx, token: string | null, url: string | null, ip?: string) {
  const a = await requireFacilityAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);
  const params = url ? new URL(url).searchParams : new URLSearchParams();
  const itemId = String(params.get('itemId') || '').trim();
  const facilityId = String(params.get('facilityId') || '').trim();
  const limit = Math.min(Math.max(Number(params.get('limit') || 100) || 100, 1), 500);
  const where: string[] = [];
  const binds: any[] = [];
  if (itemId) {
    where.push('h.item_id = ?');
    binds.push(itemId);
  }
  if (facilityId) {
    where.push('h.facility_id = ?');
    binds.push(facilityId);
  }
  const result = await db
    .prepare(
      `SELECT h.*, ci.code AS item_code, ci.name AS item_name,
              f.name AS facility_name, u.email AS changed_by_email
         FROM catalogue_price_history h
         JOIN catalogue_items ci ON ci.id = h.item_id
         LEFT JOIN facilities f ON f.id = h.facility_id
         LEFT JOIN users u ON u.id = h.changed_by
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY h.changed_at DESC
        LIMIT ?`,
    )
    .bind(...binds, limit)
    .all();

  return ok({
    items: rows(result).map((row) => ({
      id: row.id,
      itemId: row.item_id,
      itemCode: row.item_code,
      itemName: row.item_name,
      facilityId: row.facility_id || null,
      facilityName: row.facility_name || null,
      scope: row.scope,
      oldPrice: row.old_price == null ? null : Number(row.old_price),
      newPrice: row.new_price == null ? null : Number(row.new_price),
      oldCurrency: row.old_currency || null,
      newCurrency: row.new_currency || null,
      reason: row.reason || null,
      changedBy: row.changed_by || null,
      changedByEmail: row.changed_by_email || null,
      changedAt: row.changed_at,
      source: row.source || null,
      importRunId: row.import_run_id || null,
    })),
  });
}

export async function listOverrides(ctx: Ctx, token: string | null, url: string | null, ip?: string) {
  const a = await requireStaff(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);
  const params = url ? new URL(url).searchParams : new URLSearchParams();
  const facilityId = String(params.get('facilityId') || '').trim();
  const itemId = String(params.get('itemId') || '').trim();
  const where: string[] = ['fpo.active = 1'];
  const binds: any[] = [];
  if (facilityId) {
    where.push('fpo.facility_id = ?');
    binds.push(facilityId);
  }
  if (itemId) {
    where.push('fpo.item_id = ?');
    binds.push(itemId);
  }
  const result = await db
    .prepare(
      `SELECT fpo.*, f.name AS facility_name, ci.code AS item_code, ci.name AS item_name
         FROM facility_price_overrides fpo
         JOIN facilities f ON f.id = fpo.facility_id
         JOIN catalogue_items ci ON ci.id = fpo.item_id
        WHERE ${where.join(' AND ')}
        ORDER BY f.name ASC, ci.name ASC
        LIMIT 500`,
    )
    .bind(...binds)
    .all();
  return ok({ items: rows(result).map(mapOverride) });
}

export async function listImportRuns(ctx: Ctx, token: string | null, url: string | null, ip?: string) {
  const a = await requireGlobalAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);
  const params = url ? new URL(url).searchParams : new URLSearchParams();
  const limit = Math.min(Math.max(Number(params.get('limit') || 25) || 25, 1), 100);
  const result = await db
    .prepare(
      `SELECT r.*, u.email AS started_by_email
         FROM catalogue_import_runs r
         LEFT JOIN users u ON u.id = r.started_by
        ORDER BY r.started_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all();
  return ok({
    items: rows(result).map((row) => ({
      id: row.id,
      sourceFile: row.source_file,
      workbookHash: row.workbook_hash,
      mode: row.mode,
      status: row.status,
      totalRows: Number(row.total_rows || 0),
      inserted: Number(row.inserted || 0),
      updated: Number(row.updated || 0),
      unchanged: Number(row.unchanged || 0),
      skipped: Number(row.skipped || 0),
      issues: row.issues_json ? JSON.parse(row.issues_json) : [],
      startedBy: row.started_by,
      startedByEmail: row.started_by_email || null,
      startedAt: row.started_at,
      finishedAt: row.finished_at || null,
    })),
  });
}

// ---------------------------------------------------------------------------
// Global price mutations (super administrator)
// ---------------------------------------------------------------------------

export async function saveCatalogueItem(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireGlobalAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);

  const code = normalizeCode(body?.code);
  const name = normalizeName(body?.name);
  const idInput = String(body?.id || '').trim();
  if (!code) return err('Item code is required.');
  if (!name) return err('Item name is required.');

  const existingById = idInput
    ? await db.prepare(`SELECT * FROM catalogue_items WHERE id = ?`).bind(idInput).first<any>()
    : null;
  const existingByCode = await db.prepare(`SELECT * FROM catalogue_items WHERE code = ?`).bind(code).first<any>();
  if (existingByCode && existingById && existingByCode.id !== existingById.id) {
    return err(`Code "${code}" already belongs to another catalogue item.`);
  }
  const existing = existingById || existingByCode;

  const categoryCode = String(body?.categoryCode || body?.category_code || body?.category || existing?.category_code || '')
    .trim()
    .toUpperCase();
  const category = CATEGORY_BY_CODE[categoryCode] || CATEGORY_BY_NAME[String(body?.categoryName || body?.category || '')] || null;
  if (!category) return err('A valid category is required.');

  const unitPriceRaw = body?.unitPrice ?? body?.unit_price;
  const parsed = parsePrice(unitPriceRaw);
  const unitPrice = parsed.kind === 'fixed' ? parsed.value : null;
  const priceMin = Number.isFinite(Number(body?.priceMin ?? body?.price_min))
    ? Math.round(Number(body?.priceMin ?? body?.price_min))
    : parsed.min;
  const priceMax = Number.isFinite(Number(body?.priceMax ?? body?.price_max))
    ? Math.round(Number(body?.priceMax ?? body?.price_max))
    : parsed.max;
  if (unitPrice !== null && unitPrice < 0) return err('Unit price must be zero or greater.');
  if (priceMin !== null && priceMin < 0) return err('Minimum price must be zero or greater.');
  if (priceMax !== null && priceMax < 0) return err('Maximum price must be zero or greater.');
  if (priceMin !== null && priceMax !== null && priceMin > priceMax) {
    return err('Minimum price cannot be greater than maximum price.');
  }

  let priceStatus = normalizePriceStatus(body?.priceStatus ?? body?.price_status ?? body?.status ?? existing?.price_status);
  if (unitPrice === null) priceStatus = PRICE_STATUS.VERIFY;
  const active = priceStatus === PRICE_STATUS.ACTIVE && unitPrice !== null && body?.active !== false && body?.active !== 0 ? 1 : 0;
  if (priceStatus === PRICE_STATUS.ACTIVE && unitPrice === null) {
    return err('An active price needs a fixed unit price.');
  }

  const currency = String(body?.currency || existing?.currency || CURRENCY).toUpperCase().slice(0, 8);
  const effectiveFrom = todayString(body?.effectiveFrom ?? body?.effective_from, existing?.effective_from || nowDate())!;
  const reason = String(body?.reason || '').trim();
  const priceChanged = !existing || Number(existing.unit_price ?? NaN) !== Number(unitPrice ?? NaN) || existing.currency !== currency;
  if (existing && priceChanged && !reason) {
    return err('A reason is required when changing a price.');
  }

  const id = existing?.id || uid('cat_');
  const old = existing || null;
  await db
    .prepare(
      `INSERT INTO catalogue_items
         (id, source, code, name, description, category_code, category_name, department, unit,
          unit_price, price_min, price_max, currency, price_status, active, effective_from,
          source_sheet, source_row, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         code = excluded.code,
         name = excluded.name,
         description = excluded.description,
         category_code = excluded.category_code,
         category_name = excluded.category_name,
         department = excluded.department,
         unit = excluded.unit,
         unit_price = excluded.unit_price,
         price_min = excluded.price_min,
         price_max = excluded.price_max,
         currency = excluded.currency,
         price_status = excluded.price_status,
         active = excluded.active,
         effective_from = excluded.effective_from,
         updated_at = datetime('now')`,
    )
    .bind(
      id,
      old?.source || 'manual',
      code,
      name,
      String(body?.description || '').slice(0, 500) || null,
      category.code,
      category.name,
      String(body?.department || category.department || '').slice(0, 120) || null,
      normalizeUnit(body?.unit) || null,
      unitPrice,
      priceMin,
      priceMax,
      currency,
      priceStatus,
      active,
      effectiveFrom,
      old?.source_sheet || null,
      old?.source_row ?? null,
    )
    .run();

  if (!old || priceChanged) {
    await db
      .prepare(
        `INSERT INTO catalogue_price_history
           (id, item_id, facility_id, scope, old_price, new_price, old_currency, new_currency,
            reason, changed_by, changed_at, source)
         VALUES (?, ?, NULL, 'global', ?, ?, ?, ?, ?, ?, datetime('now'), 'manual')`,
      )
      .bind(uid('hist_'), id, old?.unit_price ?? null, unitPrice, old?.currency ?? null, currency, reason || 'Catalogue item created', actorRef(a.user))
      .run();
  }

  await auth.audit(ctx, 'catalogue_item_saved', actorOf(a.user), id, 'catalogue_item', {
    code,
    oldPrice: old?.unit_price ?? null,
    newPrice: unitPrice,
    oldCurrency: old?.currency ?? null,
    newCurrency: currency,
    priceStatus,
    active,
    reason: reason || null,
  }, ip);

  const saved = await db
    .prepare(
      `SELECT ci.*,
              fpo.id AS override_id, fpo.unit_price AS override_price,
              fpo.price_min AS override_price_min, fpo.price_max AS override_price_max,
              fpo.currency AS override_currency, fpo.active AS override_active
         FROM catalogue_items ci
         LEFT JOIN facility_price_overrides fpo
           ON fpo.item_id = ci.id AND fpo.facility_id = 'fac_default' AND fpo.active = 1
        WHERE ci.id = ?`,
    )
    .bind(id)
    .first<any>();
  return ok({ item: mapItem(saved) }, old ? 200 : 201);
}

// ---------------------------------------------------------------------------
// Facility overrides
// ---------------------------------------------------------------------------

export async function saveOverride(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireFacilityAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);

  const facility = await resolveFacility(db, body?.facilityId ?? body?.facility_id);
  if (!facility) return err('Facility not found.', 404);
  const itemId = String(body?.itemId ?? body?.item_id ?? '').trim();
  const itemCode = normalizeCode(body?.itemCode ?? body?.code ?? '');
  const item = itemId
    ? await db.prepare(`SELECT * FROM catalogue_items WHERE id = ?`).bind(itemId).first<any>()
    : await db.prepare(`SELECT * FROM catalogue_items WHERE code = ?`).bind(itemCode).first<any>();
  if (!item) return err('Catalogue item not found.', 404);

  const parsed = parsePrice(body?.unitPrice ?? body?.unit_price);
  const unitPrice = parsed.kind === 'fixed' ? parsed.value : null;
  if (unitPrice === null || unitPrice < 0) return err('A fixed, non-negative override price is required.');
  const priceMin = Number.isFinite(Number(body?.priceMin ?? body?.price_min)) ? Math.round(Number(body?.priceMin ?? body?.price_min)) : unitPrice;
  const priceMax = Number.isFinite(Number(body?.priceMax ?? body?.price_max)) ? Math.round(Number(body?.priceMax ?? body?.price_max)) : unitPrice;
  if (priceMin > priceMax) return err('Minimum price cannot be greater than maximum price.');
  const currency = String(body?.currency || item.currency || CURRENCY).toUpperCase().slice(0, 8);
  const active = body?.active === false || body?.active === 0 ? 0 : 1;
  const reason = String(body?.reason || '').trim() || 'Facility price override';
  const effectiveFrom = todayString(body?.effectiveFrom ?? body?.effective_from, nowDate())!;

  const existing = await db
    .prepare(`SELECT * FROM facility_price_overrides WHERE facility_id = ? AND item_id = ?`)
    .bind(facility.id, item.id)
    .first<any>();
  const id = existing?.id || uid('ovr_');
  await db
    .prepare(
      `INSERT INTO facility_price_overrides
         (id, facility_id, item_id, unit_price, price_min, price_max, currency, active,
          effective_from, reason, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(facility_id, item_id) DO UPDATE SET
         unit_price = excluded.unit_price,
         price_min = excluded.price_min,
         price_max = excluded.price_max,
         currency = excluded.currency,
         active = excluded.active,
         effective_from = excluded.effective_from,
         reason = excluded.reason,
         updated_by = excluded.updated_by,
         updated_at = datetime('now')`,
    )
    .bind(id, facility.id, item.id, unitPrice, priceMin, priceMax, currency, active, effectiveFrom, reason, actorRef(a.user))
    .run();

  const changed = !existing || Number(existing.unit_price) !== unitPrice || existing.currency !== currency || Number(existing.active) !== active;
  if (changed) {
    await db
      .prepare(
        `INSERT INTO catalogue_price_history
           (id, item_id, facility_id, scope, old_price, new_price, old_currency, new_currency,
            reason, changed_by, changed_at, source)
         VALUES (?, ?, ?, 'facility', ?, ?, ?, ?, ?, ?, datetime('now'), 'manual')`,
      )
      .bind(uid('hist_'), item.id, facility.id, existing?.unit_price ?? null, unitPrice, existing?.currency ?? null, currency, reason, actorRef(a.user))
      .run();
  }

  await auth.audit(ctx, 'catalogue_override_saved', actorOf(a.user), id, 'facility_price_override', {
    facilityId: facility.id,
    itemId: item.id,
    itemCode: item.code,
    oldPrice: existing?.unit_price ?? null,
    newPrice: unitPrice,
    active,
    reason,
  }, ip);

  const saved = await db
    .prepare(
      `SELECT fpo.*, f.name AS facility_name, ci.code AS item_code, ci.name AS item_name
         FROM facility_price_overrides fpo
         JOIN facilities f ON f.id = fpo.facility_id
         JOIN catalogue_items ci ON ci.id = fpo.item_id
        WHERE fpo.id = ?`,
    )
    .bind(id)
    .first<any>();
  return ok({ override: mapOverride(saved) }, existing ? 200 : 201);
}

export async function removeOverride(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireFacilityAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);
  const facility = await resolveFacility(db, body?.facilityId ?? body?.facility_id);
  if (!facility) return err('Facility not found.', 404);
  const itemId = String(body?.itemId ?? body?.item_id ?? '').trim();
  const existing = await db
    .prepare(`SELECT * FROM facility_price_overrides WHERE facility_id = ? AND item_id = ?`)
    .bind(facility.id, itemId)
    .first<any>();
  if (!existing) return err('Override not found.', 404);
  const reason = String(body?.reason || '').trim() || 'Facility override removed';

  await db
    .prepare(`INSERT INTO catalogue_price_history
                (id, item_id, facility_id, scope, old_price, new_price, old_currency, new_currency,
                 reason, changed_by, changed_at, source)
              VALUES (?, ?, ?, 'facility', ?, NULL, ?, NULL, ?, ?, datetime('now'), 'manual')`)
    .bind(uid('hist_'), itemId, facility.id, existing.unit_price, existing.currency, reason, actorRef(a.user))
    .run();
  await db.prepare(`DELETE FROM facility_price_overrides WHERE id = ?`).bind(existing.id).run();
  await auth.audit(ctx, 'catalogue_override_removed', actorOf(a.user), existing.id, 'facility_price_override', {
    facilityId: facility.id,
    itemId,
    oldPrice: existing.unit_price,
    reason,
  }, ip);
  return ok({ removed: true });
}

// ---------------------------------------------------------------------------
// Selection resolution (used by invoices and clinical orders)
// ---------------------------------------------------------------------------

// D1 limits a single query to 100 bound parameters. One parameter is the
// facility id, so item ids are chunked to 90.
const D1_BIND_CHUNK = 90;

export async function loadItemsForFacility(db: any, itemIds: string[], facilityId: string) {
  const unique = [...new Set(itemIds.filter(Boolean))];
  if (!unique.length) return [];
  const found: any[] = [];
  for (let i = 0; i < unique.length; i += D1_BIND_CHUNK) {
    const chunk = unique.slice(i, i + D1_BIND_CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    const result = await db
      .prepare(
        `SELECT ci.*,
                fpo.id AS override_id, fpo.unit_price AS override_price,
                fpo.price_min AS override_price_min, fpo.price_max AS override_price_max,
                fpo.currency AS override_currency, fpo.active AS override_active
           FROM catalogue_items ci
           LEFT JOIN facility_price_overrides fpo
             ON fpo.item_id = ci.id AND fpo.facility_id = ? AND fpo.active = 1
          WHERE ci.id IN (${placeholders})`,
      )
      .bind(facilityId, ...chunk)
      .all();
    found.push(...rows(result));
  }
  return found;
}

/**
 * Resolve a list of `{catalogueId, code, quantity}` selections to authoritative
 * invoice lines. Returns errors for missing/inactive items so callers can
 * reject the request rather than silently billing a different price.
 */
export async function resolveSelections(
  db: any,
  selections: any[],
  facilityId: string,
  requireSelectable = true,
) {
  const ids = selections.map((line) => String(line?.catalogueId ?? line?.catalogue_id ?? '').trim()).filter(Boolean);
  const itemRows = await loadItemsForFacility(db, ids, facilityId);
  const byId = new Map(itemRows.map((row) => [row.id, row]));
  const resolved: any[] = [];
  const errors: string[] = [];

  for (const [index, line] of selections.entries()) {
    const itemId = String(line?.catalogueId ?? line?.catalogue_id ?? '').trim();
    const item = itemId ? byId.get(itemId) : null;
    if (!item) {
      errors.push(`Line ${index + 1}: catalogue item "${itemId || line?.code || 'unknown'}" was not found.`);
      continue;
    }
    const override = item.override_id
      ? { id: item.override_id, unit_price: item.override_price, price_min: item.override_price_min, price_max: item.override_price_max, currency: item.override_currency, active: item.override_active }
      : null;
    const effective = resolveEffectivePrice(item, override);
    if (requireSelectable && !isSelectablePrice(item, effective)) {
      const detail = item.price_status === PRICE_STATUS.VERIFY
        ? 'is awaiting price verification'
        : Number(item.active) !== 1
          ? 'is inactive'
          : 'has no fixed price';
      errors.push(`Line ${index + 1}: "${item.code} ${item.name}" ${detail} and cannot be billed.`);
      continue;
    }
    resolved.push(buildInvoiceLine(line, item, override, facilityId));
  }

  return { lines: resolved, errors };
}

export async function resolveSelection(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireStaff(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);
  const facility = await resolveFacility(db, body?.facilityId ?? body?.facility_id);
  const selections = Array.isArray(body?.items) ? body.items : [];
  const result = await resolveSelections(db, selections, facility?.id || 'fac_default', true);
  if (result.errors.length) {
    return { status: 422, json: { success: false, message: 'Some catalogue selections are not billable.', errors: result.errors } };
  }
  return ok({ facility: facility ? { id: facility.id, name: facility.name } : null, lines: result.lines });
}

// ---------------------------------------------------------------------------
// Workbook import
// ---------------------------------------------------------------------------

export async function importCatalogue(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireGlobalAdmin(ctx, token, ip);
  if (!a.ok) return a;
  const db = DB();
  if (!db) return err('Database unavailable.', 500);

  const sourceFile = String(body?.sourceFile || body?.source_file || '').slice(0, 300) || null;
  const workbookHash = String(body?.workbookHash || body?.workbook_hash || '').slice(0, 128) || null;
  const prepared = prepareImportRows(Array.isArray(body?.rows) ? body.rows : []);
  const dryRun = body?.dryRun !== false;
  const deactivateMissing = body?.deactivateMissing === true;
  const runId = uid('imp_');
  const issued = prepared.issues.slice(0, 500);

  const codes = prepared.items.map((item) => item.code);
  const existingByCode = new Map<string, any>();
  for (let i = 0; i < codes.length; i += D1_BIND_CHUNK) {
    const chunk = codes.slice(i, i + D1_BIND_CHUNK);
    if (!chunk.length) continue;
    const placeholders = chunk.map(() => '?').join(',');
    const found = rows(
      await db.prepare(`SELECT * FROM catalogue_items WHERE code IN (${placeholders})`).bind(...chunk).all(),
    );
    for (const row of found) existingByCode.set(row.code, row);
  }

  const changes: any[] = [];
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  for (const item of prepared.items) {
    const existing = existingByCode.get(item.code);
    if (!existing) {
      inserted += 1;
      changes.push({ code: item.code, name: item.name, change: 'insert', oldPrice: null, newPrice: item.unitPrice });
    } else {
      const same =
        normalizeName(existing.name) === item.name &&
        normalizeUnit(existing.unit) === (item.unit || '') &&
        Number(existing.unit_price ?? NaN) === Number(item.unitPrice ?? NaN) &&
        String(existing.price_status || '') === item.priceStatus &&
        Number(existing.active || 0) === item.active &&
        String(existing.category_code || '') === item.categoryCode;
      if (same) unchanged += 1;
      else {
        updated += 1;
        changes.push({
          code: item.code,
          name: item.name,
          change: 'update',
          oldPrice: existing.unit_price == null ? null : Number(existing.unit_price),
          newPrice: item.unitPrice,
        });
      }
    }
  }

  if (dryRun) {
    await db
      .prepare(
        `INSERT INTO catalogue_import_runs
           (id, source_file, workbook_hash, mode, status, total_rows, inserted, updated, unchanged,
            skipped, issues_json, started_by, started_at, finished_at)
         VALUES (?, ?, ?, 'dry_run', 'completed', ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      )
      .bind(
        runId,
        sourceFile,
        workbookHash,
        prepared.summary.received,
        inserted,
        updated,
        unchanged,
        prepared.skipped,
        JSON.stringify(issued),
        actorRef(a.user),
      )
      .run();
    await auth.audit(ctx, 'catalogue_import_dry_run', actorOf(a.user), runId, 'catalogue_import', {
      sourceFile,
      totalRows: prepared.summary.received,
      inserted,
      updated,
      unchanged,
      skipped: prepared.skipped,
    }, ip);
    return ok({
      runId,
      dryRun: true,
      summary: { ...prepared.summary, inserted, updated, unchanged },
      changes: changes.slice(0, 100),
      issues: prepared.issues,
    });
  }

  await db
    .prepare(
      `INSERT INTO catalogue_import_runs
         (id, source_file, workbook_hash, mode, status, total_rows, started_by, started_at)
       VALUES (?, ?, ?, 'commit', 'started', ?, ?, datetime('now'))`,
    )
    .bind(runId, sourceFile, workbookHash, prepared.summary.received, actorRef(a.user))
    .run();

  try {
    await db.prepare(`DELETE FROM catalogue_import_rows WHERE import_run_id = ?`).bind(runId).run();

    const staging = prepared.items.map((item, index) => ({
      id: `${runId}_${index}`,
      item,
      isNew: existingByCode.has(item.code) ? 0 : 1,
      wasPrice: existingByCode.get(item.code)?.unit_price ?? null,
      wasCurrency: existingByCode.get(item.code)?.currency ?? null,
    }));

    for (let i = 0; i < staging.length; i += 40) {
      const chunk = staging.slice(i, i + 40);
      if (!chunk.length) continue;
      const statements = chunk.map(({ id, item, isNew, wasPrice, wasCurrency }) =>
        db
          .prepare(
            `INSERT INTO catalogue_import_rows
               (id, import_run_id, code, name, description, category_code, category_name, department,
                unit, unit_price, price_min, price_max, currency, price_status, active,
                effective_from, source_sheet, source_row, is_new, was_price, was_currency)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            runId,
            item.code,
            item.name,
            item.description,
            item.categoryCode,
            item.categoryName,
            item.department,
            item.unit,
            item.unitPrice,
            item.priceMin,
            item.priceMax,
            item.currency,
            item.priceStatus,
            item.active,
            item.effectiveFrom || nowDate(),
            item.sourceSheet,
            item.sourceRow,
            isNew,
            wasPrice,
            wasCurrency,
          ),
      );
      await db.batch(statements);
    }

    const merge: any[] = [];

    // 1) Price history for changed existing rows (before the upsert).
    merge.push(
      db
        .prepare(
          `INSERT INTO catalogue_price_history
             (id, item_id, facility_id, scope, old_price, new_price, old_currency, new_currency,
              reason, changed_by, changed_at, source, import_run_id)
           SELECT 'hist_' || lower(hex(randomblob(16))), ci.id, NULL, 'global',
                  s.was_price, s.unit_price, s.was_currency, s.currency,
                  'Workbook re-import', ?, datetime('now'), 'workbook', s.import_run_id
             FROM catalogue_import_rows s
             JOIN catalogue_items ci ON ci.code = s.code
            WHERE s.import_run_id = ? AND s.is_new = 0
              AND (s.was_price IS NOT s.unit_price OR s.was_currency IS NOT s.currency)`,
        )
        .bind(actorRef(a.user), runId),
    );

    // 2) Set-based upsert keyed by the workbook code.
    merge.push(
      db
        .prepare(
          `INSERT INTO catalogue_items
             (id, source, code, name, description, category_code, category_name, department, unit,
              unit_price, price_min, price_max, currency, price_status, active, effective_from,
              source_sheet, source_row, import_run_id, created_at, updated_at)
           SELECT 'cat_' || lower(hex(randomblob(16))), 'workbook', s.code, s.name, s.description,
                  s.category_code, s.category_name, s.department, s.unit,
                  s.unit_price, s.price_min, s.price_max, s.currency, s.price_status, s.active,
                  s.effective_from, s.source_sheet, s.source_row, s.import_run_id,
                  datetime('now'), datetime('now')
             FROM catalogue_import_rows s
            WHERE s.import_run_id = ?
           ON CONFLICT(code) DO UPDATE SET
             name = excluded.name,
             description = excluded.description,
             category_code = excluded.category_code,
             category_name = excluded.category_name,
             department = excluded.department,
             unit = excluded.unit,
             unit_price = excluded.unit_price,
             price_min = excluded.price_min,
             price_max = excluded.price_max,
             currency = excluded.currency,
             price_status = excluded.price_status,
             active = excluded.active,
             effective_from = CASE
               WHEN catalogue_items.unit_price IS NOT excluded.unit_price
                 OR catalogue_items.currency IS NOT excluded.currency
               THEN excluded.effective_from
               ELSE catalogue_items.effective_from
             END,
             source_sheet = excluded.source_sheet,
             source_row = excluded.source_row,
             import_run_id = excluded.import_run_id,
             updated_at = datetime('now')`,
        )
        .bind(runId),
    );

    // 3) Baseline history for newly inserted rows (after the upsert).
    merge.push(
      db
        .prepare(
          `INSERT INTO catalogue_price_history
             (id, item_id, facility_id, scope, old_price, new_price, old_currency, new_currency,
              reason, changed_by, changed_at, source, import_run_id)
           SELECT 'hist_' || lower(hex(randomblob(16))), ci.id, NULL, 'global',
                  NULL, s.unit_price, NULL, s.currency,
                  'Initial workbook import', ?, datetime('now'), 'workbook', s.import_run_id
             FROM catalogue_import_rows s
             JOIN catalogue_items ci ON ci.code = s.code
            WHERE s.import_run_id = ? AND s.is_new = 1 AND s.unit_price IS NOT NULL`,
        )
        .bind(actorRef(a.user), runId),
    );

    // 4) Optional deactivation of workbook items that disappeared.
    if (deactivateMissing) {
      merge.push(
        db
          .prepare(
            `UPDATE catalogue_items
                SET active = 0, price_status = 'inactive', updated_at = datetime('now')
              WHERE source = 'workbook'
                AND code NOT IN (SELECT code FROM catalogue_import_rows WHERE import_run_id = ?)`,
          )
          .bind(runId),
      );
    }

    // 5) Cleanup and 6) final run status.
    merge.push(db.prepare(`DELETE FROM catalogue_import_rows WHERE import_run_id = ?`).bind(runId));
    merge.push(
      db
        .prepare(
          `UPDATE catalogue_import_runs
              SET status = 'completed', inserted = ?, updated = ?, unchanged = ?, skipped = ?,
                  issues_json = ?, finished_at = datetime('now')
            WHERE id = ?`,
        )
        .bind(inserted, updated, unchanged, prepared.skipped, JSON.stringify(issued), runId),
    );

    await db.batch(merge);

    await auth.audit(ctx, 'catalogue_import_committed', actorOf(a.user), runId, 'catalogue_import', {
      sourceFile,
      workbookHash,
      totalRows: prepared.summary.received,
      inserted,
      updated,
      unchanged,
      skipped: prepared.skipped,
      deactivateMissing,
    }, ip);

    return ok({
      runId,
      dryRun: false,
      summary: { ...prepared.summary, inserted, updated, unchanged },
      issues: prepared.issues,
    });
  } catch (error: any) {
    try {
      await db
        .prepare(
          `UPDATE catalogue_import_runs
              SET status = 'failed', issues_json = ?, finished_at = datetime('now')
            WHERE id = ?`,
        )
        .bind(JSON.stringify([{ severity: 'error', message: String(error?.message || error) }]), runId)
        .run();
    } catch {}
    return err(`Catalogue import failed: ${String(error?.message || error)}`, 500);
  }
}

// ---------------------------------------------------------------------------
// Transaction snapshot helpers
// ---------------------------------------------------------------------------

export async function recordInvoiceCatalogueLines(
  ctx: Ctx,
  invoiceId: string,
  lines: any[],
  facilityId: string | null,
) {
  const db = DB();
  if (!db || !invoiceId || !Array.isArray(lines) || !lines.length) return;
  const statements = lines.map((line, index) =>
    db
      .prepare(
        `INSERT INTO invoice_catalogue_lines
           (id, invoice_id, line_index, catalogue_item_id, code, name_snapshot, unit_snapshot,
            quantity, unit_price, amount, currency, price_source, facility_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      )
      .bind(
        uid('icl_'),
        invoiceId,
        index,
        line.catalogueId || null,
        String(line.code || (line.catalogueId ? line.catalogueId : 'MANUAL')),
        String(line.description || line.name || 'Charge').slice(0, 300),
        line.unit || null,
        Number(line.quantity || 1),
        Number(line.unit_price ?? line.unitPrice ?? 0),
        Number(line.amount || 0),
        String(line.currency || CURRENCY),
        String(line.price_source || line.priceSource || 'manual'),
        facilityId,
      ),
  );
  try {
    await db.batch(statements);
  } catch {
    // The invoice itself is already durable; its items_json still contains the
    // full priced snapshot. Do not hide a successful invoice because the
    // supplementary reconciliation row failed.
  }
}

export async function recordPrescriptionCatalogue(ctx: Ctx, prescriptionId: string, line: any, facilityId: string | null) {
  const db = DB();
  if (!db || !prescriptionId || !line?.catalogueId) return;
  try {
    await db
      .prepare(
        `INSERT INTO prescription_catalogue_links
           (id, prescription_id, catalogue_item_id, code, name_snapshot, unit_snapshot,
            unit_price, currency, price_source, facility_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      )
      .bind(
        uid('pcl_'),
        prescriptionId,
        line.catalogueId,
        String(line.code || ''),
        String(line.name || line.description || '').slice(0, 300),
        line.unit || null,
        line.unit_price == null ? null : Number(line.unit_price),
        line.currency || CURRENCY,
        line.price_source || 'global',
        facilityId,
      )
      .run();
  } catch {}
}

export async function recordLabCatalogue(ctx: Ctx, labReportId: string, line: any, facilityId: string | null) {
  const db = DB();
  if (!db || !labReportId || !line?.catalogueId) return;
  try {
    await db
      .prepare(
        `INSERT INTO lab_report_catalogue_links
           (id, lab_report_id, catalogue_item_id, code, name_snapshot, unit_snapshot,
            unit_price, currency, price_source, facility_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      )
      .bind(
        uid('lcl_'),
        labReportId,
        line.catalogueId,
        String(line.code || ''),
        String(line.name || line.description || '').slice(0, 300),
        line.unit || null,
        line.unit_price == null ? null : Number(line.unit_price),
        line.currency || CURRENCY,
        line.price_source || 'global',
        facilityId,
      )
      .run();
  } catch {}
}

export async function recordImagingCatalogue(ctx: Ctx, imagingReportId: string, line: any, facilityId: string | null) {
  const db = DB();
  if (!db || !imagingReportId || !line?.catalogueId) return;
  try {
    await db
      .prepare(
        `INSERT INTO imaging_report_catalogue_links
           (id, imaging_report_id, catalogue_item_id, code, name_snapshot, unit_snapshot,
            unit_price, currency, price_source, facility_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      )
      .bind(
        uid('rcl_'),
        imagingReportId,
        line.catalogueId,
        String(line.code || ''),
        String(line.name || line.description || '').slice(0, 300),
        line.unit || null,
        line.unit_price == null ? null : Number(line.unit_price),
        line.currency || CURRENCY,
        line.price_source || 'global',
        facilityId,
      )
      .run();
  } catch {}
}

export async function getFacilityForRequest(db: any, requested?: string | null) {
  return resolveFacility(db, requested);
}
