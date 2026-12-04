import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNearExpiryReport,
  computeReorderReport,
  isExpired,
  planFefoDispense,
  stockLevelStatus,
  validateLedgerEntry,
} from './pharmacy_rules.js';

test('FEFO picks earliest-expiry batch first', () => {
  const plan = planFefoDispense([
    { id: 'b2', batch_number: 'B2', expiry_date: '2026-06-01', quantity_on_hand: 10, status: 'active', unit_cost: 100 },
    { id: 'b1', batch_number: 'B1', expiry_date: '2026-05-01', quantity_on_hand: 10, status: 'active', unit_cost: 100 },
  ], 6, '2026-04-01');
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.allocations.map((a) => [a.batchId, a.quantity]), [['b1', 6]]);
  assert.equal(plan.allocations[0].quantityAfter, 4);
});

test('FEFO splits across batches when earliest expires first but is insufficient', () => {
  const plan = planFefoDispense([
    { id: 'b1', batch_number: 'B1', expiry_date: '2026-05-01', quantity_on_hand: 3, status: 'active' },
    { id: 'b2', batch_number: 'B2', expiry_date: '2026-06-01', quantity_on_hand: 5, status: 'active' },
    { id: 'b3', batch_number: 'B3', expiry_date: '2026-07-01', quantity_on_hand: 9, status: 'active' },
  ], 7, '2026-04-01');
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.allocations.map((a) => [a.batchId, a.quantity, a.quantityAfter]), [['b1', 3, 0], ['b2', 4, 1]]);
  assert.equal(plan.remainingAfter, 10);
});

test('FEFO blocks expired and insufficient stock and never goes negative', () => {
  const expired = planFefoDispense([
    { id: 'b1', batch_number: 'B1', expiry_date: '2026-03-01', quantity_on_hand: 10, status: 'active' },
  ], 1, '2026-04-01');
  assert.equal(expired.ok, undefined);
  assert.equal(expired.code, 'INSUFFICIENT_STOCK');
  assert.equal(expired.available, 0);
  assert.equal(expired.expiredOnHandQuantity, 10);

  const insufficient = planFefoDispense([
    { id: 'b1', batch_number: 'B1', expiry_date: '2026-12-01', quantity_on_hand: 2, status: 'active' },
  ], 3, '2026-04-01');
  assert.match(insufficient.error, /Insufficient non-expired stock/);
  assert.equal(insufficient.available, 2);
});

test('FEFO ignores quarantined/depleted rows and uses stable tie-breakers', () => {
  const plan = planFefoDispense([
    { id: 'bq', batch_number: 'BQ', expiry_date: '2026-01-01', quantity_on_hand: 99, status: 'quarantined' },
    { id: 'b2', batch_number: 'B2', expiry_date: '2026-05-01', quantity_on_hand: 0, status: 'active' },
    { id: 'b1', batch_number: 'B1', expiry_date: '2026-06-01', quantity_on_hand: 2, status: 'active', received_at: '2026-01-02' },
    { id: 'b0', batch_number: 'B0', expiry_date: '2026-06-01', quantity_on_hand: 2, status: 'active', received_at: '2026-01-01' },
  ], 3, '2026-04-01');
  assert.deepEqual(plan.allocations.map((a) => a.batchId), ['b0', 'b1']);
});

test('stock status and reorder report flag low/out-of-stock', () => {
  assert.equal(stockLevelStatus(0, 5), 'out_of_stock');
  assert.equal(stockLevelStatus(2, 5), 'low_stock');
  assert.equal(stockLevelStatus(6, 5), 'in_stock');
  const report = computeReorderReport([
    { id: 'i1', name: 'A', on_hand: 1, reorder_level: 5 },
    { id: 'i2', name: 'B', on_hand: 10, reorder_level: 5 },
    { id: 'i3', name: 'C', on_hand: 0, reorder_level: 0 },
  ]);
  assert.deepEqual(report.map((r) => [r.id, r.status, r.deficit]), [['i1', 'low_stock', 4], ['i3', 'out_of_stock', 0]]);
});

test('near-expiry report finds expired and soon-to-expire active batches only', () => {
  const report = computeNearExpiryReport([
    { id: 'b1', item_name: 'A', expiry_date: '2026-04-10', quantity_on_hand: 5, status: 'active' },
    { id: 'b2', item_name: 'B', expiry_date: '2026-03-01', quantity_on_hand: 2, status: 'active' },
    { id: 'b3', item_name: 'C', expiry_date: '2026-06-01', quantity_on_hand: 2, status: 'active' },
    { id: 'b4', item_name: 'D', expiry_date: '2026-04-05', quantity_on_hand: 0, status: 'active' },
  ], '2026-04-01', 30);
  assert.deepEqual(report.map((r) => [r.id, r.expired]), [['b2', true], ['b1', false]]);
  assert.equal(isExpired('2026-03-31', '2026-04-01'), true);
});

test('ledger entry direction rules are enforced', () => {
  assert.equal(validateLedgerEntry({ entryType: 'receipt', quantity: 5 }).ok, true);
  assert.match(validateLedgerEntry({ entryType: 'receipt', quantity: -5 }).error, /positive/);
  assert.equal(validateLedgerEntry({ entryType: 'dispense', quantity: -2 }).ok, true);
  assert.match(validateLedgerEntry({ entryType: 'dispense', quantity: 2 }).error, /negative/);
  assert.equal(validateLedgerEntry({ entryType: 'adjust', quantity: -1 }).ok, true);
  assert.match(validateLedgerEntry({ entryType: 'oops', quantity: 1 }).error, /entryType/);
});
