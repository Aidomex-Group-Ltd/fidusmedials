import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInvoiceTotals,
  guardRecordPayment,
  guardReversePayment,
  guardVerifyPayment,
  statusForPaidAmount,
} from './billing_rules.js';

test('computeInvoiceTotals rejects invoices without positive lines even when a total is supplied', () => {
  assert.match(computeInvoiceTotals([], { discount: 0, tax: 0 }).error, /at least one billable/);
  assert.match(computeInvoiceTotals([{ amount: 0 }]).error, /at least one billable/);
  assert.match(computeInvoiceTotals([{ amount: -500 }]).error, /at least one billable/);
});

test('computeInvoiceTotals sums only positive lines and ignores zero-value lines', () => {
  const result = computeInvoiceTotals([{ amount: 6000 }, { amount: 0 }, { amount: 3000 }]);
  assert.equal(result.subtotal, 9000);
  assert.equal(result.billable.length, 2);
  assert.equal(result.total, 9000);
});

test('computeInvoiceTotals clamps negative discount and tax to zero', () => {
  const result = computeInvoiceTotals([{ amount: 5000 }], { discount: -1000, tax: -500 });
  assert.equal(result.discount, 0);
  assert.equal(result.tax, 0);
  assert.equal(result.total, 5000);
});

test('computeInvoiceTotals applies discount and tax and rejects discount above subtotal', () => {
  const result = computeInvoiceTotals([{ amount: 10000 }], { discount: 2000, tax: 500 });
  assert.equal(result.total, 8500);
  assert.match(computeInvoiceTotals([{ amount: 1000 }], { discount: 1001 }).error, /Discount cannot/);
});

test('statusForPaidAmount reflects zero, partial and full payment', () => {
  assert.equal(statusForPaidAmount(0, 1000), 'issued');
  assert.equal(statusForPaidAmount(500, 1000), 'partially_paid');
  assert.equal(statusForPaidAmount(1000, 1000), 'paid');
});

test('guardRecordPayment rejects closed invoices and overpayment', () => {
  const base = { total: 1000, amount_paid: 0, currency: 'UGX' };
  assert.match(guardRecordPayment({ ...base, status: 'paid' }, 100).error, /Cannot record/);
  assert.match(guardRecordPayment({ ...base, status: 'cancelled' }, 100).error, /Cannot record/);
  assert.match(guardRecordPayment({ ...base, status: 'issued' }, 1001).error, /exceeds the outstanding/);
  assert.match(guardRecordPayment({ ...base, status: 'issued', amount_paid: 1000 }, 1).error, /already fully paid/);
  assert.equal(guardRecordPayment({ ...base, status: 'issued' }, 1000).ok, true);
});

test('guardVerifyPayment blocks overpayment and closed invoices', () => {
  const invoice = { total: 1000, amount_paid: 800, status: 'partially_paid', number: 'INV-1', currency: 'UGX' };
  const result = guardVerifyPayment(invoice, { amount: 200 });
  assert.equal(result.ok, true);
  assert.equal(result.paid, 1000);
  assert.equal(result.status, 'paid');
  assert.match(guardVerifyPayment(invoice, { amount: 300 }).error, /overpay/);
  assert.match(guardVerifyPayment({ ...invoice, status: 'refunded' }, { amount: 100 }).error, /cannot accept payments/);
});

test('guardReversePayment only moves balances for verified payments', () => {
  const invoice = { total: 1000, amount_paid: 1000, status: 'paid' };
  const verified = guardReversePayment(invoice, { status: 'verified', amount: 400 }, 'refunded');
  assert.equal(verified.wasVerified, true);
  assert.equal(verified.paid, 600);
  assert.equal(verified.status, 'partially_paid');

  const recorded = guardReversePayment({ total: 1000, amount_paid: 0, status: 'issued' }, { status: 'recorded', amount: 400 }, 'failed');
  assert.equal(recorded.paid, 0);
  assert.equal(recorded.status, 'issued');

  assert.match(guardReversePayment(invoice, { status: 'refunded', amount: 100 }, 'failed').error, /cannot be changed/);
});
