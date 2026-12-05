#!/usr/bin/env node
/**
 * Idempotent E2E user seeder for staging-e2e (DISABLE_AUTH=false).
 * Creates clearly-marked e2e_ users per role. Credentials come from env vars.
 *
 * Required env: E2E_PASSWORD, CLOUDFLARE_API_TOKEN (or wrangler auth), DB binding via wrangler.
 * Optional: E2E_EMAIL_DOMAIN (default e2e.fidus.local)
 *
 * Usage:
 *   E2E_PASSWORD='...' node scripts/seed_e2e_users.js --remote
 */
import { webcrypto } from 'node:crypto';
import { execSync } from 'node:child_process';

const crypto = webcrypto;
const REMOTE = process.argv.includes('--remote');
const DB = process.env.D1_DB || 'fidus-staging-db';
const PASSWORD = process.env.E2E_PASSWORD;
const DOMAIN = process.env.E2E_EMAIL_DOMAIN || 'e2e.fidus.local';
if (!PASSWORD || PASSWORD.length < 12) {
  console.error('E2E_PASSWORD (>=12 chars) is required');
  process.exit(2);
}

const USERS = [
  { role: 'Receptionist', department: 'Front Desk', name: 'E2E Receptionist' },
  { role: 'Doctor', department: 'General Medicine', name: 'E2E Doctor' },
  { role: 'Nurse', department: 'Nursing', name: 'E2E Nurse' },
  { role: 'Midwife', department: 'Maternity', name: 'E2E Midwife' },
  { role: 'Laboratory Scientist', department: 'Laboratory', name: 'E2E Lab Scientist' },
  { role: 'Pharmacist', department: 'Pharmacy', name: 'E2E Pharmacist' },
  { role: 'Radiologist', department: 'Radiology', name: 'E2E Radiologist' },
  { role: 'Finance Officer', department: 'Finance', name: 'E2E Finance Officer' },
  { role: 'Cashier', department: 'Finance', name: 'E2E Cashier' },
  { role: 'Ward Manager', department: 'Wards', name: 'E2E Ward Manager' },
  { role: 'System Administrator', department: 'Administration', name: 'E2E System Admin' },
  { role: 'Patient', department: null, name: 'E2E Patient' },
];

const ITERATIONS = 100000;
function b64(bytes) { return Buffer.from(bytes).toString('base64'); }
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, key, 256);
  return { hash: b64(new Uint8Array(bits)), salt: b64(salt), iterations: ITERATIONS };
}
function emailFor(role) {
  const slug = role.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g,'');
  return `e2e_${slug}@${DOMAIN}`;
}
function idFor(role) { return `e2e_${role.toLowerCase().replace(/[^a-z0-9]+/g,'_')}`; }

const { hash, salt, iterations } = await hashPassword(PASSWORD);
const statements = USERS.map(u => {
  const id = idFor(u.role);
  const email = emailFor(u.role);
  const dept = u.department ? `'${u.department.replace(/'/g,"''")}'` : 'NULL';
  const name = u.name.replace(/'/g,"''");
  const role = u.role.replace(/'/g,"''");
  return `INSERT INTO users (id,name,email,role,department,password_hash,password_salt,password_iterations,status,email_verified_at,failed_login_count,token_version,created_at,updated_at)
VALUES ('${id}','${name}','${email}','${role}',${dept},'${hash}','${salt}',${iterations},'active',datetime('now'),0,0,datetime('now'),datetime('now'))
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,email=excluded.email,role=excluded.role,department=excluded.department,
  password_hash=excluded.password_hash,password_salt=excluded.password_salt,password_iterations=excluded.password_iterations,
  status='active',email_verified_at=COALESCE(users.email_verified_at,datetime('now')),failed_login_count=0,locked_until=NULL,updated_at=datetime('now');`;
});

const sql = statements.join('\n');
const file = '/tmp/e2e_seed.sql';
await import('node:fs').then(fs => fs.writeFileSync(file, sql));
const cmd = `npx wrangler d1 execute ${DB} ${REMOTE ? '--remote' : '--local'} --file ${file}`;
console.log(cmd);
execSync(cmd, { stdio: 'inherit' });
console.log(JSON.stringify({ seeded: USERS.map(u => ({ id: idFor(u.role), email: emailFor(u.role), role: u.role, status: 'active' })) }, null, 2));
