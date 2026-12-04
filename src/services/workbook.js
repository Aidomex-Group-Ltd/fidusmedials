// src/services/workbook.js
// Minimal, dependency-light XLSX reader for the Fidus Master Price List.
//
// Only the parts of the Office Open XML workbook format this workbook uses are
// implemented (shared strings, inline strings, numeric cells, worksheet
// relationships). This keeps the admin upload small and avoids shipping a full
// spreadsheet engine to the browser. It is pure and returns plain objects so it
// can be unit-tested with `node --test`.

import { unzipSync, strFromU8 } from 'fflate';
import { CATEGORY_BY_CODE, CATEGORY_BY_NAME, normalizeCode, normalizeName, normalizeUnit, parsePrice } from '../cf/catalogue_core.js';

const decodeXml = (value) =>
  String(value ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&');

const stripTags = (value) =>
  decodeXml(String(value ?? '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

const attr = (tag, name) => {
  const match = String(tag || '').match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i'));
  return match ? decodeXml(match[1]) : '';
};

const columnIndex = (ref) => {
  const letters = String(ref || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return Math.max(index - 1, 0);
};

const readSharedStrings = (xml) => {
  if (!xml) return [];
  const strings = [];
  const blocks = String(xml).match(/<si\b[^>]*>[\s\S]*?<\/si>/g) || [];
  for (const block of blocks) {
    const runs = block.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || [];
    strings.push(runs.map((run) => stripTags(run)).join(''));
  }
  return strings;
};

const readSheets = (workbookXml, relsXml) => {
  const rels = new Map();
  const relMatches = String(relsXml || '').match(/<Relationship\b[^>]*\/?>/g) || [];
  for (const rel of relMatches) {
    rels.set(attr(rel, 'Id'), String(attr(rel, 'Target') || '').replace(/^\/?/, ''));
  }
  const sheets = [];
  const sheetMatches = String(workbookXml || '').match(/<sheet\b[^>]*\/?>/g) || [];
  for (const tag of sheetMatches) {
    const name = attr(tag, 'name');
    const rid = attr(tag, 'r:id');
    let target = rels.get(rid) || '';
    if (target && !target.startsWith('xl/')) target = `xl/${target}`;
    sheets.push({ name, state: attr(tag, 'state') || 'visible', target });
  }
  return sheets;
};

const readWorksheet = (xml, shared) => {
  const rows = [];
  const rowMatches = String(xml || '').match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || [];
  for (const rowXml of rowMatches) {
    const cells = [];
    const cellMatches = rowXml.match(/<c\b[^>]*>[\s\S]*?<\/c>|<c\b[^>]*\/>/g) || [];
    for (const cellXml of cellMatches) {
      const ref = attr(cellXml, 'r');
      const type = attr(cellXml, 't');
      const valueMatch = cellXml.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
      const inlineMatch = cellXml.match(/<is\b[^>]*>([\s\S]*?)<\/is>/);
      let value = '';
      if (type === 's') {
        const index = Number(stripTags(valueMatch?.[1] ?? ''));
        value = shared[index] ?? '';
      } else if (type === 'inlineStr') {
        value = stripTags(inlineMatch?.[1] ?? '');
      } else if (valueMatch) {
        value = stripTags(valueMatch[1]);
      }
      cells[columnIndex(ref)] = value;
    }
    rows.push(cells);
  }
  return rows;
};

/**
 * Parse an .xlsx ArrayBuffer/Uint8Array into `{ sheets: [{ name, state, rows }] }`.
 * Rows are arrays of cell strings; numerically typed cells are returned as the
 * original text so price formatting ("6,000") can be handled by parsePrice.
 */
export function parseWorkbook(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const files = unzipSync(bytes);
  const text = (path) => (files[path] ? strFromU8(files[path]) : '');
  const shared = readSharedStrings(text('xl/sharedStrings.xml'));
  const described = readSheets(text('xl/workbook.xml'), text('xl/_rels/workbook.xml.rels'));
  const sheets = described.map((sheet) => ({
    name: sheet.name,
    state: sheet.state,
    rows: sheet.target ? readWorksheet(text(sheet.target), shared) : [],
  }));
  return { sheets };
}

const CATEGORY_BY_SHEET = {
  pharmaceuticals: 'PHM',
  'medical consumables': 'CON',
  'laboratory tests': 'LAB',
  'clinical & imaging': 'SRV',
  'clinical and imaging': 'SRV',
};

const findColumn = (header, names, fallback) => {
  const normalized = header.map((cell) => normalizeName(cell).toLowerCase());
  for (const name of names) {
    const index = normalized.findIndex((cell) => cell === name || cell.includes(name));
    if (index >= 0) return index;
  }
  return fallback;
};

/**
 * Turn the parsed workbook into catalogue import rows. Per-department sheets
 * are used; the consolidated "Master Price List" sheet is skipped so items are
 * not sent twice. The Executive Summary is skipped as it has no item rows.
 */
export function extractCatalogueRows(parsed) {
  const records = [];
  const issues = [];
  const sheets = (parsed?.sheets || []).filter(
    (sheet) => sheet.state !== 'hidden' && sheet.name !== 'Master Price List' && sheet.name !== 'Executive Summary',
  );

  for (const sheet of sheets) {
    const rows = sheet.rows || [];
    const headerIndex = rows.findIndex((row) => (row || []).some((cell) => normalizeName(cell).toLowerCase().includes('code')));
    if (headerIndex < 0) {
      issues.push({ severity: 'warning', sheet: sheet.name, message: 'No "Code" header row found; sheet skipped.' });
      continue;
    }
    const header = rows[headerIndex] || [];
    const codeCol = findColumn(header, ['code'], 0);
    const nameCol = findColumn(header, ['description', 'item', 'name'], 1);
    const unitCol = findColumn(header, ['unit', 'pack'], 2);
    const priceCol = findColumn(header, ['unit price', 'price'], 3);
    const statusCol = findColumn(header, ['status'], 6);
    const categoryCode =
      CATEGORY_BY_SHEET[sheet.name.toLowerCase()] ||
      CATEGORY_BY_CODE[normalizeCode(rows[headerIndex + 1]?.[codeCol]).split('-')[0]]?.code ||
      null;

    for (let index = headerIndex + 1; index < rows.length; index += 1) {
      const row = rows[index] || [];
      const code = normalizeCode(row[codeCol]);
      const name = normalizeName(row[nameCol]);
      if (!code && !name) continue;
      if (!code) continue;
      if (!/^[A-Z]{2,5}-\d+/i.test(code)) continue;

      const unit = normalizeUnit(row[unitCol]);
      const priceRaw = row[priceCol] ?? '';
      const parsedPrice = parsePrice(priceRaw);
      const statusText = normalizeName(row[statusCol] || '');
      const category =
        (categoryCode && CATEGORY_BY_CODE[categoryCode]) ||
        CATEGORY_BY_NAME[sheet.name] ||
        CATEGORY_BY_CODE[code.split('-')[0]] ||
        null;

      const record = {
        sourceSheet: sheet.name,
        sourceRow: index + 1,
        code,
        name,
        unit,
        price: parsedPrice.kind === 'fixed' ? parsedPrice.value : null,
        priceMin: parsedPrice.min,
        priceMax: parsedPrice.max,
        priceKind: parsedPrice.kind,
        priceRaw,
        status: statusText || (parsedPrice.kind === 'range' ? 'Verify Price' : 'Active'),
        category: category?.name || sheet.name,
        categoryCode: category?.code || categoryCode || null,
        department: category?.department || null,
      };

      records.push(record);

      if (!name) issues.push({ severity: 'error', sheet: sheet.name, row: index + 1, code, message: 'Missing description.' });
      if (!unit) issues.push({ severity: 'warning', sheet: sheet.name, row: index + 1, code, message: 'Missing unit/pack.' });
      if (parsedPrice.kind === 'range') {
        issues.push({ severity: 'warning', sheet: sheet.name, row: index + 1, code, message: 'Range price imported inactive until a fixed price is set.' });
      } else if (parsedPrice.kind === 'missing' || parsedPrice.kind === 'text') {
        issues.push({ severity: 'warning', sheet: sheet.name, row: index + 1, code, message: 'No numeric price; imported inactive.' });
      }
      if (statusText && statusText.toLowerCase().includes('verify')) {
        issues.push({ severity: 'warning', sheet: sheet.name, row: index + 1, code, message: 'Flagged "Verify Price" in the workbook.' });
      }
    }
  }

  const seen = new Set();
  const deduped = [];
  for (const record of records) {
    if (seen.has(record.code)) {
      issues.push({ severity: 'warning', sheet: record.sourceSheet, row: record.sourceRow, code: record.code, message: 'Duplicate code; first occurrence kept.' });
      continue;
    }
    seen.add(record.code);
    deduped.push(record);
  }

  return { rows: deduped, issues, sheets: sheets.map((sheet) => ({ name: sheet.name, rows: sheet.rows.length })) };
}

export default { parseWorkbook, extractCatalogueRows };
