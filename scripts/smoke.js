#!/usr/bin/env node
/**
 * Staging smoke: GET every list/read endpoint. Fails on unexpected non-2xx.
 * Usage: node scripts/smoke.js [baseUrl]
 */
const BASE = (process.argv[2] || process.env.SMOKE_BASE_URL || 'https://fidus-staging.aidomexgroupltd.workers.dev').replace(/\/$/, '');
const TOKEN = process.env.SMOKE_TOKEN || '';

const endpoints = [
  { name: 'health', path: '/api/health', expect: [200] },
  { name: 'consultations', path: '/api/workflows/consultations', expect: [200] },
  { name: 'appointments', path: '/api/workflows/appointments', expect: [200] },
  { name: 'invoices', path: '/api/workflows/billing/invoices', expect: [200] },
  { name: 'payments', path: '/api/workflows/billing/payments', expect: [200] },
  { name: 'lab requests', path: '/api/workflows/lab/requests', expect: [200] },
  { name: 'specimens', path: '/api/lims/specimens', expect: [200] },
  { name: 'pharmacy items', path: '/api/pharmacy/items', expect: [200] },
  { name: 'pharmacy stock report', path: '/api/pharmacy/reports/stock', expect: [200] },
  { name: 'beds', path: '/api/beds', expect: [200] },
  { name: 'accommodation packages', path: '/api/accommodation/packages', expect: [200] },
  { name: 'accommodation wards', path: '/api/accommodation/wards', expect: [200] },
  { name: 'accommodation admissions', path: '/api/accommodation/admissions', expect: [200] },
  { name: 'radiology requests', path: '/api/workflows/radiology/requests', expect: [200] },
  { name: 'admin overview', path: '/api/admin/overview', expect: [200] },
  { name: 'staff patients', path: '/api/staff/patients', expect: [200] },
  { name: 'dashboard stats', path: '/api/dashboard/stats', expect: [200] },
  { name: 'pharmacy prescriptions', path: '/api/workflows/pharmacy/prescriptions', expect: [200] },
  { name: 'catalogue meta', path: '/api/catalogue/meta', expect: [200] },
  { name: 'patient overview (expected 403 non-patient context)', path: '/api/patient/overview', expect: [403] },
  { name: 'missing module route (expected 404)', path: '/api/theatre/surgeries', expect: [404] },
];

async function run() {
  let failed = 0;
  console.log(`SMOKE base=${BASE}`);
  for (const ep of endpoints) {
    try {
      const res = await fetch(BASE + ep.path, { headers: TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {} });
      const text = await res.text();
      let body;
      try { body = JSON.parse(text); } catch { body = text.slice(0, 160); }
      const ok = ep.expect.includes(res.status);
      const summary = typeof body === 'object' ? JSON.stringify(body).slice(0, 180) : String(body).slice(0, 180);
      console.log(`${ok ? 'PASS' : 'FAIL'} ${res.status} ${ep.name} ${ep.path} :: ${summary}`);
      if (!ok) failed++;
    } catch (e) {
      failed++;
      console.log(`FAIL ERR ${ep.name} ${ep.path} :: ${e.message}`);
    }
  }
  console.log(`--- ${failed === 0 ? 'SMOKE PASS' : 'SMOKE FAIL'} (${endpoints.length - failed}/${endpoints.length}) ---`);
  process.exit(failed === 0 ? 0 : 1);
}
run();
