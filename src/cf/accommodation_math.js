// Pure accommodation billing math. Kept framework-free so it can be unit
// tested without a Worker runtime and reused by both server and UI previews.

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Parse a date that may come from JS (Date) or D1/SQLite.
 * SQLite's datetime('now') returns "YYYY-MM-DD HH:MM:SS" in UTC, which is not
 * reliably parsed by every runtime, so normalise it to ISO UTC.
 */
export function toDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (value === null || value === undefined || value === '') return null;
  const raw = String(value).trim();
  const sqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw);
  const parsed = new Date(sqliteUtc ? `${raw.replace(' ', 'T')}Z` : raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Billable nights for a stay. Any started day/night is billable (ceil), and an
 * admission always incurs at least one night. Returns 0 only when admission
 * date is missing/invalid. A missing discharge date means the stay is still
 * open, so bill at least 1 night (caller should pass an explicit end date when
 * finalising).
 */
export function calculateNights(admittedAt, dischargedAt = new Date()) {
  const start = toDate(admittedAt);
  if (!start) return 0;
  const end = toDate(dischargedAt);
  if (!end) return 1; // missing/invalid discharge date => minimum billable night
  const elapsed = end.getTime() - start.getTime();
  if (elapsed <= 0) return 1;
  return Math.max(1, Math.ceil(elapsed / DAY_MS));
}

/** Total accommodation charge = nightly rate x billable nights. */
export function calculateAccommodationCharge(nightlyRate, nights) {
  const rate = Number(nightlyRate);
  const count = Math.floor(Number(nights));
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.round(rate * count);
}

/** Human-readable breakdown used by the API and the admit/discharge preview. */
export function buildAccommodationBreakdown({ packageName, packageCode, nightlyRate, nights, currency = 'UGX' }) {
  const count = Math.max(0, Math.floor(Number(nights) || 0));
  const rate = Number(nightlyRate) || 0;
  return {
    packageName: packageName || null,
    packageCode: packageCode || null,
    nightlyRate: rate,
    nights: count,
    total: calculateAccommodationCharge(rate, count),
    currency,
  };
}

/** Split a billing period at a category change. */
export function calculateCategoryChangeSplit(periodStart, changeAt, nightlyRate) {
  const nights = calculateNights(periodStart, changeAt);
  const rate = Number(nightlyRate) || 0;
  return { nights, nightlyRate: rate, total: calculateAccommodationCharge(rate, nights) };
}

