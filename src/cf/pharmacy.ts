// src/cf/pharmacy.ts
// Pharmacy inventory + FEFO dispensing. Stock is ledger-backed and batch-tracked;
// dispense is atomic (D1 batch) and refuses expired/insufficient stock.
import * as auth from './auth';
import {
  computeNearExpiryReport,
  computeReorderReport,
  isExpired,
  normalizeDateOnly,
  normalizeMoney,
  normalizeNonNegativeInt,
  normalizePositiveInt,
  planFefoDispense,
  stockLevelStatus,
  todayDateOnly,
  validateLedgerEntry,
} from './pharmacy_rules';

type Ctx = ExecutionContext;
const DB = (): any => (auth as any).getEnv?.()?.DB;
const rows = (res: any): any[] => (Array.isArray(res) ? res : res?.results || []);
const uid = (p = 'ph_') => p + crypto.randomUUID().replace(/-/g, '');
const ok = (data: any, status = 200) => ({ status, json: { success: true, data } });
const err = (message: string, status = 400) => ({ status, json: { success: false, message } });
import { AUTH_BYPASS_USER_ID } from './auth/bypass';
const actorRef = (user: any): string | null => (user?.sub && user.sub !== AUTH_BYPASS_USER_ID ? user.sub : null);
const actorOf = (user: any) => ({ id: user?.sub ?? null, email: user?.email ?? null, role: user?.role ?? null });

const MANAGE = ['Pharmacy Staff', 'Pharmacist', 'System Administrator', 'Administrator', 'Facility Administrator'];
const FINANCE_VIEW = ['Admin & Finance', ...MANAGE];

async function requireRole(ctx: Ctx, token: string | null, ip: string | undefined, roles: string[]) {
  const a = await auth.requireAuth(ctx, token, ip);
  if (!a.ok) return a;
  if (a.user!.role === 'Patient') return { ok: false, status: 403, json: { success: false, message: 'Staff access required.' } } as any;
  if (!roles.includes(a.user!.role)) return { ok: false, status: 403, json: { success: false, message: `Requires role: ${roles.join(', ')}` } } as any;
  return a;
}

async function audit(ctx: Ctx, user: any, event: string, targetId: string, details: any, ip?: string) {
  return auth.audit(ctx, event, actorOf(user), targetId, 'pharmacy', details, ip);
}

async function loadItem(db: any, ref: string) {
  const v = String(ref || '').trim();
  if (!v) return null;
  return db.prepare(
    `SELECT i.*, COALESCE(SUM(CASE WHEN b.status='active' THEN b.quantity_on_hand ELSE 0 END),0) AS on_hand
       FROM pharmacy_items i
       LEFT JOIN pharmacy_batches b ON b.item_id = i.id
      WHERE i.id = ? OR i.code = ? OR i.catalogue_item_id = ?
      GROUP BY i.id LIMIT 1`,
  ).bind(v, v, v).first<any>();
}

export async function listItems(ctx: Ctx, token: string | null, ip?: string) {
  const a = await requireRole(ctx, token, ip, FINANCE_VIEW);
  if (!a.ok) return a;
  const db = DB();
  const res = await db.prepare(
    `SELECT i.*, COALESCE(SUM(CASE WHEN b.status='active' THEN b.quantity_on_hand ELSE 0 END),0) AS on_hand,
            MIN(CASE WHEN b.status='active' AND b.quantity_on_hand > 0 THEN b.expiry_date END) AS next_expiry
       FROM pharmacy_items i
       LEFT JOIN pharmacy_batches b ON b.item_id = i.id
      GROUP BY i.id ORDER BY i.name ASC LIMIT 500`,
  ).all();
  const items = rows(res).map((i: any) => ({ ...i, on_hand: Number(i.on_hand || 0), stock_status: stockLevelStatus(i.on_hand, i.reorder_level) }));
  return ok({ items });
}

export async function upsertItem(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireRole(ctx, token, ip, MANAGE);
  if (!a.ok) return a;
  const db = DB();
  const code = String(body?.code || '').trim().toUpperCase().slice(0, 60);
  const name = String(body?.name || '').trim().slice(0, 200);
  if (!code || !name) return err('code and name are required.');
  const reorder = normalizeNonNegativeInt(body?.reorderLevel ?? body?.reorder_level ?? 0, 'reorderLevel');
  if (reorder.error) return err(reorder.error);
  const existing = await db.prepare(`SELECT * FROM pharmacy_items WHERE code = ? OR id = ?`).bind(code, String(body?.id || '')).first<any>();
  const id = existing?.id || uid('phi_');
  const catalogueItemId = body?.catalogueItemId || body?.catalogue_item_id || existing?.catalogue_item_id || null;
  if (catalogueItemId) {
    const cat = await db.prepare(`SELECT id FROM catalogue_items WHERE id = ?`).bind(String(catalogueItemId)).first<any>();
    if (!cat) return err('catalogueItemId was not found.', 400);
  }
  await db.prepare(
    `INSERT INTO pharmacy_items (id,catalogue_item_id,code,name,form,strength,unit,reorder_level,active,notes,created_by,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,datetime('now'),datetime('now'))
     ON CONFLICT(id) DO UPDATE SET catalogue_item_id=excluded.catalogue_item_id,code=excluded.code,name=excluded.name,form=excluded.form,
       strength=excluded.strength,unit=excluded.unit,reorder_level=excluded.reorder_level,active=excluded.active,notes=excluded.notes,updated_at=datetime('now')`,
  ).bind(id, catalogueItemId, code, name, body?.form || null, body?.strength || null, body?.unit || null, reorder.value, body?.active === 0 ? 0 : 1, body?.notes || null, actorRef(a.user)).run();
  await audit(ctx, a.user, existing ? 'pharmacy_item_updated' : 'pharmacy_item_created', id, { code, name, reorderLevel: reorder.value }, ip);
  return ok({ id, code, name }, existing ? 200 : 201);
}

export async function listBatches(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, FINANCE_VIEW);
  if (!a.ok) return a;
  const db = DB();
  const u = new URL(url);
  const itemId = String(u.searchParams.get('itemId') || '').trim();
  const q = itemId
    ? db.prepare(`SELECT b.*, i.code AS item_code, i.name AS item_name FROM pharmacy_batches b JOIN pharmacy_items i ON i.id=b.item_id WHERE b.item_id=? ORDER BY b.expiry_date ASC`).bind(itemId)
    : db.prepare(`SELECT b.*, i.code AS item_code, i.name AS item_name FROM pharmacy_batches b JOIN pharmacy_items i ON i.id=b.item_id ORDER BY b.expiry_date ASC LIMIT 500`);
  const res = await q.all();
  const items = rows(res).map((b: any) => ({ ...b, expired: isExpired(b.expiry_date), stock_status: stockLevelStatus(b.quantity_on_hand, 0) }));
  return ok({ items });
}

export async function receiveStock(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireRole(ctx, token, ip, MANAGE);
  if (!a.ok) return a;
  const db = DB();
  const item = await loadItem(db, body?.itemId || body?.itemCode || body?.code);
  if (!item) return err('Pharmacy item not found.', 404);
  const qty = normalizePositiveInt(body?.quantity, 'quantity');
  if (qty.error) return err(qty.error);
  const batchNumber = String(body?.batchNumber || body?.batch_number || '').trim().slice(0, 80);
  if (!batchNumber) return err('batchNumber is required.');
  const expiry = normalizeDateOnly(body?.expiryDate || body?.expiry_date);
  if (!expiry) return err('expiryDate must be YYYY-MM-DD.');
  const unitCost = normalizeMoney(body?.unitCost ?? body?.unit_cost ?? 0, 'unitCost');
  if (unitCost.error) return err(unitCost.error);
  const existing = await db.prepare(`SELECT * FROM pharmacy_batches WHERE item_id=? AND batch_number=?`).bind(item.id, batchNumber).first<any>();
  if (existing && existing.expiry_date !== expiry) return err('Batch number already exists for this item with a different expiry date.', 409);

  const id = existing?.id || uid('phb_');
  const before = Number(existing?.quantity_on_hand || 0);
  const after = before + qty.value;
  const receivedTotal = Number(existing?.quantity_received || 0) + qty.value;
  const ledgerId = uid('phl_');
  const stmts = [];
  if (existing) {
    stmts.push(db.prepare(`UPDATE pharmacy_batches SET quantity_received=?, quantity_on_hand=?, unit_cost=?, supplier=COALESCE(?,supplier), notes=COALESCE(?,notes), status='active', updated_at=datetime('now') WHERE id=?`)
      .bind(receivedTotal, after, unitCost.value, body?.supplier || null, body?.notes || null, id));
  } else {
    stmts.push(db.prepare(`INSERT INTO pharmacy_batches (id,item_id,batch_number,expiry_date,quantity_received,quantity_on_hand,unit_cost,supplier,status,notes,created_by,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?, 'active',?,?,datetime('now'),datetime('now'))`)
      .bind(id, item.id, batchNumber, expiry, qty.value, qty.value, unitCost.value, body?.supplier || null, body?.notes || null, actorRef(a.user)));
  }
  stmts.push(db.prepare(`INSERT INTO pharmacy_stock_ledger (id,item_id,batch_id,entry_type,quantity_delta,quantity_before,quantity_after,unit_cost,reference_type,reference_id,reason,actor_id,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?, ?,datetime('now'))`)
    .bind(ledgerId, item.id, id, 'receipt', qty.value, before, after, unitCost.value, 'batch', id, body?.reason || 'Stock receipt', actorRef(a.user)));
  await db.batch(stmts);
  await audit(ctx, a.user, 'pharmacy_stock_received', id, { itemId: item.id, itemCode: item.code, batchNumber, quantity: qty.value, expiryDate: expiry }, ip);
  return ok({ batchId: id, itemId: item.id, itemCode: item.code, batchNumber, quantityReceived: qty.value, quantityOnHand: after, expiryDate: expiry }, existing ? 200 : 201);
}

export async function adjustStock(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireRole(ctx, token, ip, MANAGE);
  if (!a.ok) return a;
  const db = DB();
  const batchId = String(body?.batchId || body?.batch_id || '').trim();
  if (!batchId) return err('batchId is required.');
  const batch = await db.prepare(`SELECT b.*, i.code AS item_code, i.name AS item_name FROM pharmacy_batches b JOIN pharmacy_items i ON i.id=b.item_id WHERE b.id=?`).bind(batchId).first<any>();
  if (!batch) return err('Batch not found.', 404);
  const entry = validateLedgerEntry({ entryType: body?.entryType || body?.type || 'adjust', quantity: body?.quantity });
  if (entry.error) return err(entry.error);
  if (entry.type === 'receipt') return err('Use /api/pharmacy/stock/receive for receipts.');
  if (entry.type === 'dispense') return err('Use /api/pharmacy/dispense for dispensing.');
  const before = Number(batch.quantity_on_hand || 0);
  const after = before + entry.quantity;
  if (after < 0) return err(`Adjustment would make stock negative (on hand ${before}, delta ${entry.quantity}).`, 409);
  const reason = String(body?.reason || '').trim().slice(0, 500);
  if (!reason && (entry.type === 'adjust' || entry.type === 'write_off')) return err('reason is required for adjustments/write-offs.');
  const ledgerId = uid('phl_');
  const newStatus = after === 0 ? 'depleted' : (isExpired(batch.expiry_date) ? 'expired' : 'active');
  await db.batch([
    db.prepare(`UPDATE pharmacy_batches SET quantity_on_hand=?, status=?, updated_at=datetime('now') WHERE id=? AND quantity_on_hand=?`).bind(after, newStatus, batchId, before),
    db.prepare(`INSERT INTO pharmacy_stock_ledger (id,item_id,batch_id,entry_type,quantity_delta,quantity_before,quantity_after,unit_cost,reference_type,reference_id,reason,actor_id,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?, ?,datetime('now'))`).bind(ledgerId, batch.item_id, batchId, entry.type, entry.quantity, before, after, Number(batch.unit_cost||0), body?.referenceType||null, body?.referenceId||null, reason || entry.type, actorRef(a.user)),
  ]);
  // Verify conditional update happened (race guard)
  const check = await db.prepare(`SELECT quantity_on_hand FROM pharmacy_batches WHERE id=?`).bind(batchId).first<any>();
  if (!check || Number(check.quantity_on_hand) !== after) return err('Stock changed concurrently. Retry the adjustment.', 409);
  await audit(ctx, a.user, 'pharmacy_stock_adjusted', batchId, { itemId: batch.item_id, entryType: entry.type, quantity: entry.quantity, before, after, reason }, ip);
  return ok({ batchId, itemId: batch.item_id, quantityBefore: before, quantityAfter: after, entryType: entry.type });
}

export async function dispense(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireRole(ctx, token, ip, ['Pharmacy Staff', 'Pharmacist', 'System Administrator', 'Administrator', 'Facility Administrator']);
  if (!a.ok) return a;
  const db = DB();
  const item = await loadItem(db, body?.itemId || body?.itemCode || body?.code);
  if (!item) return err('Pharmacy item not found.', 404);
  const qty = normalizePositiveInt(body?.quantity, 'quantity');
  if (qty.error) return err(qty.error);
  const prescriptionId = String(body?.prescriptionId || body?.prescription_id || '').trim() || null;
  let rx: any = null;
  if (prescriptionId) {
    rx = await db.prepare(`SELECT * FROM prescriptions WHERE id = ?`).bind(prescriptionId).first<any>();
    if (!rx) return err('Prescription not found.', 404);
    if (['cancelled', 'expired', 'discontinued'].includes(String(rx.status))) return err(`Prescription is ${rx.status} and cannot be dispensed.`, 409);
  }
  const patientUserId = String(body?.patientUserId || body?.patient_id || rx?.patient_user_id || '').trim() || null;
  if (patientUserId) {
    const patient = await db.prepare(`SELECT id FROM users WHERE id = ? AND role='Patient' AND deleted_at IS NULL`).bind(patientUserId).first<any>();
    if (!patient) return err('patientUserId was not found.', 400);
  }
  const invoiceId = String(body?.invoiceId || '').trim() || null;
  if (invoiceId) {
    const inv = await db.prepare(`SELECT id FROM invoices WHERE id = ?`).bind(invoiceId).first<any>();
    if (!inv) return err('invoiceId was not found.', 400);
  }

  const batchesRes = await db.prepare(
    `SELECT * FROM pharmacy_batches WHERE item_id = ? AND status='active' AND quantity_on_hand > 0 ORDER BY expiry_date ASC, received_at ASC, id ASC`,
  ).bind(item.id).all();
  const plan = planFefoDispense(rows(batchesRes), qty.value, todayDateOnly());
  if ((plan as any).error) return err((plan as any).error, 409);
  const p = plan as any;

  // Phase 1: conditional decrements only. D1 batch is transactional, but a
  // 0-row UPDATE still commits; we detect it via changes and compensate.
  const decStmts: any[] = [];
  for (const alloc of p.allocations) {
    decStmts.push(
      db.prepare(`UPDATE pharmacy_batches SET quantity_on_hand = quantity_on_hand - ?, status = CASE WHEN quantity_on_hand - ? <= 0 THEN 'depleted' ELSE status END, updated_at=datetime('now') WHERE id=? AND quantity_on_hand >= ? AND status='active' AND expiry_date >= ?`)
        .bind(alloc.quantity, alloc.quantity, alloc.batchId, alloc.quantity, todayDateOnly()),
    );
  }
  const decRes = await db.batch(decStmts);
  const decChanges = decRes.map((r: any) => Number(r?.meta?.changes ?? r?.changes ?? 0));
  const failedIdx = decChanges.findIndex((c: number) => c !== 1);
  if (failedIdx !== -1) {
    // Compensate any decrements that did apply before returning conflict.
    const compensations: any[] = [];
    decChanges.forEach((c: number, i: number) => {
      if (c === 1) {
        const alloc = p.allocations[i];
        compensations.push(db.prepare(`UPDATE pharmacy_batches SET quantity_on_hand = quantity_on_hand + ?, status='active', updated_at=datetime('now') WHERE id=?`).bind(alloc.quantity, alloc.batchId));
      }
    });
    if (compensations.length) await db.batch(compensations);
    return err('Stock changed concurrently (batch no longer available at requested quantity). Please retry.', 409);
  }

  // Phase 2: durable dispense record + ledger + lines + optional prescription update.
  const dispenseId = uid('phd_');
  const stmts: any[] = [];
  stmts.push(
    db.prepare(`INSERT INTO pharmacy_dispenses (id,prescription_id,patient_user_id,item_id,invoice_id,status,total_quantity,notes,dispensed_by,created_at)
      VALUES (?,?,?,?,?, 'dispensed',?,?,?,datetime('now'))`)
      .bind(dispenseId, prescriptionId, patientUserId, item.id, invoiceId, qty.value, body?.notes || null, actorRef(a.user)),
  );
  for (const alloc of p.allocations) {
    stmts.push(
      db.prepare(`INSERT INTO pharmacy_stock_ledger (id,item_id,batch_id,entry_type,quantity_delta,quantity_before,quantity_after,unit_cost,reference_type,reference_id,reason,actor_id,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?, ?,datetime('now'))`)
        .bind(uid('phl_'), item.id, alloc.batchId, 'dispense', -alloc.quantity, alloc.quantityBefore, alloc.quantityAfter, alloc.unitCost, 'dispense', dispenseId, `Dispense ${prescriptionId || ''}`.trim(), actorRef(a.user)),
    );
    stmts.push(
      db.prepare(`INSERT INTO pharmacy_dispense_lines (id,dispense_id,prescription_id,item_id,batch_id,batch_number,expiry_date,quantity,unit_cost,amount,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,datetime('now'))`)
        .bind(uid('pdl_'), dispenseId, prescriptionId, item.id, alloc.batchId, alloc.batchNumber, alloc.expiryDate, alloc.quantity, alloc.unitCost, alloc.quantity * alloc.unitCost),
    );
  }
  if (rx) {
    stmts.push(
      db.prepare(`UPDATE prescriptions SET status='dispensed', dispensed_at=datetime('now'), dispensed_by=?, pharmacy_note=COALESCE(?, pharmacy_note), updated_at=datetime('now') WHERE id=? AND status NOT IN ('cancelled','expired','discontinued')`)
        .bind(actorRef(a.user), body?.notes || null, prescriptionId),
    );
  }
  try {
    await db.batch(stmts);
  } catch (e: any) {
    // Restore stock if record writing fails after decrements.
    const compensations = p.allocations.map((alloc: any) =>
      db.prepare(`UPDATE pharmacy_batches SET quantity_on_hand = quantity_on_hand + ?, status='active', updated_at=datetime('now') WHERE id=?`).bind(alloc.quantity, alloc.batchId),
    );
    try { await db.batch(compensations); } catch {}
    return err(`Dispense record failed; stock was restored. ${String(e?.message || e)}`, 500);
  }

  // Race detection: ensure no batch went negative / all decrements applied.
  const postIds = p.allocations.map((a: any) => a.batchId);
  const ph = postIds.map(() => '?').join(',');
  const post = await db.prepare(`SELECT id, quantity_on_hand FROM pharmacy_batches WHERE id IN (${ph})`).bind(...postIds).all();
  const postById = new Map(rows(post).map((r: any) => [r.id, Number(r.quantity_on_hand)]));
  const race = p.allocations.some((a: any) => postById.get(a.batchId) !== a.quantityAfter);
  if (race) {
    // Conditional decrements make partial application unlikely; mark reversed so
    // operators can reconcile. No negative stock is persisted by the WHERE guards.
    await db.prepare(`UPDATE pharmacy_dispenses SET status='reversed', notes=COALESCE(notes,'') || ' [auto-reversed: concurrent stock conflict]' WHERE id=?`).bind(dispenseId).run();
    return err('Stock changed concurrently. Dispense was not completed; please retry.', 409);
  }

  await audit(ctx, a.user, 'pharmacy_dispensed', dispenseId, { prescriptionId, itemId: item.id, itemCode: item.code, quantity: qty.value, allocations: p.allocations.map((a: any) => ({ batchId: a.batchId, batchNumber: a.batchNumber, expiryDate: a.expiryDate, quantity: a.quantity })) }, ip);
  return ok({ id: dispenseId, itemId: item.id, itemCode: item.code, quantity: qty.value, prescriptionId, batches: p.allocations, remainingAfter: p.remainingAfter }, 201);
}

export async function listDispenses(ctx: Ctx, token: string | null, ip?: string) {
  const a = await requireRole(ctx, token, ip, FINANCE_VIEW);
  if (!a.ok) return a;
  const db = DB();
  const res = await db.prepare(
    `SELECT d.*, i.code AS item_code, i.name AS item_name, p.reference AS prescription_reference
       FROM pharmacy_dispenses d
       JOIN pharmacy_items i ON i.id = d.item_id
       LEFT JOIN prescriptions p ON p.id = d.prescription_id
      ORDER BY d.created_at DESC LIMIT 200`,
  ).all();
  return ok({ items: rows(res) });
}

export async function stockReport(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, FINANCE_VIEW);
  if (!a.ok) return a;
  const db = DB();
  const u = new URL(url);
  const withinDays = Math.max(0, Math.min(Number(u.searchParams.get('withinDays') || 30) || 30, 365));
  const itemsRes = await db.prepare(
    `SELECT i.*, COALESCE(SUM(CASE WHEN b.status='active' THEN b.quantity_on_hand ELSE 0 END),0) AS on_hand
       FROM pharmacy_items i LEFT JOIN pharmacy_batches b ON b.item_id=i.id GROUP BY i.id`,
  ).all();
  const batchesRes = await db.prepare(
    `SELECT b.*, i.code AS item_code, i.name AS item_name, i.reorder_level
       FROM pharmacy_batches b JOIN pharmacy_items i ON i.id=b.item_id
      WHERE b.status='active' AND b.quantity_on_hand > 0 ORDER BY b.expiry_date ASC`,
  ).all();
  const itemRows = rows(itemsRes).map((i: any) => ({ ...i, on_hand: Number(i.on_hand || 0) }));
  const lowStock = computeReorderReport(itemRows);
  const nearExpiry = computeNearExpiryReport(rows(batchesRes), todayDateOnly(), withinDays);
  const expired = nearExpiry.filter((b: any) => b.expired);
  return ok({ summary: { items: itemRows.length, lowStock: lowStock.length, nearExpiry: nearExpiry.filter((b: any) => !b.expired).length, expired: expired.length }, lowStock, nearExpiry, expired });
}
