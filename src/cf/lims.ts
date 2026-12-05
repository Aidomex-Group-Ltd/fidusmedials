import * as auth from './auth';
import * as records from './patient_records';
import {
  assertSpecimenTransition,
  buildBarcodePayload,
  makeAccessionNumber,
  makeBarcodeValue,
  summarizeResults,
} from './lims_rules';

type Ctx = ExecutionContext;
const DB = (): any => (auth as any).getEnv?.()?.DB;
const rows = (res: any): any[] => (Array.isArray(res) ? res : res?.results || []);
const uid = (p = 'lsp_') => p + crypto.randomUUID().replace(/-/g, '');
const ok = (data: any, status = 200) => ({ status, json: { success: true, data } });
const err = (message: string, status = 400) => ({ status, json: { success: false, message } });
import { AUTH_BYPASS_USER_ID } from './auth/bypass';
const actorRef = (user: any): string | null => (user?.sub && user.sub !== AUTH_BYPASS_USER_ID ? user.sub : null);
const actorOf = (user: any) => ({ id: user?.sub ?? null, email: user?.email ?? null, role: user?.role ?? null });
const actorName = (user: any) => user?.email || user?.name || 'Lab staff';

const LAB_ROLES = ['Laboratory Staff', 'Laboratory Personnel', 'Medical Director', 'System Administrator', 'Administrator', 'Facility Administrator'];
const LAB_ORDER_ROLES = [...LAB_ROLES, 'Doctor', 'Clinician', 'Nurse', 'Midwife'];

async function requireRole(ctx: Ctx, token: string | null, ip: string | undefined, roles: string[]) {
  const a = await auth.requireAuth(ctx, token, ip);
  if (!a.ok) return a;
  if (a.user!.role === 'Patient') return { ok: false, status: 403, json: { success: false, message: 'Staff access required.' } } as any;
  if (!roles.includes(a.user!.role)) return { ok: false, status: 403, json: { success: false, message: `Requires role: ${roles.join(', ')}` } } as any;
  return a;
}
async function audit(ctx: Ctx, user: any, event: string, targetId: string, details: any, ip?: string) {
  return auth.audit(ctx, event, actorOf(user), targetId, 'lab_specimen', details, ip);
}

function escapeHtml(v: any) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function nextAccession(db: any) {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  // Count today's accessions; add random suffix to avoid collision under race.
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM lab_specimens WHERE accession_number LIKE ?`).bind(`ACC-${day}-%`).first<any>();
  const seq = Number(r?.n || 0) + 1;
  const base = makeAccessionNumber(new Date(), seq);
  const existing = await db.prepare(`SELECT id FROM lab_specimens WHERE accession_number = ?`).bind(base).first<any>();
  if (!existing) return base;
  return `${base}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
}

export async function createSpecimen(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireRole(ctx, token, ip, LAB_ROLES);
  if (!a.ok) return a;
  const db = DB();
  const labReportId = String(body?.labReportId || body?.lab_report_id || body?.reportId || '').trim();
  if (!labReportId) return err('labReportId is required.');
  const report = await db.prepare(`SELECT r.*, u.name AS patient_name, p.patient_number FROM lab_reports r LEFT JOIN users u ON u.id=r.patient_user_id LEFT JOIN patient_profiles p ON p.user_id=r.patient_user_id WHERE r.id=?`).bind(labReportId).first<any>();
  if (!report) return err('Lab report/order not found.', 404);

  const specimenType = String(body?.specimenType || body?.specimen_type || 'Blood').trim().slice(0, 80) || 'Blood';
  const accession = await nextAccession(db);
  const barcode = makeBarcodeValue(accession);
  const id = uid('lsp_');
  await db.batch([
    db.prepare(`INSERT INTO lab_specimens (id,lab_report_id,accession_number,barcode_value,specimen_type,site,status,notes,created_by,created_at,updated_at)
      VALUES (?,?,?,?,?, ?, 'awaiting_collection', ?, ?, datetime('now'), datetime('now'))`)
      .bind(id, labReportId, accession, barcode, specimenType, body?.site || null, body?.notes || null, actorRef(a.user)),
    db.prepare(`INSERT INTO lab_status_log (id,lab_report_id,specimen_id,from_status,to_status,actor_id,actor_name,note,created_at)
      VALUES (?,?,?,?, 'awaiting_collection', ?, ?, ?, datetime('now'))`)
      .bind(uid('lsl_'), labReportId, id, null, actorRef(a.user), actorName(a.user), 'Specimen registered'),
    db.prepare(`UPDATE lab_reports SET status = CASE WHEN status='requested' THEN 'awaiting_collection' ELSE status END, updated_at=datetime('now') WHERE id=?`).bind(labReportId),
  ]);
  await audit(ctx, a.user, 'lab_specimen_created', id, { labReportId, accessionNumber: accession, specimenType }, ip);
  return ok({ id, labReportId, accessionNumber: accession, barcodeValue: barcode, specimenType, status: 'awaiting_collection', patientName: report.patient_name, patientRef: report.patient_number, testName: report.test_name }, 201);
}

export async function listSpecimens(ctx: Ctx, token: string | null, url: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, LAB_ORDER_ROLES);
  if (!a.ok) return a;
  const db = DB();
  const u = new URL(url);
  const status = String(u.searchParams.get('status') || '').trim();
  const q = status
    ? db.prepare(`SELECT s.*, r.test_name, r.patient_ref, u.name AS patient_name FROM lab_specimens s JOIN lab_reports r ON r.id=s.lab_report_id LEFT JOIN users u ON u.id=r.patient_user_id WHERE s.status=? ORDER BY s.created_at DESC LIMIT 300`).bind(status)
    : db.prepare(`SELECT s.*, r.test_name, r.patient_ref, u.name AS patient_name FROM lab_specimens s JOIN lab_reports r ON r.id=s.lab_report_id LEFT JOIN users u ON u.id=r.patient_user_id ORDER BY s.created_at DESC LIMIT 300`);
  const res = await q.all();
  return ok({ items: rows(res) });
}

export async function getSpecimen(ctx: Ctx, token: string | null, id: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, LAB_ORDER_ROLES);
  if (!a.ok) return a;
  const db = DB();
  const s = await db.prepare(`SELECT s.*, r.test_name, r.patient_user_id, r.patient_ref, r.status AS report_status, u.name AS patient_name FROM lab_specimens s JOIN lab_reports r ON r.id=s.lab_report_id LEFT JOIN users u ON u.id=r.patient_user_id WHERE s.id=? OR s.accession_number=?`).bind(id, id).first<any>();
  if (!s) return err('Specimen not found.', 404);
  const log = await db.prepare(`SELECT * FROM lab_status_log WHERE specimen_id=? ORDER BY created_at ASC`).bind(s.id).all();
  return ok({ ...s, barcodePayload: buildBarcodePayload({ accessionNumber: s.accession_number, patientRef: s.patient_ref, patientName: s.patient_name, testName: s.test_name, specimenType: s.specimen_type }), log: rows(log) });
}

export async function transitionSpecimen(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireRole(ctx, token, ip, LAB_ROLES);
  if (!a.ok) return a;
  const db = DB();
  const id = String(body?.id || body?.specimenId || '').trim();
  const to = String(body?.status || '').trim();
  if (!id) return err('Specimen id is required.');
  const specimen = await db.prepare(`SELECT s.*, r.patient_user_id, r.test_name, r.reference AS report_reference FROM lab_specimens s JOIN lab_reports r ON r.id=s.lab_report_id WHERE s.id=?`).bind(id).first<any>();
  if (!specimen) return err('Specimen not found.', 404);
  const check = assertSpecimenTransition(specimen.status, to);
  if ((check as any).error) return err((check as any).error, 409);
  if ((check as any).noop) return ok({ id, status: to, noop: true });

  if (to === 'rejected') {
    const reason = String(body?.reason || body?.rejectionReason || '').trim();
    if (!reason) return err('reason is required when rejecting a specimen.');
  }

  const stamp = to === 'collected'
    ? `, collected_at=COALESCE(collected_at, datetime('now')), collected_by=COALESCE(collected_by, ?)`
    : to === 'received'
      ? `, received_at=COALESCE(received_at, datetime('now')), received_by=COALESCE(received_by, ?)`
      : '';
  const stampBind = (to === 'collected' || to === 'received') ? [actorRef(a.user)] : [];
  const stmts: any[] = [];
  stmts.push(db.prepare(`UPDATE lab_specimens SET status=?, rejection_reason=?, notes=COALESCE(?, notes), updated_at=datetime('now') ${stamp} WHERE id=? AND status=?`)
    .bind(to, to === 'rejected' ? String(body?.reason || body?.rejectionReason || '').slice(0, 500) : specimen.rejection_reason, body?.notes || null, ...stampBind, id, specimen.status));
  stmts.push(db.prepare(`INSERT INTO lab_status_log (id,lab_report_id,specimen_id,from_status,to_status,actor_id,actor_name,note,created_at) VALUES (?,?,?,?,?,?,?, ?,datetime('now'))`)
    .bind(uid('lsl_'), specimen.lab_report_id, id, specimen.status, to, actorRef(a.user), actorName(a.user), body?.reason || body?.notes || null));

  // Keep lab_reports status in sync for the common path.
  const reportStatus = to === 'rejected' ? 'cancelled' : to === 'completed' ? 'processing' : to;
  stmts.push(db.prepare(`UPDATE lab_reports SET status=?, updated_at=datetime('now'),
      collected_at=CASE WHEN ?='collected' THEN COALESCE(collected_at, datetime('now')) ELSE collected_at END,
      received_at=CASE WHEN ?='received' THEN COALESCE(received_at, datetime('now')) ELSE received_at END
      WHERE id=?`)
    .bind(reportStatus, to, to, specimen.lab_report_id));

  const res = await db.batch(stmts);
  const changed = Number(res?.[0]?.meta?.changes ?? res?.[0]?.changes ?? 0);
  if (changed !== 1) return err('Specimen state changed concurrently. Refresh and retry.', 409);

  await audit(ctx, a.user, 'lab_specimen_status_changed', id, { labReportId: specimen.lab_report_id, from: specimen.status, to, reason: body?.reason || null }, ip);

  await records.notifyPatient(ctx, {
    type: 'patient.lab.status',
    patientUserId: specimen.patient_user_id,
    title: to === 'rejected' ? 'Specimen rejected' : 'Laboratory specimen update',
    message: to === 'rejected'
      ? `${specimen.test_name}: specimen rejected (${String(body?.reason || '').slice(0, 120)}).`
      : `${specimen.test_name}: specimen ${to.replace(/_/g, ' ')}.`,
    relatedType: 'lab_report',
    relatedId: specimen.lab_report_id,
    actorName: actorName(a.user),
  }, ip);

  return ok({ id, status: to, previousStatus: specimen.status, labReportId: specimen.lab_report_id });
}

export async function recordResults(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireRole(ctx, token, ip, LAB_ROLES);
  if (!a.ok) return a;
  const db = DB();
  const reportId = String(body?.labReportId || body?.reportId || body?.id || '').trim();
  if (!reportId) return err('labReportId is required.');
  const report = await db.prepare(`SELECT r.*, u.name AS patient_name, p.patient_number FROM lab_reports r LEFT JOIN users u ON u.id=r.patient_user_id LEFT JOIN patient_profiles p ON p.user_id=r.patient_user_id WHERE r.id=?`).bind(reportId).first<any>();
  if (!report) return err('Lab report not found.', 404);
  if (['released', 'cancelled'].includes(String(report.status))) return err(`Lab report is ${report.status} and cannot be modified.`, 409);

  const summary = summarizeResults(Array.isArray(body?.results) ? body.results : []);
  if (!summary.results.length) return err('At least one named result is required.');
  const now = new Date().toISOString();
  const comment = String(body?.comments || body?.comment || report.comments || '').trim().slice(0, 2000) || null;
  const status = summary.hasCritical ? 'awaiting_verification' : 'awaiting_verification';
  // Always require verification before release; critical is flagged loudly.
  await db.prepare(`UPDATE lab_reports SET status=?, results_json=?, comments=?, updated_at=datetime('now') WHERE id=?`)
    .bind(status, JSON.stringify(summary.results), comment, reportId).run();

  await audit(ctx, a.user, summary.hasCritical ? 'lab_critical_result' : 'lab_result_recorded', reportId, {
    resultCount: summary.results.length,
    hasCritical: summary.hasCritical,
    hasAbnormal: summary.hasAbnormal,
    criticalAnalytes: summary.results.filter((r: any) => r.critical).map((r: any) => r.name),
  }, ip);

  if (summary.hasCritical) {
    await records.notifyPatient(ctx, {
      type: 'patient.lab.critical',
      patientUserId: report.patient_user_id,
      title: 'Urgent laboratory result',
      message: `${report.test_name} has a critical value and is awaiting clinical review.`,
      relatedType: 'lab_report',
      relatedId: reportId,
      actorName: actorName(a.user),
      priority: 'urgent',
    }, ip);
  }
  return ok({ id: reportId, status, resultCount: summary.results.length, hasCritical: summary.hasCritical, hasAbnormal: summary.hasAbnormal, results: summary.results, recordedAt: now });
}

export async function verifyResult(ctx: Ctx, token: string | null, body: any, ip?: string) {
  const a = await requireRole(ctx, token, ip, LAB_ROLES);
  if (!a.ok) return a;
  const db = DB();
  const reportId = String(body?.labReportId || body?.reportId || body?.id || '').trim();
  if (!reportId) return err('labReportId is required.');
  const report = await db.prepare(`SELECT * FROM lab_reports WHERE id=?`).bind(reportId).first<any>();
  if (!report) return err('Lab report not found.', 404);
  if (report.status === 'released') return ok({ id: reportId, status: 'released', noop: true });
  if (report.status !== 'awaiting_verification') return err(`Lab report must be awaiting_verification before verify (current: ${report.status}).`, 409);
  const results = JSON.parse(report.results_json || '[]');
  if (!Array.isArray(results) || results.length === 0) return err('Cannot verify/release a report with no recorded results.', 409);
  await db.prepare(`UPDATE lab_reports SET status='released', verified_by=?, verified_at=datetime('now'), released_at=datetime('now'), updated_at=datetime('now') WHERE id=? AND status='awaiting_verification'`)
    .bind(actorRef(a.user), reportId).run();
  const changed = await db.prepare(`SELECT status FROM lab_reports WHERE id=?`).bind(reportId).first<any>();
  if (String(changed?.status) !== 'released') return err('Report state changed concurrently. Refresh and retry.', 409);

  await audit(ctx, a.user, 'lab_result_released', reportId, { previousStatus: report.status }, ip);
  await records.notifyPatient(ctx, {
    type: 'patient.lab.released',
    patientUserId: report.patient_user_id,
    title: 'Laboratory results available',
    message: `${report.test_name} results are available in your portal.`,
    relatedType: 'lab_report',
    relatedId: reportId,
    actorName: actorName(a.user),
  }, ip);
  return ok({ id: reportId, status: 'released' });
}

export async function barcodeLabel(ctx: Ctx, token: string | null, id: string, ip?: string) {
  const a = await requireRole(ctx, token, ip, LAB_ORDER_ROLES);
  if (!a.ok) return a;
  const db = DB();
  const s = await db.prepare(`SELECT s.*, r.test_name, r.reference AS report_reference, r.patient_ref, u.name AS patient_name FROM lab_specimens s JOIN lab_reports r ON r.id=s.lab_report_id LEFT JOIN users u ON u.id=r.patient_user_id WHERE s.id=? OR s.accession_number=?`).bind(id, id).first<any>();
  if (!s) return err('Specimen not found.', 404);
  const payload = buildBarcodePayload({ accessionNumber: s.accession_number, patientRef: s.patient_ref, patientName: s.patient_name, testName: s.test_name, specimenType: s.specimen_type });
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Specimen Label ${escapeHtml(s.accession_number)}</title>
<style>
  body{font-family:Arial,sans-serif;padding:12px;color:#111}
  .label{width:320px;border:1px solid #111;padding:10px}
  .h{font-size:14px;font-weight:700;margin-bottom:4px}
  .row{font-size:11px;margin:2px 0;word-break:break-word}
  .barcode{margin-top:8px;padding:8px;border:1px dashed #444;font-family:monospace;font-size:11px;letter-spacing:1px}
  .code{font-size:16px;font-weight:700;letter-spacing:2px}
  @media print{body{padding:0}.no-print{display:none}}
</style></head><body>
<div class="label">
  <div class="h">FIDUS MEDICAL CENTER</div>
  <div class="code">${escapeHtml(s.accession_number)}</div>
  <div class="row"><b>Patient:</b> ${escapeHtml(s.patient_name || 'Unknown')} (${escapeHtml(s.patient_ref || '-')})</div>
  <div class="row"><b>Test:</b> ${escapeHtml(s.test_name || '')}</div>
  <div class="row"><b>Specimen:</b> ${escapeHtml(s.specimen_type || '')}</div>
  <div class="row"><b>Collected:</b> ${escapeHtml(s.collected_at || 'Pending')}</div>
  <div class="barcode">Code128/QR payload<br>${escapeHtml(payload)}</div>
</div>
<script>window.print&&setTimeout(()=>window.print(),150)</script>
</body></html>`;
  return { status: 200, html };
}
