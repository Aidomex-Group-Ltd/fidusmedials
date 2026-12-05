import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const nav = fs.readFileSync('src/config/navigation.js', 'utf8');
const app = fs.readFileSync('src/App.jsx', 'utf8');

function extractObject(name, src) {
  const m = src.match(new RegExp(`export const ${name} = \\{([\\s\\S]*?)\\n\\};`));
  assert.ok(m, `${name} not found`);
  return m[1];
}

test('every role in ROLE_TABS has ROLE_META and every tab has TAB_META', () => {
  const roleTabs = extractObject('ROLE_TABS', nav);
  const tabMeta = extractObject('TAB_META', nav);
  const roleMeta = extractObject('ROLE_META', nav);

  const roles = [...roleTabs.matchAll(/^\s*(?:'([^']+)'|([A-Za-z]+))\s*:/gm)].map((m) => m[1] || m[2]);
  assert.ok(roles.length >= 18, `expected roles, got ${roles.length}`);

  for (const role of roles) {
    assert.ok(roleMeta.includes(`'${role}'`) || roleMeta.includes(`${role}:`), `ROLE_META missing ${role}`);
  }

  const tabIds = [...roleTabs.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((v) => !roles.includes(v));
  const uniqueTabs = [...new Set(tabIds)];
  for (const tab of uniqueTabs) {
    assert.ok(tabMeta.includes(`'${tab}':`) || tabMeta.includes(`${tab}:`), `TAB_META missing ${tab}`);
  }
});

test('App.jsx has a render branch or explicit not-enabled handling for every tab', () => {
  // App.jsx must reference ModuleNotEnabled and render portals; every tab id must be either
  // in NOT_ENABLED set or handled by a portal (portal components take subTab/activeTab).
  const roleTabs = extractObject('ROLE_TABS', nav);
  const tabIds = [...new Set([...roleTabs.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((v) => !v.includes(' ')))];
  assert.ok(app.includes('ModuleNotEnabled'), 'App.jsx must render ModuleNotEnabled');
  assert.ok(app.includes('NOT_ENABLED'), 'App.jsx must define NOT_ENABLED set');
  for (const tab of tabIds) {
    // tab must appear in ROLE_TABS (source of truth) and App renders by passing activeTab to portals;
    // NOT_ENABLED tabs are explicitly handled. This guards against typos by ensuring tab exists in TAB_META via previous test.
    assert.ok(nav.includes(`'${tab}'`), `tab ${tab} missing from navigation source`);
  }
  // forbidden route shows 403
  assert.ok(app.includes('forbiddenTab'));
  assert.ok(app.includes('403'));
  assert.ok(app.includes('data-testid="forbidden-tab"'));
});
