import test from 'node:test';
import assert from 'node:assert/strict';
import { isAuthBypassEnabled } from './bypass.js';

test('bypass stays off in production even when DISABLE_AUTH=true', () => {
  assert.equal(isAuthBypassEnabled({ NODE_ENV: 'production', DISABLE_AUTH: 'true' }), false);
  assert.equal(isAuthBypassEnabled({ NODE_ENV: 'production', DISABLE_AUTH: 'false' }), false);
  assert.equal(isAuthBypassEnabled({ NODE_ENV: 'production' }), false);
});

test('bypass requires explicit DISABLE_AUTH=true outside production', () => {
  assert.equal(isAuthBypassEnabled({ NODE_ENV: 'staging', DISABLE_AUTH: 'true' }), true);
  assert.equal(isAuthBypassEnabled({ NODE_ENV: 'development', DISABLE_AUTH: 'true' }), true);
  assert.equal(isAuthBypassEnabled({ NODE_ENV: 'staging', DISABLE_AUTH: 'false' }), false);
  assert.equal(isAuthBypassEnabled({ NODE_ENV: 'staging' }), false);
});
