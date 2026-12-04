import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseWorkbook, extractCatalogueRows } from './workbook.js';

const workbookPath = new URL('../../assets/Fidus_Medical_Center_Master_Price_List (1).xlsx', import.meta.url);

test('parseWorkbook reads every visible worksheet', () => {
  const parsed = parseWorkbook(fs.readFileSync(workbookPath));
  const names = parsed.sheets.map((sheet) => sheet.name);
  assert.deepEqual(names, [
    'Executive Summary',
    'Pharmaceuticals',
    'Medical Consumables',
    'Laboratory Tests',
    'Clinical & Imaging',
    'Master Price List',
  ]);
  assert.ok(parsed.sheets.every((sheet) => sheet.rows.length > 0));
});

test('extractCatalogueRows imports each billable sheet once', () => {
  const parsed = parseWorkbook(fs.readFileSync(workbookPath));
  const { rows, issues, sheets } = extractCatalogueRows(parsed);
  assert.equal(rows.length, 358);
  assert.deepEqual(
    rows.reduce((acc, row) => {
      const prefix = row.code.split('-')[0];
      acc[prefix] = (acc[prefix] || 0) + 1;
      return acc;
    }, {}),
    { PHM: 275, CON: 38, LAB: 35, SRV: 10 },
  );
  const codes = new Set(rows.map((row) => row.code));
  assert.equal(codes.size, rows.length, 'codes must be unique');
  assert.deepEqual(sheets.map((sheet) => sheet.name), [
    'Pharmaceuticals',
    'Medical Consumables',
    'Laboratory Tests',
    'Clinical & Imaging',
  ]);
  assert.ok(Array.isArray(issues));
});

test('range and verify rows are preserved but not given a fixed price', () => {
  const parsed = parseWorkbook(fs.readFileSync(workbookPath));
  const { rows } = extractCatalogueRows(parsed);
  const albendazole = rows.find((row) => row.code === 'PHM-008');
  assert.equal(albendazole.price, null);
  assert.equal(albendazole.priceMin, 5000);
  assert.equal(albendazole.priceMax, 7000);
  assert.equal(albendazole.priceKind, 'range');
  assert.equal(albendazole.status, 'Verify Price');

  const gauze = rows.find((row) => row.code === 'CON-017');
  assert.equal(gauze.price, 80000);
  assert.equal(gauze.status, 'Verify Price');

  const bloodSlide = rows.find((row) => row.code === 'LAB-001');
  assert.equal(bloodSlide.price, null);
  assert.equal(bloodSlide.priceMin, 5000);
  assert.equal(bloodSlide.priceMax, 10000);
});

test('extractCatalogueRows keeps the workbook unit and category metadata', () => {
  const parsed = parseWorkbook(fs.readFileSync(workbookPath));
  const { rows } = extractCatalogueRows(parsed);
  const sample = rows.find((row) => row.code === 'PHM-001');
  assert.equal(sample.name, 'Abgenta eye drop');
  assert.equal(sample.unit, 'Bottle / Drop');
  assert.equal(sample.categoryCode, 'PHM');
  assert.equal(sample.department, 'Pharmacy');
  assert.equal(sample.sourceSheet, 'Pharmaceuticals');
});
