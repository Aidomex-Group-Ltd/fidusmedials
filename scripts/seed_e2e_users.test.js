import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, buildSeedSql } from './seed_e2e_users.js';

test('seed hashPassword matches verifyPassword (same PBKDF2 shape as auth/lib.ts)', async () => {
  const password = 'CorrectHorseBatteryStaple!123';
  const { hash, salt } = await hashPassword(password);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.match(salt, /^[0-9a-f]{32}$/);
  assert.equal(await verifyPassword(password, hash, salt), true);
  assert.equal(await verifyPassword('wrong-password', hash, salt), false);
});

test('password guard rejects weak/placeholder passwords', async () => {
  const { default: assert } = await import('node:assert/strict');
  // buildSeedSql should still work for a strong password; guard is in main/assertSafePassword
  await assert.doesNotReject(() => buildSeedSql('CorrectHorseBatteryStaple!123'));
  await assert.rejects(() => buildSeedSql('short'));
  await assert.rejects(() => buildSeedSql('contains<angle>brackets123'));
});

test('buildSeedSql uses only real roles and sets mfa_enforced=0', async () => {
  const { sql, users } = await buildSeedSql('CorrectHorseBatteryStaple!123');
  assert.ok(users.find((u) => u.role === 'System Administrator'));
  assert.ok(users.find((u) => u.role === 'Patient'));
  assert.ok(!sql.includes('password_iterations'));
  assert.ok(sql.includes("mfa_enforced,created_at,updated_at"));
  assert.ok(sql.includes("mfa_enforced=0"));
  assert.ok(sql.includes("'active'"));
  // no fake roles
  for (const bad of ['Laboratory Scientist', 'Finance Officer', 'Ward Manager', 'Cashier']) {
    assert.ok(!sql.includes(`'${bad}'`), `unexpected fake role ${bad}`);
  }
});
