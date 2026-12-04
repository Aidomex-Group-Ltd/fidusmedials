#!/usr/bin/env node
/**
 * Step 1 accommodation proofs against staging (or SMOKE_BASE_URL).
 * Proves: (a) price snapshot survives package price change + audit row
 *         (b) category change splits billing periods + history + audit + failure paths
 * Requires DISABLE_AUTH=true staging (bypass admin) as currently configured.
 */
const BASE = (process.argv[2] || process.env.SMOKE_BASE_URL || 'https://fidus-staging.aidomexgroupltd.workers.dev').replace(/\/$/, '');
const PATIENT = process.env.PROOF_PATIENT_ID || 'fidus_8cadaa9a0fddc74e0608e4945748f615';

async function j(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function log(label, obj) { console.log(label, typeof obj === 'string' ? obj : JSON.stringify(obj)); }

async function proofA() {
  console.log('== PROOF A: snapshot survives price change ==');
  const pkgs = await j('GET', '/api/accommodation/packages');
  const basic = pkgs.data.data.items.find(x => x.code === 'BASIC');
  log('GET pkg_basic', { status: pkgs.status, id: basic.id, nightlyRate: basic.nightlyRate });
  assert(pkgs.status === 200 && basic.nightlyRate === 30000, 'expected BASIC 30000');

  const admit = await j('POST', '/api/beds/allocate', { bedId: 'bed_gw_01', patientUserId: PATIENT, packageId: 'pkg_basic', notes: 'PROOF A admit' });
  log('admit', { status: admit.status, admissionId: admit.data?.data?.admissionId, packageRate: admit.data?.data?.accommodation?.nightlyRate });
  assert(admit.status === 201, 'admit failed');

  const bump = await j('POST', '/api/accommodation/packages', { id:'pkg_basic', code:'BASIC', name:'Basic Package', description: basic.description, nightlyRate: 35000, currency:'UGX', includedServices: basic.includedServices, maxOccupancy:1, active:true });
  log('price changed to 35000', { status: bump.status, nightlyRate: bump.data?.data?.package?.nightlyRate });
  assert(bump.status === 200 && bump.data.data.package.nightlyRate === 35000, 'price change failed');

  const discharge = await j('POST', '/api/beds/discharge', { bedId: 'bed_gw_01', dischargeNotes: 'PROOF A discharge' });
  log('discharge', { status: discharge.status, charge: discharge.data?.data?.charge });
  assert(discharge.status === 200, 'discharge failed');
  const charge = discharge.data.data.charge;
  assert(charge.nightlyRate === 30000, `expected snapshot 30000 got ${charge.nightlyRate}`);
  assert(charge.total === 30000 * charge.nights, 'total mismatch');

  const invs = await j('GET', '/api/workflows/billing/invoices');
  const inv = invs.data.data.items.find(x => x.id === charge.invoiceId);
  log('invoice', { id: inv?.id, total: inv?.total, items_json: inv?.items_json });
  assert(inv && inv.total === charge.total, 'invoice total mismatch');
  assert(String(inv.items_json).includes('"unit_price":30000'), 'invoice not priced at snapshot 30000');

  const restore = await j('POST', '/api/accommodation/packages', { id:'pkg_basic', code:'BASIC', name:'Basic Package', description: basic.description, nightlyRate: 30000, currency:'UGX', includedServices: basic.includedServices, maxOccupancy:1, active:true });
  log('restored to 30000', { status: restore.status, nightlyRate: restore.data?.data?.package?.nightlyRate });
  assert(restore.status === 200 && restore.data.data.package.nightlyRate === 30000, 'restore failed');
  console.log('PROOF A PASS (audit row verified separately via D1 query)');
}

async function proofB() {
  console.log('== PROOF B: category change split billing ==');
  const admit = await j('POST', '/api/beds/allocate', { bedId: 'bed_gw_02', patientUserId: PATIENT, packageId: 'pkg_basic', notes: 'PROOF B admit' });
  log('admit', { status: admit.status, admissionId: admit.data?.data?.admissionId });
  assert(admit.status === 201, 'admit failed');
  const admissionId = admit.data.data.admissionId;

  const change = await j('POST', '/api/accommodation/change-category', { admissionId, packageId: 'pkg_standard', reason: 'PROOF B upgrade' });
  log('change-category', { status: change.status, data: change.data?.data });
  assert(change.status === 200, 'change failed');
  assert(change.data.data.from.code === 'BASIC', 'from wrong');
  assert(change.data.data.to.code === 'STANDARD', 'to wrong');
  assert(change.data.data.period.amount === 30000 * change.data.data.period.nights, 'period amount mismatch');

  const discharge = await j('POST', '/api/beds/discharge', { bedId: 'bed_gw_02', dischargeNotes: 'PROOF B discharge' });
  log('discharge', { status: discharge.status, charge: discharge.data?.data?.charge });
  assert(discharge.status === 200, 'discharge failed');
  const charge = discharge.data.data.charge;
  assert(charge.packageCode === 'STANDARD', 'final package should be STANDARD');
  assert(charge.nightlyRate === 40000, 'final nightlyRate should be 40000');

  const invs = await j('GET', '/api/workflows/billing/invoices');
  const periodInv = invs.data.data.items.find(x => x.id === change.data.data.period.invoiceId);
  const finalInv = invs.data.data.items.find(x => x.id === charge.invoiceId);
  log('period invoice', { id: periodInv?.id, total: periodInv?.total, items_json: periodInv?.items_json });
  log('final invoice', { id: finalInv?.id, total: finalInv?.total, items_json: finalInv?.items_json });
  assert(periodInv && periodInv.total === change.data.data.period.amount, 'period invoice mismatch');
  assert(finalInv && finalInv.total === charge.total, 'final invoice mismatch');
  assert(String(periodInv.items_json).includes('"unit_price":30000'), 'period not at basic rate');
  assert(String(finalInv.items_json).includes('"unit_price":40000'), 'final not at standard rate');

  // Failure paths
  const admit2 = await j('POST', '/api/beds/allocate', { bedId: 'bed_gw_03', patientUserId: PATIENT, packageId: 'pkg_basic', notes: 'PROOF B failpath active' });
  assert(admit2.status === 201, 'failpath admit failed');
  const activeAdmission = admit2.data.data.admissionId;
  const badPkg = await j('POST', '/api/accommodation/change-category', { admissionId: activeAdmission, packageId: 'pkg_nope' });
  log('invalid package (active admission)', { status: badPkg.status, message: badPkg.data?.message });
  assert(badPkg.status === 404, `expected 404 got ${badPkg.status}`);

  // discharged admission (use the previously discharged one)
  const onDischarged = await j('POST', '/api/accommodation/change-category', { admissionId, packageId: 'pkg_basic' });
  log('discharged admission', { status: onDischarged.status, message: onDischarged.data?.message });
  assert(onDischarged.status === 409, `expected 409 got ${onDischarged.status}`);

  // cleanup failpath admission
  const cleanup = await j('POST', '/api/beds/discharge', { bedId: 'bed_gw_03', dischargeNotes: 'PROOF B failpath cleanup' });
  log('cleanup', { status: cleanup.status });

  console.log('NOTE: 403 non-staff role cannot be demonstrated on DISABLE_AUTH=true staging (all callers are bypass-admin). Code guard: requireStaff() returns 403 for Patient role.');

  console.log('PROOF B PASS (history/audit rows verified separately via D1 query; 403 non-staff not demonstrable on DISABLE_AUTH staging)');
}

(async () => {
  try {
    await proofA();
    await proofB();
    console.log('ALL ACCOMMODATION PROOFS PASS');
  } catch (e) {
    console.error('PROOF FAIL', e.message);
    process.exit(1);
  }
})();
