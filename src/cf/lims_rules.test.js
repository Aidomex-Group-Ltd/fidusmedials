import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSpecimenTransition,
  buildBarcodePayload,
  makeAccessionNumber,
  makeBarcodeValue,
  normalizeResult,
  summarizeResults,
} from './lims_rules.js';

test('specimen transitions enforce legal path and reject invalid jumps', () => {
  assert.equal(assertSpecimenTransition('awaiting_collection', 'collected').ok, true);
  assert.equal(assertSpecimenTransition('collected', 'received').ok, true);
  assert.equal(assertSpecimenTransition('received', 'processing').ok, true);
  assert.equal(assertSpecimenTransition('processing', 'completed').ok, true);
  assert.match(assertSpecimenTransition('awaiting_collection', 'completed').error, /Cannot move specimen/);
  assert.match(assertSpecimenTransition('completed', 'received').error, /Allowed: none/);
  assert.equal(assertSpecimenTransition('collected', 'rejected').ok, true);
});

test('accession/barcode are deterministic and payload is scannable', () => {
  const acc = makeAccessionNumber(new Date('2026-12-04T10:00:00Z'), 7);
  assert.equal(acc, 'ACC-20261204-0007');
  assert.equal(makeBarcodeValue(acc), 'ACC-20261204-0007');
  const payload = buildBarcodePayload({ accessionNumber: acc, patientRef: 'P-1', patientName: 'Jane', testName: 'CBC', specimenType: 'Blood' });
  assert.match(payload, /^FIDUS\|ACC=ACC-20261204-0007\|/);
  assert.match(payload, /TEST=CBC/);
});

test('result flagging detects abnormal from reference range and preserves explicit critical', () => {
  const normal = normalizeResult({ name: 'Hb', value: '13.0', reference_range: '12-16' });
  assert.equal(normal.flag, 'normal');
  assert.equal(normal.critical, false);
  const abnormal = normalizeResult({ name: 'Hb', value: '9.0', reference_range: '12-16' });
  assert.equal(abnormal.flag, 'abnormal');
  const critical = normalizeResult({ name: 'K', value: '7.1', reference_range: '3.5-5.0', critical_high: 6.5 });
  assert.equal(critical.flag, 'critical');
  assert.equal(critical.critical, true);
  const explicit = normalizeResult({ name: 'Glucose', value: '2.0', reference_range: '3.5-6.0', flag: 'critical' });
  assert.equal(explicit.critical, true);
});

test('summarizeResults reports critical/abnormal presence', () => {
  const s = summarizeResults([
    { name: 'Hb', value: '13.0', reference_range: '12-16' },
    { name: 'Na', value: '120', reference_range: '135-145', critical_low: 125 },
  ]);
  assert.equal(s.hasAbnormal, true);
  assert.equal(s.hasCritical, true);
  assert.equal(s.results.length, 2);
});
