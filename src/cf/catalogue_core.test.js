import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInvoiceLine,
  isSelectablePrice,
  parsePrice,
  prepareImportRows,
  resolveEffectivePrice,
  summarizeImportComparison,
} from './catalogue_core.js';

test('parsePrice understands fixed, formatted and range values', () => {
  assert.equal(parsePrice(6000).value, 6000);
  assert.equal(parsePrice('6,000').value, 6000);
  assert.deepEqual(parsePrice('5,000 - 10,000'), {
    kind: 'range',
    value: null,
    min: 5000,
    max: 10000,
    raw: '5,000 - 10,000',
  });
  assert.equal(parsePrice('').kind, 'missing');
  assert.equal(parsePrice('call us').kind, 'text');
  assert.equal(parsePrice('12,000.4').value, 12000);
});

test('prepareImportRows accepts valid rows and derives category metadata', () => {
  const { items, issues, summary } = prepareImportRows([
    { code: 'phm-001', name: 'Abgenta eye drop', unit: 'Bottle / Drop', price: '6,000', status: 'Active' },
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0].code, 'PHM-001');
  assert.equal(items[0].categoryCode, 'PHM');
  assert.equal(items[0].department, 'Pharmacy');
  assert.equal(items[0].unitPrice, 6000);
  assert.equal(items[0].priceStatus, 'active');
  assert.equal(items[0].active, 1);
  assert.equal(summary.errors, 0);
  assert.ok(issues.every((issue) => issue.severity !== 'error'));
});

test('prepareImportRows never silently drops invalid rows', () => {
  const { items, issues, skipped } = prepareImportRows([
    { code: '', name: 'No code' },
    { code: 'PHM-001', name: 'Valid' },
    { code: 'phm-001', name: 'Duplicate' },
    { code: 'ZZZ-999', name: 'Unknown category' },
  ]);
  assert.equal(items.length, 1);
  assert.equal(skipped, 3);
  assert.equal(issues.filter((issue) => issue.severity === 'error').length, 3);
});

test('range and verify prices are stored inactive', () => {
  const { items } = prepareImportRows([
    { code: 'PHM-008', name: 'Albendazole', unit: 'Bottle', priceRaw: '5,000 - 7,000', status: 'Verify Price' },
    { code: 'CON-017', name: 'Gauze roll 1/2kg', unit: 'Roll', price: 80000, status: 'Verify Price' },
  ]);
  assert.equal(items[0].unitPrice, null);
  assert.equal(items[0].priceStatus, 'verify');
  assert.equal(items[0].active, 0);
  assert.equal(items[1].unitPrice, 80000);
  assert.equal(items[1].priceStatus, 'verify');
  assert.equal(items[1].active, 0);
});

test('prepareImportRows rejects negative and inverted price ranges', () => {
  const first = prepareImportRows([{ code: 'PHM-001', name: 'A', unit: 'x', price: -1 }]);
  assert.equal(first.items.length, 0);
  const second = prepareImportRows([{ code: 'PHM-001', name: 'A', unit: 'x', priceMin: 10, priceMax: 5 }]);
  assert.equal(second.items.length, 0);
});

test('facility overrides win over the global price', () => {
  const global = { unit_price: 6000, currency: 'UGX', price_status: 'active' };
  const override = { id: 'ovr_1', unit_price: 7500, currency: 'UGX', active: 1 };
  const resolved = resolveEffectivePrice(global, override);
  assert.equal(resolved.unitPrice, 7500);
  assert.equal(resolved.source, 'facility_override');
  assert.deepEqual(resolveEffectivePrice(global, null).unitPrice, 6000);
});

test('buildInvoiceLine ignores browser-supplied price for catalogue items', () => {
  const line = buildInvoiceLine(
    { catalogueId: 'cat_1', quantity: 3, unit_price: 1 },
    { id: 'cat_1', code: 'PHM-001', name: 'Abgenta', unit: 'Bottle', unit_price: 6000, currency: 'UGX', price_status: 'active', active: 1 },
    null,
    'fac_default',
  );
  assert.equal(line.unit_price, 6000);
  assert.equal(line.amount, 18000);
  assert.equal(line.price_source, 'global');
  assert.equal(line.catalogueId, 'cat_1');
});

test('buildInvoiceLine uses the manual price only for manual lines', () => {
  const line = buildInvoiceLine({ description: 'Dressing', unit_price: 2500, quantity: 2 });
  assert.equal(line.unit_price, 2500);
  assert.equal(line.amount, 5000);
  assert.equal(line.price_source, 'manual');
});

test('isSelectablePrice requires active, fixed and billable', () => {
  const base = { active: 1 };
  assert.equal(isSelectablePrice(base, { unitPrice: 6000, priceStatus: 'active' }), true);
  assert.equal(isSelectablePrice(base, { unitPrice: null, priceStatus: 'verify' }), false);
  assert.equal(isSelectablePrice({ active: 0 }, { unitPrice: 6000, priceStatus: 'active' }), false);
});

test('summarizeImportComparison detects new, changed and unchanged rows', () => {
  const existing = new Map([
    ['PHM-001', { name: 'Abgenta eye drop', unit: 'Bottle / Drop', unit_price: 6000, price_status: 'active', active: 1, effective_from: '2026-01-01' }],
  ]);
  const result = summarizeImportComparison(
    [
      { code: 'PHM-001', name: 'Abgenta eye drop', unit: 'Bottle / Drop', unitPrice: 6000, priceStatus: 'active', active: 1, effectiveFrom: '2026-01-01' },
      { code: 'PHM-002', name: 'New item', unit: 'Bottle', unitPrice: 3000, priceStatus: 'active', active: 1, effectiveFrom: '2026-01-01' },
    ],
    existing,
  );
  assert.deepEqual(result, { inserted: 1, updated: 0, unchanged: 1 });
});
