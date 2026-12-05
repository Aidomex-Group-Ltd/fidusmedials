import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const nav = fs.readFileSync('src/config/navigation.js','utf8');
const rbac = fs.readFileSync('src/cf/auth/rbac.ts','utf8');
const staff = fs.readFileSync('src/cf/auth/staff.ts','utf8');
const rolesSrc = fs.readFileSync('src/config/roles.js','utf8');

const CANONICAL = [
  'System Administrator','Administrator','Facility Administrator','Medical Director','Doctor','Clinician','Nurse','Midwife','Receptionist','Records Officer','Laboratory Staff','Pharmacist','Pharmacy Staff','Radiology Staff','Billing / Finance Staff','Admin & Finance','Patient'
];

test('canonical roles have tabs in ROLE_TABS and unknown roles resolve to no tabs', () => {
  for (const role of CANONICAL) {
    assert.ok(nav.includes(`'${role}'`) || nav.includes(`${role}:`), `ROLE_TABS missing ${role}`);
  }
  assert.ok(nav.includes('ROLE_TABS[normalizeRole(role)] || []'), 'tabsForRole must deny unknown roles by default');
});

test('aliases are explicit and only identical-tab/permission pairs', () => {
  assert.match(rolesSrc, /Admin:\s*'Administrator'/);
  assert.match(rolesSrc, /'Laboratory Personnel':\s*'Laboratory Staff'/);
  assert.doesNotMatch(rolesSrc, /'Admin & Finance':/);
  assert.doesNotMatch(rolesSrc, /'Pharmacy Staff':\s*'Pharmacist'/);
});

test('server RBAC covers canonical staff roles and denies unknown by empty permissions', () => {
  for (const role of CANONICAL.filter(r=>r!=='Patient')) {
    assert.ok(rbac.includes(`'${role}'`) || rbac.includes(`${role}:`), `rbac missing ${role}`);
    assert.ok(staff.includes(`'${role}'`), `STAFF_ROLES missing ${role}`);
  }
  assert.ok(rbac.includes('ROLE_PERMISSION_SUMMARY[normalizeRole(role)] || []'), 'RBAC must deny unknown roles by default');
});
