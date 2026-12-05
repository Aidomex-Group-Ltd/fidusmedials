#!/usr/bin/env node
/**
 * RBAC proofs against staging-e2e. Prints request/response status table.
 * Usage: node --env-file=.env.e2e scripts/rbac_proofs.js
 */
import fs from 'node:fs';
function loadEnvFile(file){ if(!fs.existsSync(file)) return; for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){ const m=line.match(/^([A-Z0-9_]+)=(.*)$/); if(m && !process.env[m[1]]) process.env[m[1]]=m[2]; } }
loadEnvFile('.env.e2e');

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

async function call(token, req) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${req.path}`, { method: req.method, headers, body: req.body ? JSON.stringify(req.body) : undefined });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
  return { status: res.status, body };
}

const matrix = [
  { role: 'Patient', cases: [
    { name:'patient cannot change accommodation', method:'POST', path:'/api/accommodation/change-category', body:{admissionId:'fake',packageId:'fake'}, expect:403 },
    { name:'patient cannot dispense pharmacy', method:'POST', path:'/api/pharmacy/dispense', body:{itemId:'fake',quantity:1}, expect:403 },
    { name:'patient cannot admin overview', method:'GET', path:'/api/admin/overview', expect:403 },
    { name:'patient cannot list users', method:'GET', path:'/api/users', expect:403 },
  ]},
  { role: 'Nurse', cases: [
    { name:'nurse cannot save accommodation package', method:'POST', path:'/api/accommodation/packages', body:{code:'X',name:'X',nightlyRate:1}, expect:403 },
    { name:'nurse cannot receive pharmacy stock', method:'POST', path:'/api/pharmacy/stock/receive', body:{itemId:'fake',batchNumber:'B1',quantity:1,expiryDate:'2030-01-01'}, expect:403 },
    { name:'nurse cannot admin users role', method:'POST', path:'/api/admin/users/role', body:{userId:'fake',role:'System Administrator'}, expect:403 },
  ]},
  { role: 'Billing / Finance Staff', cases: [
    { name:'billing cannot dispense pharmacy', method:'POST', path:'/api/pharmacy/dispense', body:{itemId:'fake',quantity:1}, expect:403 },
    { name:'billing cannot verify lab result', method:'POST', path:'/api/lims/results/verify', body:{labReportId:'fake'}, expect:403 },
    { name:'billing cannot admin invitations', method:'GET', path:'/api/admin/invitations', expect:403 },
  ]},
  { role: 'Receptionist', cases: [
    { name:'receptionist cannot dispense pharmacy', method:'POST', path:'/api/pharmacy/dispense', body:{itemId:'fake',quantity:1}, expect:403 },
    { name:'receptionist cannot admin audit', method:'GET', path:'/api/admin/audit', expect:403 },
  ]},
];

async function main() {
  const results = [];
  // no token
  for (const req of [
    {name:'no token admin overview', method:'GET', path:'/api/admin/overview', expect:401},
    {name:'no token patient overview', method:'GET', path:'/api/patient/overview', expect:401},
  ]) {
    const r = await call(null, req);
    const row = { role:'(none)', ...req, actual:r.status, pass:r.status===req.expect, body:r.body?.message || r.body };
    results.push(row); console.log(JSON.stringify(row));
  }
  // tampered token
  {
    const bad = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmYWtlIiwicm9sZSI6IlN5c3RlbSBBZG1pbmlzdHJhdG9yIn0.invalid';
    const r = await call(bad, {method:'GET', path:'/api/admin/overview'});
    const row = { role:'(tampered)', name:'tampered token admin overview', method:'GET', path:'/api/admin/overview', expect:401, actual:r.status, pass:r.status===401, body:r.body?.message||r.body };
    results.push(row); console.log(JSON.stringify(row));
  }

  for (const group of matrix) {
    const token = await login(group.role);
    for (const c of group.cases) {
      const r = await call(token, c);
      const row = { role:group.role, name:c.name, method:c.method, path:c.path, expect:c.expect, actual:r.status, pass:r.status===c.expect, body:r.body?.message||r.body };
      results.push(row); console.log(JSON.stringify(row));
    }
  }

  // IDOR probes (expect 403/404/400, never 200 with foreign data)
  const patientToken = await login('Patient');
  const idorCases = [
    { role:'Patient', name:'patient cannot read arbitrary invoice by fake id', method:'GET', path:'/api/print/invoice?id=fake-invoice-id', expectAny:[400,401,403,404]},
    { role:'Patient', name:'patient cannot read arbitrary lab report', method:'GET', path:'/api/print/lab-report?id=fake-report-id', expectAny:[400,401,403,404]},
  ];
  for (const c of idorCases) {
    const r = await call(patientToken, c);
    const pass = c.expectAny.includes(r.status);
    const row = { role:c.role, name:c.name, method:c.method, path:c.path, expect:c.expectAny.join('|'), actual:r.status, pass, body:r.body?.message||r.body };
    results.push(row); console.log(JSON.stringify(row));
  }

  const failed = results.filter(r=>!r.pass);
  const md = ['# RBAC Results','','Generated: '+new Date().toISOString(),'Base: '+BASE,'','| Role | Case | Method | Path | Expected | Actual | Pass | Message |','|---|---|---|---|---:|---:|---|---|',
    ...results.map(r=>`| ${r.role} | ${r.name} | ${r.method} | \`${r.path}\` | ${r.expect} | ${r.actual} | ${r.pass?'PASS':'FAIL'} | ${(String(r.body||'')).replace(/\|/g,'/').slice(0,120)} |`),
    '','## Summary',`- Total: ${results.length}`,'- Pass: '+(results.length-failed.length),'- Fail: '+failed.length,
  ];
  fs.mkdirSync('docs',{recursive:true});
  fs.writeFileSync('docs/RBAC_RESULTS.md', md.join('\n')+'\n');
  if (failed.length) { console.error(`FAIL ${failed.length} cases`); process.exit(1); }
  console.log(`PASS ${results.length} cases`);
}
main().catch((e)=>{ console.error(e); process.exit(1); });
