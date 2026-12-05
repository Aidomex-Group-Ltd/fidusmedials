#!/usr/bin/env node
/**
 * Idempotent E2E user seeder for staging-e2e (DISABLE_AUTH=false).
 * Creates clearly-marked e2e_ users per role. Credentials come from env vars.
 *
 * Required env: E2E_PASSWORD, CLOUDFLARE_API_TOKEN (or wrangler auth), DB binding via wrangler.
 * Optional: E2E_EMAIL_DOMAIN (default e2e.fidus.local)
 *
 * Usage:
 *   E2E_PASSWORD='...' node scripts/seed_e2e_users.js --remote --yes
 */
import { webcrypto } from 'node:crypto';
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const crypto = webcrypto;
const REMOTE = process.argv.includes('--remote');
const YES = process.argv.includes('--yes');
const DB = process.env.D1_DB || 'fidus-staging-db';
const PASSWORD = process.env.E2E_PASSWORD;
const DOMAIN = process.env.E2E_EMAIL_DOMAIN || 'e2e.fidus.local';

function assertSafePassword(password) {
  if (!password || password.length < 12 || password.includes('<') || password.includes('>')) {
    throw new Error('E2E_PASSWORD is required (>=12 chars, must not contain "<" or ">").');
  }
}

// Only real roles from STAFF_ROLES/ROLE_PERMISSION_SUMMARY (plus Patient).
const USERS = [
  { role: 'Receptionist', department: 'Reception', name: 'E2E Receptionist' },
  { role: 'Doctor', department: 'Medical Consultation', name: 'E2E Doctor' },
  { role: 'Nurse', department: 'Nursing', name: 'E2E Nurse' },
  { role: 'Midwife', department: 'Maternity', name: 'E2E Midwife' },
  { role: 'Laboratory Staff', department: 'Laboratory', name: 'E2E Laboratory Staff' },
  { role: 'Pharmacist', department: 'Pharmacy', name: 'E2E Pharmacist' },
  { role: 'Radiology Staff', department: 'Radiology and Ultrasound', name: 'E2E Radiology Staff' },
  { role: 'Billing / Finance Staff', department: 'Finance and Accounts', name: 'E2E Billing Finance' },
  { role: 'Admin & Finance', department: 'Finance and Accounts', name: 'E2E Admin Finance' },
  { role: 'System Administrator', department: 'Administration', name: 'E2E System Admin' },
  { role: 'Patient', department: null, name: 'E2E Patient' },
];

// Must match src/cf/auth/lib.ts exactly: PBKDF2-SHA256, 100000 iterations, 32-byte key, hex-encoded.
const PBKDF2_ITERATIONS = 100000;
const PBKDF2_KEY_BYTES = 32;

function hexFromBytes(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-CBC', length: PBKDF2_KEY_BYTES * 8 },
    true,
    ['encrypt'],
  );
  const raw = await crypto.subtle.exportKey('raw', aesKey);
  return { hash: hexFromBytes(new Uint8Array(raw)), salt: hexFromBytes(salt) };
}

export async function verifyPassword(password, storedHash, storedSalt) {
  const salt = new Uint8Array(storedSalt.match(/.{2}/g).map((h) => parseInt(h, 16)));
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-CBC', length: PBKDF2_KEY_BYTES * 8 },
    true,
    ['encrypt'],
  );
  const raw = await crypto.subtle.exportKey('raw', aesKey);
  const derived = hexFromBytes(new Uint8Array(raw));
  if (derived.length !== storedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < derived.length; i++) diff |= derived.charCodeAt(i) ^ storedHash.charCodeAt(i);
  return diff === 0;
}

function emailFor(role) {
  const slug = role.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return `e2e_${slug}@${DOMAIN}`;
}
function idFor(role) { return `e2e_${role.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`; }
function esc(v) { return String(v).replace(/'/g, "''"); }

export async function buildSeedSql(password = PASSWORD) {
  assertSafePassword(password);
  const { hash, salt } = await hashPassword(password);
  const statements = USERS.map((u) => {
    const id = idFor(u.role);
    const email = emailFor(u.role);
    const dept = u.department ? `'${esc(u.department)}'` : 'NULL';
    return `INSERT INTO users (id,name,email,role,department,password_hash,password_salt,status,email_verified_at,failed_login_count,token_version,mfa_enforced,created_at,updated_at)
VALUES ('${id}','${esc(u.name)}','${esc(email)}','${esc(u.role)}',${dept},'${hash}','${salt}','active',datetime('now'),0,0,0,datetime('now'),datetime('now'))
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,email=excluded.email,role=excluded.role,department=excluded.department,
  password_hash=excluded.password_hash,password_salt=excluded.password_salt,
  status='active',email_verified_at=COALESCE(users.email_verified_at,datetime('now')),
  failed_login_count=0,locked_until=NULL,token_version=users.token_version,mfa_enforced=0,updated_at=datetime('now');`;
  });
  return { sql: statements.join('\n'), users: USERS.map((u) => ({ id: idFor(u.role), email: emailFor(u.role), role: u.role, status: 'active' })) };
}

async function main() {
  assertSafePassword(PASSWORD);
  if (!YES) {
    console.error('Refusing to run without --yes (this writes to D1).');
    process.exit(2);
  }
  const { sql, users } = await buildSeedSql(PASSWORD);
  const file = '/tmp/e2e_seed.sql';
  fs.writeFileSync(file, sql, { mode: 0o600 });
  const cmd = `npx wrangler d1 execute ${DB} ${REMOTE ? '--remote' : '--local'} --file ${file} --yes`;
  console.log(cmd);
  try {
    execSync(cmd, { stdio: 'inherit' });
  } finally {
    try { fs.unlinkSync(file); } catch {}
  }
  console.log(JSON.stringify({ seeded: users }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
