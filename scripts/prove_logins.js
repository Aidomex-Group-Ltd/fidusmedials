#!/usr/bin/env node
/**
 * Proves seeded E2E accounts can log in on fidus-staging-e2e and that a Patient
 * token is rejected by a privileged endpoint.
 *
 * Usage:
 *   E2E_PASSWORD='...' node scripts/prove_logins.js
 *   E2E_PASSWORD='...' E2E_BASE_URL='https://fidus-staging-e2e.aidomexgroupltd.workers.dev' node scripts/prove_logins.js
 */
import fs from 'node:fs';
function loadEnvFile(file){ if(!fs.existsSync(file)) return; for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){ const m=line.match(/^([A-Z0-9_]+)=(.*)$/); if(m && !process.env[m[1]]) process.env[m[1]]=m[2]; } }
loadEnvFile('.env.e2e');

const BASE = (process.env.E2E_BASE_URL || 'https://fidus-staging-e2e.aidomexgroupltd.workers.dev').replace(/\/$/, '');
const PASSWORD = process.env.E2E_PASSWORD;
const DOMAIN = process.env.E2E_EMAIL_DOMAIN || 'e2e.fidus.local';
if (!PASSWORD) { console.error('E2E_PASSWORD is required'); process.exit(2); }

const ROLES = [
  'Receptionist','Doctor','Nurse','Midwife','Laboratory Staff','Pharmacist',
  'Radiology Staff','Billing / Finance Staff','Admin & Finance','System Administrator','Patient',
];
const emailFor = (role) => `e2e_${role.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}@${DOMAIN}`;

async function login(role) {
  const email = emailFor(role);
  const endpoint = role === 'Patient' ? '/api/auth/login' : '/api/staff/login';
  const res = await fetch(`${BASE}${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  let body;
  try { body = await res.json(); } catch { body = { _nonJson: true }; }
  let me = null;
  const token = body?.data?.token;
  if (token) {
    const meRes = await fetch(`${BASE}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } });
    try { me = await meRes.json(); } catch { me = { status: meRes.status }; }
  }
  return { role, email, endpoint, status: res.status, ok: res.ok, token: token ? '[present]' : null, me: me?.data?.role || me?.data?.user?.role || me?.success, message: body?.message || null };
}

async function main() {
  // runtime-config check
  const rcRes = await fetch(`${BASE}/api/runtime-config`);
  const rc = await rcRes.json().catch(() => ({}));
  console.log(JSON.stringify({ check: 'runtime_config', status: rcRes.status, body: rc }));
  if (rc?.data?.authDisabled !== false) {
    console.error(`FAIL runtime-config.authDisabled expected false on e2e worker, got ${rc?.data?.authDisabled}`);
    process.exit(1);
  }
  console.log('PASS runtime-config.authDisabled=false');

  const results = [];
  let patientToken = null;
  for (const role of ROLES) {
    const r = await login(role);
    results.push(r);
    if (role === 'Patient') {
      // re-login to capture actual token for forbidden check
      const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: emailFor(role), password: PASSWORD }) });
      const b = await res.json().catch(() => ({}));
      patientToken = b?.data?.token || null;
    }
    console.log(JSON.stringify(r));
  }

  // Patient must be denied on privileged endpoint
  const req = { method: 'POST', url: `${BASE}/api/accommodation/change-category`, body: { admissionId: 'fake', packageId: 'fake' } };
  const denyRes = await fetch(req.url, {
    method: req.method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${patientToken}` },
    body: JSON.stringify(req.body),
  });
  const denyBody = await denyRes.json().catch(() => ({}));
  console.log(JSON.stringify({ check: 'patient_denied_change_category', request: req, status: denyRes.status, response: denyBody }));

  const failures = results.filter((r) => !r.ok);
  if (failures.length) { console.error(`FAIL ${failures.length} login(s)`); process.exit(1); }
  if (denyRes.status !== 403) { console.error(`FAIL expected 403, got ${denyRes.status}`); process.exit(1); }
  console.log('PASS all logins + patient denial');
}

main().catch((e) => { console.error(e); process.exit(1); });
