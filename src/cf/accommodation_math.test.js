import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toDate,
  calculateNights,
  calculateAccommodationCharge,
  buildAccommodationBreakdown,
} from './accommodation_math.js';

test('toDate parses SQLite datetime as UTC', () => {
  const parsed = toDate('2026-12-04 12:00:00');
  assert.ok(parsed instanceof Date);
  assert.equal(parsed.toISOString(), '2026-12-04T12:00:00.000Z');
});

test('toDate rejects invalid input', () => {
  assert.equal(toDate('not-a-date'), null);
  assert.equal(toDate(null), null);
});

test('calculateNights bills any started night', () => {
  const admitted = new Date('2026-12-01T10:00:00Z');
  assert.equal(calculateNights(admitted, new Date('2026-12-01T18:00:00Z')), 1);
  assert.equal(calculateNights(admitted, new Date('2026-12-02T09:59:00Z')), 1);
  assert.equal(calculateNights(admitted, new Date('2026-12-02T10:01:00Z')), 2);
  assert.equal(calculateNights(admitted, new Date('2026-12-04T10:00:00Z')), 3);
});

test('calculateNights never returns less than one for a valid stay', () => {
  const admitted = new Date('2026-12-01T10:00:00Z');
  assert.equal(calculateNights(admitted, new Date('2026-12-01T10:00:00Z')), 1);
  assert.equal(calculateNights(admitted, new Date('2026-11-30T10:00:00Z')), 1);
});

test('calculateNights returns 0 when a date is missing', () => {
  assert.equal(calculateNights(null, new Date()), 0);
  assert.equal(calculateNights(new Date(), null), 0);
});

test('calculateAccommodationCharge multiplies rate by whole nights', () => {
  assert.equal(calculateAccommodationCharge(30000, 3), 90000);
  assert.equal(calculateAccommodationCharge(40000, 1), 40000);
  assert.equal(calculateAccommodationCharge(100000, 2), 200000);
  assert.equal(calculateAccommodationCharge(30000, 0), 0);
  assert.equal(calculateAccommodationCharge(0, 3), 0);
});

test('buildAccommodationBreakdown reports the configured package', () => {
  assert.deepEqual(
    buildAccommodationBreakdown({
      packageName: 'Standard Package',
      packageCode: 'STANDARD',
      nightlyRate: 40000,
      nights: 4,
      currency: 'UGX',
    }),
    {
      packageName: 'Standard Package',
      packageCode: 'STANDARD',
      nightlyRate: 40000,
      nights: 4,
      total: 160000,
      currency: 'UGX',
    },
  );
});
