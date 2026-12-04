import * as auth from './auth';
import { docShell, esc, money, toCsv, verificationCode } from './print_docs_rules';

type Ctx = ExecutionContext;
const DB = (): any => (auth as any).getEnv?.()?.DB;
const rows = (res: any): any[] => (Array.isArray(res) ? res : res?.results || []);
const err = (message: string, status = 400) => ({ status, json: { success: false, message } });
const actorOf = (user: any) => ({ id: user?.sub ?? null, email: user?.email ?? null, role: user?.role ?? null });

const STAFF = ['System Administrator','Administrator','Facility Administrator','Admin & Finance','Billing / Finance Staff','Doctor','Clinician','Nurse','Midwife','Pharmacy Staff','Pharmacist','Laboratory Staff','Laboratory Personnel','Radiology Staff','Receptionist','Medical Director'];
const FINANCE = ['System Administrator','Administrator','Facility Administrator','Admin & Finance','Billing / Finance Staff','Medical Director'];

async function requireRole(ctx: Ctx, token: string | null, ip: string | undefined, roles: string[]) {
  const a = await auth.requireAuth(ctx, token, ip);
  if (!a.ok) return a;
  if (a.user!.role === 'Patient') return { ok: false, status: 403, json: { success: false, message: 'Staff access required.' } } as any;
  if (!roles.includes(a.user!.role)) return { ok: false, status: 403, json: { success: false, message: `Requires role: ${roles.join(', ')}` } } as any;
  return a;
}
async function audit(ctx: Ctx, user: any, event: string, targetId: string, details: any, ip?: string) {
  return auth.audit(ctx, event, actorOf(user), targetId, 'document_export', details, ip);
}

function htmlResponse(html: string, status = 200) {
  return { status, html };
}

async function getInvoice(db: any, id: string) {
  return db.prepare(`SELECT i.*, u.name AS patient_name, u.email AS patient_email, p.patient_number
    FROM invoices i LEFT JOIN users u ON u.id=i.patient_user_id LEFT JOIN patient_profiles p ON p.user_id=i.patient_user_id WHERE i.id=?`).bind(id).first<any>();
}

export async function printInvoice(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, FINANCE);
  if (!a.ok) return a;
  const db = DB(); const id = String(new URL(url).searchParams.get('id') || '');
  const inv = await getInvoice(db, id);
  if (!inv) return err('Invoice not found.', 404);
  const items = JSON.parse(inv.items_json || '[]');
  const verification = verificationCode('INV', inv.id);
  const lines = items.map((it: any, i: number) => `<tr><td>${i+1}</td><td>${esc(it.description||it.name||'Item')}</td><td>${esc(it.code||'')}</td><td>${Number(it.quantity||1)}</td><td>${money(it.unit_price ?? it.unitPrice ?? 0, inv.currency)}</td><td>${money(it.amount||0, inv.currency)}</td></tr>`).join('');
  const body = `<div class="grid"><div class="box"><b>Bill To</b><div>${esc(inv.patient_name||'Patient')}</div><div class="muted">${esc(inv.patient_number||'-')} · ${esc(inv.patient_email||'')}</div></div><div class="box"><b>Invoice</b><div>Status: <span class="badge">${esc(inv.status)}</span></div><div>Issued: ${esc(inv.issued_at||inv.created_at||'')}</div><div>Due: ${esc(inv.due_at||'-')}</div></div></div>
  <table><thead><tr><th>#</th><th>Description</th><th>Code</th><th>Qty</th><th>Unit</th><th>Amount</th></tr></thead><tbody>${lines || '<tr><td colspan="6" class="muted">No lines</td></tr>'}</tbody></table>
  <table style="max-width:360px;margin-left:auto"><tr><td>Subtotal</td><td>${money(inv.subtotal, inv.currency)}</td></tr><tr><td>Discount</td><td>${money(inv.discount, inv.currency)}</td></tr><tr><td>Tax</td><td>${money(inv.tax, inv.currency)}</td></tr><tr class="total"><td>Total</td><td>${money(inv.total, inv.currency)}</td></tr><tr><td>Amount paid</td><td>${money(inv.amount_paid, inv.currency)}</td></tr><tr><td>Balance</td><td>${money(Math.max(Number(inv.total||0)-Number(inv.amount_paid||0),0), inv.currency)}</td></tr></table>`;
  await audit(ctx, a.user, 'document_printed', inv.id, { type: 'invoice', number: inv.number }, ip);
  return htmlResponse(docShell({ title: 'TAX INVOICE', subtitle: 'Patient billing statement', docNumber: inv.number, verification, bodyHtml: body }));
}

export async function printReceipt(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, FINANCE);
  if (!a.ok) return a;
  const db = DB(); const id = String(new URL(url).searchParams.get('id') || '');
  const p = await db.prepare(`SELECT pay.*, inv.number AS invoice_number, inv.total AS invoice_total, inv.amount_paid, inv.currency AS inv_currency, u.name AS patient_name, pr.patient_number
    FROM invoice_payments pay JOIN invoices inv ON inv.id=pay.invoice_id LEFT JOIN users u ON u.id=pay.patient_user_id LEFT JOIN patient_profiles pr ON pr.user_id=pay.patient_user_id WHERE pay.id=?`).bind(id).first<any>();
  if (!p) return err('Payment/receipt not found.', 404);
  const verification = verificationCode('RCT', p.id);
  const body = `<div class="grid"><div class="box"><b>Received From</b><div>${esc(p.patient_name||'Patient')}</div><div class="muted">${esc(p.patient_number||'-')}</div></div>
  <div class="box"><b>Receipt</b><div>Status: <span class="badge">${esc(p.status)}</div><div>Date: ${esc(p.created_at||'')}</div><div>Method: ${esc(p.method||'-')}</div><div>Reference: ${esc(p.reference||'-')}</div></div></div>
  <table><tbody><tr><th>Invoice</th><td>${esc(p.invoice_number||p.invoice_id)}</td></tr><tr><th>Amount received</th><td class="total">${money(p.amount, p.currency||p.inv_currency)}</td></tr><tr><th>Invoice total</th><td>${money(p.invoice_total, p.inv_currency)}</td></tr><tr><th>Amount paid (to date)</th><td>${money(p.amount_paid, p.inv_currency)}</td></tr><tr><th>Balance</th><td>${money(Math.max(Number(p.invoice_total||0)-Number(p.amount_paid||0),0), p.inv_currency)}</td></tr></tbody></table>`;
  await audit(ctx, a.user, 'document_printed', p.id, { type: 'receipt', invoice: p.invoice_number }, ip);
  return htmlResponse(docShell({ title: 'PAYMENT RECEIPT', subtitle: 'Official receipt', docNumber: `RCT-${String(p.id).slice(-8).toUpperCase()}`, verification, bodyHtml: body }));
}

export async function printLabReport(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, STAFF);
  if (!a.ok) return a;
  const db = DB(); const id = String(new URL(url).searchParams.get('id') || '');
  const r = await db.prepare(`SELECT r.*, u.name AS patient_name, p.patient_number FROM lab_reports r LEFT JOIN users u ON u.id=r.patient_user_id LEFT JOIN patient_profiles p ON p.user_id=r.patient_user_id WHERE r.id=?`).bind(id).first<any>();
  if (!r) return err('Lab report not found.', 404);
  const results = JSON.parse(r.results_json || '[]');
  const verification = verificationCode('LAB', r.id);
  const lines = (Array.isArray(results)?results:[]).map((x:any)=>`<tr><td>${esc(x.name||'')}</td><td>${esc(x.value??'')}</td><td>${esc(x.unit||'')}</td><td>${esc(x.reference_range||'')}</td><td>${esc(x.flag||'')}</td></tr>`).join('');
  const body = `<div class="grid"><div class="box"><b>Patient</b><div>${esc(r.patient_name||'')}</div><div class="muted">${esc(r.patient_number||'-')}</div></div><div class="box"><b>Report</b><div>Test: ${esc(r.test_name)}</div><div>Status: <span class="badge">${esc(r.status)}</span></div><div>Requested: ${esc(r.requested_at||'')}</div><div>Released: ${esc(r.released_at||'-')}</div></div></div>
  <table><thead><tr><th>Analyte</th><th>Value</th><th>Unit</th><th>Reference</th><th>Flag</th></tr></thead><tbody>${lines || '<tr><td colspan="5" class="muted">No results recorded</td></tr>'}</tbody></table>
  <div class="box"><b>Comments</b><div>${esc(r.comments||'-')}</div></div>`;
  await audit(ctx, a.user, 'document_printed', r.id, { type: 'lab_report', reference: r.reference }, ip);
  return htmlResponse(docShell({ title: 'LABORATORY REPORT', subtitle: 'Diagnostic results', docNumber: r.reference || r.id, verification, bodyHtml: body }));
}

export async function printPrescription(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, STAFF);
  if (!a.ok) return a;
  const db = DB(); const id = String(new URL(url).searchParams.get('id') || '');
  const r = await db.prepare(`SELECT rx.*, u.name AS patient_name, p.patient_number FROM prescriptions rx LEFT JOIN users u ON u.id=rx.patient_user_id LEFT JOIN patient_profiles p ON p.user_id=rx.patient_user_id WHERE rx.id=?`).bind(id).first<any>();
  if (!r) return err('Prescription not found.', 404);
  const verification = verificationCode('RX', r.id);
  const body = `<div class="grid"><div class="box"><b>Patient</b><div>${esc(r.patient_name||'')}</div><div class="muted">${esc(r.patient_number||'-')}</div></div><div class="box"><b>Prescription</b><div>Status: <span class="badge">${esc(r.status)}</span></div><div>Date: ${esc(r.created_at||'')}</div><div>Prescriber: ${esc(r.clinician_name||'-')}</div></div></div>
  <table><tbody><tr><th>Medication</th><td>${esc(r.medication)}</td></tr><tr><th>Strength</th><td>${esc(r.strength||'-')}</td></tr><tr><th>Dosage</th><td>${esc(r.dosage||'-')}</td></tr><tr><th>Route</th><td>${esc(r.route||'-')}</td></tr><tr><th>Frequency</th><td>${esc(r.frequency||'-')}</td></tr><tr><th>Duration</th><td>${esc(r.duration||'-')}</td></tr><tr><th>Quantity</th><td>${esc(r.quantity||'-')}</td></tr><tr><th>Instructions</th><td>${esc(r.instructions||'-')}</td></tr></tbody></table>`;
  await audit(ctx, a.user, 'document_printed', r.id, { type: 'prescription', reference: r.reference }, ip);
  return htmlResponse(docShell({ title: 'PRESCRIPTION', subtitle: 'Medication order', docNumber: r.reference || r.id, verification, bodyHtml: body }));
}

export async function printDischargeSummary(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, STAFF);
  if (!a.ok) return a;
  const db = DB(); const admissionId = String(new URL(url).searchParams.get('admissionId') || new URL(url).searchParams.get('id') || '');
  const r = await db.prepare(`SELECT a.*, b.bed_number, b.ward_type, u.name AS patient_name, p.patient_number FROM bed_admissions a LEFT JOIN beds b ON b.id=a.bed_id LEFT JOIN users u ON u.id=a.patient_user_id LEFT JOIN patient_profiles p ON p.user_id=a.patient_user_id WHERE a.id=?`).bind(admissionId).first<any>();
  if (!r) return err('Admission not found.', 404);
  const verification = verificationCode('DSC', r.id);
  const body = `<div class="grid"><div class="box"><b>Patient</b><div>${esc(r.patient_name||'')}</div><div class="muted">${esc(r.patient_number||'-')}</div></div><div class="box"><b>Admission</b><div>Ward/Bed: ${esc(r.ward_type||'-')} / ${esc(r.bed_number||'-')}</div><div>Admitted: ${esc(r.admitted_at||'')}</div><div>Discharged: ${esc(r.discharged_at||'Not discharged')}</div></div></div>
  <div class="box"><b>Admission notes</b><div>${esc(r.notes||'-')}</div></div><div class="box" style="margin-top:10px"><b>Discharge notes / summary</b><div>${esc(r.discharge_notes||'-')}</div></div>`;
  await audit(ctx, a.user, 'document_printed', r.id, { type: 'discharge_summary' }, ip);
  return htmlResponse(docShell({ title: 'DISCHARGE SUMMARY', subtitle: 'Inpatient discharge summary', docNumber: r.id, verification, bodyHtml: body }));
}

export async function printPatientStatement(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, FINANCE);
  if (!a.ok) return a;
  const db = DB(); const patientId = String(new URL(url).searchParams.get('patientId') || new URL(url).searchParams.get('id') || '');
  const patient = await db.prepare(`SELECT u.id,u.name,u.email,p.patient_number FROM users u LEFT JOIN patient_profiles p ON p.user_id=u.id WHERE u.id=? AND u.role='Patient'`).bind(patientId).first<any>();
  if (!patient) return err('Patient not found.', 404);
  const invs = rows(await db.prepare(`SELECT id,number,issued_at,total,amount_paid,currency,status FROM invoices WHERE patient_user_id=? ORDER BY created_at DESC LIMIT 200`).bind(patientId).all());
  const total = invs.reduce((s:any,i:any)=>s+Number(i.total||0),0);
  const paid = invs.reduce((s:any,i:any)=>s+Number(i.amount_paid||0),0);
  const bal = Math.max(total-paid,0);
  const currency = invs[0]?.currency || 'UGX';
  const lines = invs.map((i:any)=>`<tr><td>${esc(i.number)}</td><td>${esc((i.issued_at||'').slice(0,10))}</td><td>${money(i.total,i.currency)}</td><td>${money(i.amount_paid,i.currency)}</td><td>${money(Math.max(Number(i.total||0)-Number(i.amount_paid||0),0),i.currency)}</td><td>${esc(i.status)}</td></tr>`).join('');
  const verification = verificationCode('STMT', patient.id);
  const body = `<div class="grid"><div class="box"><b>Patient</b><div>${esc(patient.name||'')}</div><div class="muted">${esc(patient.patient_number||'-')} · ${esc(patient.email||'')}</div></div><div class="box"><b>Summary</b><div>Total billed: ${money(total,currency)}</div><div>Total paid: ${money(paid,currency)}</div><div class="total">Balance due: ${money(bal,currency)}</div></div></div>
  <table><thead><tr><th>Invoice</th><th>Date</th><th>Total</th><th>Paid</th><th>Balance</th><th>Status</th></tr></thead><tbody>${lines || '<tr><td colspan="6" class="muted">No invoices</td></tr>'}</tbody></table>`;
  await audit(ctx, a.user, 'document_printed', patient.id, { type: 'patient_statement', invoiceCount: invs.length }, ip);
  return htmlResponse(docShell({ title: 'PATIENT STATEMENT', subtitle: 'Account statement', docNumber: patient.patient_number || patient.id, verification, bodyHtml: body }));
}

export async function exportInvoicesCsv(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, FINANCE);
  if (!a.ok) return a;
  const db = DB(); const u = new URL(url);
  const patientId = String(u.searchParams.get('patientId') || '').trim();
  const q = patientId
    ? db.prepare(`SELECT i.number,i.issued_at,i.status,i.subtotal,i.discount,i.tax,i.total,i.amount_paid,i.currency,u.name AS patient_name,p.patient_number FROM invoices i LEFT JOIN users u ON u.id=i.patient_user_id LEFT JOIN patient_profiles p ON p.user_id=i.patient_user_id WHERE i.patient_user_id=? ORDER BY i.created_at DESC LIMIT 1000`).bind(patientId)
    : db.prepare(`SELECT i.number,i.issued_at,i.status,i.subtotal,i.discount,i.tax,i.total,i.amount_paid,i.currency,u.name AS patient_name,p.patient_number FROM invoices i LEFT JOIN users u ON u.id=i.patient_user_id LEFT JOIN patient_profiles p ON p.user_id=i.patient_user_id ORDER BY i.created_at DESC LIMIT 1000`);
  const data = rows(await q.all());
  await audit(ctx, a.user, 'document_exported', patientId || 'all', { type: 'invoices_csv', count: data.length }, ip);
  return { status: 200, csv: toCsv(data, ['number','issued_at','patient_name','patient_number','status','subtotal','discount','tax','total','amount_paid','currency']), filename: 'invoices.csv' };
}

export async function exportPaymentsCsv(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, FINANCE);
  if (!a.ok) return a;
  const db = DB();
  const data = rows(await db.prepare(`SELECT pay.created_at,pay.status,pay.amount,pay.currency,pay.method,pay.reference,inv.number AS invoice_number,u.name AS patient_name,pr.patient_number FROM invoice_payments pay JOIN invoices inv ON inv.id=pay.invoice_id LEFT JOIN users u ON u.id=pay.patient_user_id LEFT JOIN patient_profiles pr ON pr.user_id=pay.patient_user_id ORDER BY pay.created_at DESC LIMIT 1000`).all());
  await audit(ctx, a.user, 'document_exported', 'all', { type: 'payments_csv', count: data.length }, ip);
  return { status: 200, csv: toCsv(data, ['created_at','invoice_number','patient_name','patient_number','amount','currency','method','reference','status']), filename: 'payments.csv' };
}
