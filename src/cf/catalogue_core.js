// src/cf/catalogue_core.js
// Pure helpers for the centralized pricing catalogue. No D1/Workers APIs are
// used here, so the workbook import validation and price resolution can be
// unit-tested with `node --test`.

export const CURRENCY = 'UGX';

export const CATEGORY_DEFINITIONS = [
  { code: 'PHM', name: 'Pharmaceuticals', department: 'Pharmacy', sortOrder: 10 },
  { code: 'CON', name: 'Medical Consumables', department: 'Pharmacy', sortOrder: 20 },
  { code: 'LAB', name: 'Laboratory', department: 'Laboratory', sortOrder: 30 },
  { code: 'SRV', name: 'Clinical & Imaging', department: 'Clinical', sortOrder: 40 },
];

export const CATEGORY_BY_CODE = Object.fromEntries(
  CATEGORY_DEFINITIONS.map((category) => [category.code, category]),
);

export const CATEGORY_BY_NAME = Object.fromEntries(
  CATEGORY_DEFINITIONS.map((category) => [category.name, category]),
);

// Global prices are a super-administrator function. Facility administrators
// may only change prices for their own facility.
export const GLOBAL_PRICE_ROLES = ['System Administrator'];
export const FACILITY_PRICE_ROLES = [
  'System Administrator',
  'Administrator',
  'Facility Administrator',
];

export const PRICE_STATUS = {
  ACTIVE: 'active',
  VERIFY: 'verify',
  INACTIVE: 'inactive',
};

export function canManageGlobalPrices(role) {
  return GLOBAL_PRICE_ROLES.includes(String(role || ''));
}

export function canManageFacilityPrices(role) {
  return FACILITY_PRICE_ROLES.includes(String(role || ''));
}

export function normalizeCode(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-');
}

export function normalizeName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

export function normalizeUnit(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

export function normalizePriceStatus(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return PRICE_STATUS.ACTIVE;
  if (raw === 'inactive' || raw === 'disabled' || raw === 'archived') {
    return PRICE_STATUS.INACTIVE;
  }
  if (raw === 'verify' || raw === 'verify price' || raw === 'needs review') {
    return PRICE_STATUS.VERIFY;
  }
  return PRICE_STATUS.ACTIVE;
}

/**
 * Parse a workbook price cell. Accepted forms:
 *   6000, "6,000", "5,000 - 10,000", null, ""
 * Returns { kind, value, min, max, raw } where kind is fixed|range|missing|text.
 */
export function parsePrice(value) {
  if (value === null || value === undefined || value === '') {
    return { kind: 'missing', value: null, min: null, max: null, raw: value ?? null };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return { kind: 'text', value: null, min: null, max: null, raw: value };
    }
    return { kind: 'fixed', value: Math.round(value), min: Math.round(value), max: Math.round(value), raw: value };
  }
  const raw = String(value).trim();
  const compact = raw.replace(/,/g, '');
  if (/^-?\d+(\.\d+)?$/.test(compact)) {
    const numeric = Math.round(Number(compact));
    return { kind: 'fixed', value: numeric, min: numeric, max: numeric, raw: value };
  }
  const range = compact.match(/^(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)$/);
  if (range) {
    const min = Math.round(Number(range[1]));
    const max = Math.round(Number(range[2]));
    return { kind: 'range', value: null, min, max, raw: value };
  }
  return { kind: 'text', value: null, min: null, max: null, raw: value };
}

function categoryFor(row) {
  const explicit = row.categoryCode || row.category_code;
  if (explicit && CATEGORY_BY_CODE[String(explicit).toUpperCase()]) {
    return CATEGORY_BY_CODE[String(explicit).toUpperCase()];
  }
  const byName = row.categoryName || row.category_name || row.category;
  if (byName && CATEGORY_BY_NAME[byName]) return CATEGORY_BY_NAME[byName];
  const prefix = normalizeCode(row.code).split('-')[0];
  return CATEGORY_BY_CODE[prefix] || null;
}

/**
 * Validate and normalize an import payload. Never throws on a bad row; the
 * caller receives every rejected row in `issues` so nothing is silently lost.
 *
 * Accepts either workbook-shaped rows (unitPrice/priceRaw/priceKind) or the
 * normalized JSON produced by scripts/pricing/parse_workbook.py.
 */
export function prepareImportRows(rows = [], options = {}) {
  const items = [];
  const issues = [];
  const seen = new Set();
  let skipped = 0;

  if (!Array.isArray(rows)) {
    return { items, issues: [{ severity: 'error', code: 'payload', message: 'Import rows must be an array.' }], skipped: 1 };
  }

  rows.forEach((row, index) => {
    const sourceRow = Number(row?.sourceRow ?? row?.source_row ?? 0) || null;
    const code = normalizeCode(row?.code);
    const name = normalizeName(row?.name ?? row?.description);
    const reason = (message, severity = 'error') => {
      issues.push({ severity, index, code: code || `row-${index + 1}`, sourceRow, message });
    };

    if (!code) {
      skipped += 1;
      return reason('Missing item code.');
    }
    if (seen.has(code)) {
      skipped += 1;
      return reason(`Duplicate item code "${code}" in the import payload; the first occurrence was kept.`);
    }
    seen.add(code);
    if (!name) {
      skipped += 1;
      return reason(`Missing description for "${code}".`);
    }

    const category = categoryFor({ ...row, code });
    if (!category) {
      skipped += 1;
      return reason(`Unknown category for "${code}". Use one of ${CATEGORY_DEFINITIONS.map((c) => c.code).join(', ')}.`);
    }

    const unit = normalizeUnit(row?.unit ?? row?.unit_snapshot);
    const parsed = parsePrice(
      row?.unitPrice ?? row?.unit_price ?? row?.priceRaw ?? row?.price ?? row?.price,
    );
    const priceMin = Number.isFinite(Number(row?.priceMin ?? row?.price_min))
      ? Math.round(Number(row?.priceMin ?? row?.price_min))
      : parsed.min;
    const priceMax = Number.isFinite(Number(row?.priceMax ?? row?.price_max))
      ? Math.round(Number(row?.priceMax ?? row?.price_max))
      : parsed.max;

    let unitPrice = parsed.kind === 'fixed' ? parsed.value : null;
    if (unitPrice === null && Number.isFinite(Number(row?.unitPrice ?? row?.unit_price))) {
      unitPrice = Math.round(Number(row?.unitPrice ?? row?.unit_price));
    }
    if (unitPrice !== null && unitPrice < 0) {
      skipped += 1;
      return reason(`Negative price for "${code}".`);
    }
    if (priceMin !== null && priceMin < 0) {
      skipped += 1;
      return reason(`Negative minimum price for "${code}".`);
    }
    if (priceMax !== null && priceMax < 0) {
      skipped += 1;
      return reason(`Negative maximum price for "${code}".`);
    }
    if (priceMin !== null && priceMax !== null && priceMin > priceMax) {
      skipped += 1;
      return reason(`Minimum price is greater than maximum price for "${code}".`);
    }

    const sourceStatus = normalizePriceStatus(row?.status ?? row?.priceStatus ?? row?.price_status);
    let priceStatus = sourceStatus;
    if (unitPrice === null && parsed.kind === 'range') priceStatus = PRICE_STATUS.VERIFY;
    if (unitPrice === null && parsed.kind !== 'range') priceStatus = PRICE_STATUS.VERIFY;
    if (unitPrice === null && parsed.kind === 'text') priceStatus = PRICE_STATUS.VERIFY;

    const active = priceStatus === PRICE_STATUS.ACTIVE && unitPrice !== null
      ? (row?.active === false || row?.active === 0 ? 0 : 1)
      : 0;

    items.push({
      code,
      name,
      description: normalizeName(row?.description ?? '') || null,
      categoryCode: category.code,
      categoryName: category.name,
      department: String(row?.department || category.department || '').trim() || null,
      unit: unit || null,
      unitPrice,
      priceMin,
      priceMax,
      currency: String(row?.currency || CURRENCY).toUpperCase().slice(0, 8),
      priceStatus,
      active,
      effectiveFrom: String(row?.effectiveFrom ?? row?.effective_from ?? '').trim() || null,
      sourceSheet: String(row?.sourceSheet ?? row?.source_sheet ?? '').trim() || null,
      sourceRow,
    });

    if (priceStatus === PRICE_STATUS.VERIFY) {
      issues.push({
        severity: 'warning',
        index,
        code,
        sourceRow,
        message: unitPrice === null
          ? `"${code}" has a range/unknown price and is inactive until an administrator sets one.`
          : `"${code}" is flagged Verify Price and is inactive until an administrator confirms its price.`,
      });
    }
    if (!unit) {
      issues.push({ severity: 'warning', index, code, sourceRow, message: `No dispensing unit recorded for "${code}".` });
    }
  });

  return {
    items,
    issues,
    skipped,
    summary: {
      received: rows.length,
      accepted: items.length,
      skipped,
      active: items.filter((item) => item.active === 1).length,
      verify: items.filter((item) => item.priceStatus === PRICE_STATUS.VERIFY).length,
      inactive: items.filter((item) => item.priceStatus === PRICE_STATUS.INACTIVE).length,
      errors: issues.filter((issue) => issue.severity === 'error').length,
      warnings: issues.filter((issue) => issue.severity === 'warning').length,
    },
  };
}

/**
 * Resolve the price a facility should use. Facility overrides always win over
 * the global price; global edits never mutate the override.
 */
export function resolveEffectivePrice(item, override = null) {
  const base = {
    unitPrice: item?.unit_price ?? item?.unitPrice ?? null,
    priceMin: item?.price_min ?? item?.priceMin ?? null,
    priceMax: item?.price_max ?? item?.priceMax ?? null,
    currency: item?.currency || CURRENCY,
    priceStatus: item?.price_status || item?.priceStatus || PRICE_STATUS.ACTIVE,
    source: 'global',
    overrideId: null,
  };
  if (override && (override.active === undefined || Number(override.active) === 1)) {
    const price = override.unit_price ?? override.unitPrice;
    if (price !== null && price !== undefined) {
      return {
        unitPrice: Number(price),
        priceMin: override.price_min ?? override.priceMin ?? Number(price),
        priceMax: override.price_max ?? override.priceMax ?? Number(price),
        currency: override.currency || base.currency,
        priceStatus: PRICE_STATUS.ACTIVE,
        source: 'facility_override',
        overrideId: override.id || null,
      };
    }
  }
  return base;
}

export function isSelectablePrice(item, resolved) {
  return Boolean(
    item &&
    Number(item.active) === 1 &&
    resolved &&
    resolved.unitPrice !== null &&
    resolved.unitPrice !== undefined &&
    resolved.priceStatus === PRICE_STATUS.ACTIVE,
  );
}

/**
 * Normalize an invoice line. When a catalogue item is supplied the server-side
 * price is authoritative; any browser-supplied unit price is ignored.
 */
export function buildInvoiceLine(line, item, override, facilityId = null) {
  const quantity = Math.max(Number(line?.quantity ?? 1) || 1, 1);
  if (item) {
    const resolved = resolveEffectivePrice(item, override);
    const unitPrice = Number(resolved.unitPrice || 0);
    return {
      description: item.name,
      catalogueId: item.id,
      code: item.code,
      unit: item.unit || null,
      quantity,
      unit_price: unitPrice,
      amount: Math.round(quantity * unitPrice * 100) / 100,
      currency: resolved.currency,
      price_source: resolved.source,
      facility_id: facilityId,
    };
  }
  const unitPrice = Math.max(Number(line?.unit_price ?? line?.unitPrice ?? 0) || 0, 0);
  return {
    description: String(line?.description || line?.service || 'Manual charge').slice(0, 200),
    catalogueId: null,
    code: String(line?.code || 'MANUAL').toUpperCase(),
    unit: line?.unit || null,
    quantity,
    unit_price: unitPrice,
    amount: Math.round(quantity * unitPrice * 100) / 100,
    currency: String(line?.currency || CURRENCY).toUpperCase(),
    price_source: 'manual',
    facility_id: facilityId,
  };
}

export function summarizeImportComparison(rows, existingByCode = new Map()) {
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  for (const row of rows) {
    const existing = existingByCode.get(row.code);
    if (!existing) {
      inserted += 1;
      continue;
    }
    const same =
      normalizeName(existing.name) === row.name &&
      normalizeUnit(existing.unit) === (row.unit || '') &&
      Number(existing.unit_price ?? NaN) === Number(row.unitPrice ?? NaN) &&
      String(existing.price_status || '') === row.priceStatus &&
      Number(existing.active || 0) === row.active &&
      String(existing.effective_from || '') === String(row.effectiveFrom || existing.effective_from || '');
    if (same) unchanged += 1;
    else updated += 1;
  }
  return { inserted, updated, unchanged };
}
