// src/cf/billing_rules.js
// Pure invoice and payment rules. Keeping these free of D1/Workers APIs lets
// the financial integrity guarantees be unit-tested directly and reused by the
// HTTP handlers without duplicating thresholds or status rules.

export const CLOSED_INVOICE_STATUSES = ['paid', 'cancelled', 'refunded'];
const EPSILON = 0.001;

/**
 * Compute authoritative invoice totals from resolved lines. A client-supplied
 * total is never an input: if there are no positive line amounts the invoice is
 * rejected.
 */
export function computeInvoiceTotals(items = [], options = {}) {
  const billable = (Array.isArray(items) ? items : []).filter((item) => Number(item?.amount) > 0);
  if (!billable.length) {
    return { error: 'An invoice needs at least one billable line item with an amount greater than zero.' };
  }
  const subtotal = billable.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const discount = Math.max(Number(options?.discount || 0) || 0, 0);
  const tax = Math.max(Number(options?.tax || 0) || 0, 0);
  if (discount > subtotal) {
    return { error: 'Discount cannot be greater than the invoice subtotal.' };
  }
  const total = Math.max(subtotal - discount + tax, 0);
  return { billable, subtotal, discount, tax, total };
}

export function statusForPaidAmount(paid, total) {
  const value = Number(paid || 0);
  const due = Number(total || 0);
  if (value <= EPSILON) return 'issued';
  if (value >= due - EPSILON) return 'paid';
  return 'partially_paid';
}

/**
 * Guard recording a new (unverified) payment. Returns `{ error, status }` when
 * the payment must be rejected, otherwise the outstanding balance.
 */
export function guardRecordPayment(invoice, amount) {
  const value = Number(amount || 0);
  if (!(value > 0)) return { error: 'Payment amount must be greater than zero.', status: 400 };
  const invoiceStatus = String(invoice?.status || '');
  if (CLOSED_INVOICE_STATUSES.includes(invoiceStatus)) {
    return {
      error: `Cannot record a payment against an invoice that is ${invoiceStatus.replace(/_/g, ' ')}.`,
      status: 409,
    };
  }
  const outstanding = Math.max(Number(invoice?.total || 0) - Number(invoice?.amount_paid || 0), 0);
  if (outstanding <= EPSILON) return { error: 'This invoice is already fully paid.', status: 409 };
  if (value > outstanding + EPSILON) {
    return {
      error: `Payment exceeds the outstanding balance of ${invoice?.currency || 'UGX'} ${outstanding.toLocaleString()}.`,
      status: 400,
    };
  }
  return { ok: true, outstanding };
}

/**
 * Guard verifying a recorded payment. Returns `{ error, status }` or the new
 * paid amount and invoice status.
 */
export function guardVerifyPayment(invoice, payment) {
  const invoiceStatus = String(invoice?.status || '');
  if (['cancelled', 'refunded'].includes(invoiceStatus)) {
    return {
      error: `Invoice ${invoice?.number || ''} is ${invoiceStatus.replace(/_/g, ' ')} and cannot accept payments.`.trim(),
      status: 409,
    };
  }
  const total = Number(invoice?.total || 0);
  const paid = Number(invoice?.amount_paid || 0) + Number(payment?.amount || 0);
  if (paid > total + EPSILON) {
    const outstanding = Math.max(total - Number(invoice?.amount_paid || 0), 0);
    return {
      error: `Verifying this payment would overpay the invoice. Outstanding balance is ${invoice?.currency || 'UGX'} ${outstanding.toLocaleString()}.`,
      status: 400,
    };
  }
  return { ok: true, paid, status: statusForPaidAmount(paid, total) };
}

/**
 * Reversal rules for a verified payment being marked failed/refunded.
 */
export function guardReversePayment(invoice, payment, nextStatus) {
  if (!['recorded', 'verified'].includes(String(payment?.status || ''))) {
    return {
      error: `A payment that is already ${String(payment?.status || '').replace(/_/g, ' ')} cannot be changed to ${nextStatus}.`,
      status: 409,
    };
  }
  const wasVerified = String(payment?.status) === 'verified';
  const paid = wasVerified
    ? Math.max(Number(invoice?.amount_paid || 0) - Number(payment?.amount || 0), 0)
    : Number(invoice?.amount_paid || 0);
  return {
    ok: true,
    wasVerified,
    paid,
    status: wasVerified ? statusForPaidAmount(paid, Number(invoice?.total || 0)) : invoice?.status,
  };
}
