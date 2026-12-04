// src/cf/pharmacy_rules.js
// Pure pharmacy/inventory rules. No D1/Workers imports so FEFO allocation and
// stock decisions are unit-testable and identical wherever they are applied.

const DAY_MS = 24 * 60 * 60 * 1000;

export function normalizeDateOnly(value) {
  if (!value) return null;
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

export function todayDateOnly(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) return normalizeDateOnly(new Date().toISOString());
  return d.toISOString().slice(0, 10);
}

export function isExpired(expiryDate, today = todayDateOnly()) {
  const exp = normalizeDateOnly(expiryDate);
  const t = normalizeDateOnly(today) || todayDateOnly();
  return !!exp && exp < t;
}

export function daysUntilExpiry(expiryDate, today = todayDateOnly()) {
  const exp = normalizeDateOnly(expiryDate);
  const t = normalizeDateOnly(today) || todayDateOnly();
  if (!exp || !t) return null;
  return Math.round((new Date(`${exp}T00:00:00Z`).getTime() - new Date(`${t}T00:00:00Z`).getTime()) / DAY_MS);
}

export function normalizePositiveInt(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return { error: `${label} must be a positive whole number.` };
  return { value: n };
}

export function normalizeNonNegativeInt(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return { error: `${label} must be a whole number zero or greater.` };
  return { value: n };
}

export function normalizeMoney(value, label = 'Cost') {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return { error: `${label} must be zero or greater.` };
  return { value: Math.round(n * 100) / 100 };
}

/**
 * FEFO plan. Selects active, non-expired batches with stock, earliest expiry
 * first, splitting across batches. Never allocates expired or zero-stock rows.
 */
export function planFefoDispense(batches = [], quantity, today = todayDateOnly()) {
  const qty = normalizePositiveInt(quantity, 'Dispense quantity');
  if (qty.error) return qty;
  const todayStr = normalizeDateOnly(today) || todayDateOnly();
  const normalized = (Array.isArray(batches) ? batches : []).map((b) => ({
    ...b,
    id: String(b?.id || ''),
    batch_number: String(b?.batch_number || ''),
    expiry_date: normalizeDateOnly(b?.expiry_date),
    quantity_on_hand: Number(b?.quantity_on_hand || 0),
    unit_cost: Number(b?.unit_cost || 0),
    status: String(b?.status || ''),
    received_at: b?.received_at || '',
  }));

  const usable = normalized
    .filter((b) => b.id && b.expiry_date && b.status === 'active' && b.quantity_on_hand > 0 && b.expiry_date >= todayStr)
    .sort((a, b) =>
      a.expiry_date.localeCompare(b.expiry_date) ||
      String(a.received_at).localeCompare(String(b.received_at)) ||
      a.id.localeCompare(b.id),
    );
  const expiredOnHand = normalized.filter((b) => b.status === 'active' && b.quantity_on_hand > 0 && b.expiry_date && b.expiry_date < todayStr);
  const available = usable.reduce((sum, b) => sum + b.quantity_on_hand, 0);

  let remaining = qty.value;
  const allocations = [];
  for (const batch of usable) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.quantity_on_hand);
    if (take <= 0) continue;
    allocations.push({
      batchId: batch.id,
      batchNumber: batch.batch_number,
      expiryDate: batch.expiry_date,
      quantity: take,
      quantityBefore: batch.quantity_on_hand,
      quantityAfter: batch.quantity_on_hand - take,
      unitCost: batch.unit_cost,
    });
    remaining -= take;
  }

  if (remaining > 0) {
    return {
      error: `Insufficient non-expired stock. Requested ${qty.value}, available ${available}.`,
      code: 'INSUFFICIENT_STOCK',
      requested: qty.value,
      available,
      expiredOnHandQuantity: expiredOnHand.reduce((sum, b) => sum + b.quantity_on_hand, 0),
      expiredBatchCount: expiredOnHand.length,
    };
  }

  return {
    ok: true,
    allocations,
    requested: qty.value,
    available,
    remainingAfter: available - qty.value,
    expiredOnHandQuantity: expiredOnHand.reduce((sum, b) => sum + b.quantity_on_hand, 0),
    expiredBatchCount: expiredOnHand.length,
  };
}

export function stockLevelStatus(onHand, reorderLevel) {
  const qty = Number(onHand || 0);
  const reorder = Number(reorderLevel || 0);
  if (qty <= 0) return 'out_of_stock';
  if (reorder > 0 && qty <= reorder) return 'low_stock';
  return 'in_stock';
}

export function computeReorderReport(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      const onHand = Number(item.on_hand || 0);
      const reorderLevel = Number(item.reorder_level || 0);
      return {
        ...item,
        on_hand: onHand,
        reorder_level: reorderLevel,
        status: stockLevelStatus(onHand, reorderLevel),
        deficit: Math.max(reorderLevel - onHand, 0),
      };
    })
    .filter((item) => item.status !== 'in_stock' || (item.reorder_level > 0 && item.on_hand <= item.reorder_level));
}

export function computeNearExpiryReport(batches = [], today = todayDateOnly(), withinDays = 30) {
  const days = Number(withinDays);
  const window = Number.isInteger(days) && days >= 0 ? days : 30;
  const todayStr = normalizeDateOnly(today) || todayDateOnly();
  return (Array.isArray(batches) ? batches : [])
    .map((batch) => {
      const expiry = normalizeDateOnly(batch.expiry_date);
      return {
        ...batch,
        expiry_date: expiry,
        days_until_expiry: daysUntilExpiry(expiry, todayStr),
        expired: isExpired(expiry, todayStr),
      };
    })
    .filter((batch) => batch.expiry_date && Number(batch.quantity_on_hand || 0) > 0 && String(batch.status) === 'active')
    .filter((batch) => batch.expired || (batch.days_until_expiry != null && batch.days_until_expiry <= window))
    .sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date)) || String(a.item_name || '').localeCompare(String(b.item_name || '')));
}

export const LEDGER_ENTRY_TYPES = ['receipt', 'dispense', 'adjust', 'transfer', 'return', 'write_off'];

export function validateLedgerEntry(entry = {}) {
  const type = String(entry.entryType || entry.entry_type || '').trim();
  if (!LEDGER_ENTRY_TYPES.includes(type)) return { error: `entryType must be one of: ${LEDGER_ENTRY_TYPES.join(', ')}` };
  const qty = Number(entry.quantity);
  if (!Number.isInteger(qty) || qty === 0) return { error: 'quantity must be a non-zero whole number.' };

  // Direction rules: receipts/returns add stock; dispense/write_off remove stock;
  // adjust/transfer are signed (positive in, negative out) as supplied.
  if ((type === 'receipt' || type === 'return') && qty < 0) return { error: `${type} quantity must be positive.` };
  if ((type === 'dispense' || type === 'write_off') && qty > 0) return { error: `${type} quantity must be negative.` };
  return { ok: true, type, quantity: qty };
}
