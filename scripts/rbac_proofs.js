#!/usr/bin/env node
/**
 * Proves server-side RBAC denies foreign endpoints for real roles.
 * Usage: E2E_PASSWORD='...' E2E_BASE_URL='https://fidus-staging-e2e...' node scripts/rbac_proofs.js
 */
const BASE = (process.env.E2E_BASE_URL || 'https://fidus-staging-e2e.aidomexgroupltd.workers.dev').replace(/\/$/, '');
const PASSWORD = process.env.E2E_PASSWORD;
const DOMAIN = process.env.E2E_EMAIL_DOMAIN || 'e2e.fidus.local';
if (!PASSWORD) { console.error('E2E_PASSWORD is required'); process.exit(2); }

const emailFor = (role) => `e2e_${role.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}@${DOMAIN}`;

async function login(role) {
  const endpoint = role === 'Patient' ? '/api/auth/login' : '/api/staff/login';
  const res = await fetch(`${BASE}${endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: emailFor(role), password: PASSWORD }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body?.data?.token) throw new Error(`login failed for ${role}: ${res.status} ${body?.message || ''}`);
  return body.data.token;
}

async function check(role, token, req) {
  const res = await fetch(`${BASE}${req.path}`, {
    method: req.method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: req.body ? JSON.stringify(req.body) : undefined,
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 300); }
  const out = { role, request: { method: req.method, path: req.path, body: req.body || null }, status: res.status, response: body };
  console.log(JSON.stringify(out));
  return out;
}

async function main() {
  const cases = [
    { role: 'Patient', reqs: [
      { method: 'POST', path: '/api/accommodation/change-category', body: { admissionId: 'fake', packageId: 'fake' } },
      { method: 'POST', path: '/api/pharmacy/dispense', body: { itemId: 'fake', quantity: 1 } },
    ]},
    { role: 'Nurse', reqs: [
      { method: 'POST', path: '/api/accommodation/packages', body: { code: 'X', name: 'X', nightlyRate: 1 } },
      { method: 'POST', path: '/api/pharmacy/stock/receive', body: { itemId: 'fake', batchNumber: 'B1', quantity: 1, expiryDate: '2030-01-01' } },
    ]},
    { role: 'Billing / Finance Staff', reqs: [
      { method: 'POST', path: '/api/pharmacy/dispense', body: { itemId: 'fake', quantity: 1 } },
      { method: 'POST', path: '/api/lims/results/verify', body: { labReportId: 'fake' } },
    ]},
  ];

  let failures = 0;
  for (const c of cases) {
    const token = await login(c.role);
    for (const req of c.reqs) {
      const out = await check(c.role, token, req);
      if (out.status !== 403) { console.error(`FAIL ${c.role} ${req.method} ${req.path} expected 403 got ${out.status}`); failures++; }
    }
  }
  if (failures) process.exit(1);
  console.log(`PASS RBAC proofs (${cases.reduce((n,c)=>n+c.reqs.length,0)} checks)`);
}
main().catch((e) => { console.error(e); process.exit(1); });
