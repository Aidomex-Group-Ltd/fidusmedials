import test from 'node:test';
import assert from 'node:assert/strict';
import { docShell, esc, money, toCsv, verificationCode } from './print_docs_rules.js';

test('esc and money format safely', () => {
  assert.equal(esc('<a>&"'), '&lt;a&gt;&amp;&quot;');
  assert.match(money(12000, 'UGX'), /UGX\s*12,000/);
});

test('verificationCode is deterministic and non-empty', () => {
  const a = verificationCode('INV', 'inv_123');
  const b = verificationCode('INV', 'inv_123');
  const c = verificationCode('INV', 'inv_999');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^INV-/);
});

test('docShell includes header, doc number, verification and print hook', () => {
  const html = docShell({ title: 'Invoice', subtitle: 'Billing', docNumber: 'INV-1', verification: 'INV-X', bodyHtml: '<p>Body</p>' });
  assert.match(html, /FIDUS MEDICAL CENTER/);
  assert.match(html, /INV-1/);
  assert.match(html, /INV-X/);
  assert.match(html, /window\.print/);
  assert.match(html, /<p>Body<\/p>/);
});

test('toCsv escapes quotes and commas', () => {
  const csv = toCsv([{ a: 'hello', b: 'he"llo,world' }], ['a', 'b']);
  assert.equal(csv.split('\n')[0], '"a","b"');
  assert.match(csv, /"he""llo,world"/);
});
