// src/cf/lims_rules.js
// Pure LIMS rules: specimen transitions, accession/barcode payloads, result
// flagging and critical alerts. No D1/Workers imports.

export const SPECIMEN_STATUSES = ['awaiting_collection', 'collected', 'received', 'processing', 'completed', 'rejected'];

export const SPECIMEN_TRANSITIONS = {
  awaiting_collection: ['collected', 'rejected'],
  collected: ['received', 'rejected'],
  received: ['processing', 'rejected'],
  processing: ['completed', 'rejected'],
  completed: [],
  rejected: [],
};

export function assertSpecimenTransition(from, to) {
  const src = String(from || '');
  const dst = String(to || '');
  if (!SPECIMEN_STATUSES.includes(dst)) return { error: `Unknown specimen status "${dst}".` };
  if (src === dst) return { ok: true, noop: true };
  const allowed = SPECIMEN_TRANSITIONS[src] || [];
  if (!allowed.includes(dst)) {
    return { error: `Cannot move specimen from "${src}" to "${dst}". Allowed: ${allowed.join(', ') || 'none'}.` };
  }
  return { ok: true };
}

export function makeAccessionNumber(now = new Date(), seq = 1) {
  const d = now instanceof Date ? now : new Date(now);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const n = String(Math.max(1, Number(seq) || 1)).padStart(4, '0');
  return `ACC-${y}${m}${day}-${n}`;
}

export function makeBarcodeValue(accessionNumber) {
  return String(accessionNumber || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

export function buildBarcodePayload({ accessionNumber, patientRef, patientName, testName, specimenType }) {
  // Plain payload usable by Code128/QR generators; keep it deterministic and PHI-minimal.
  return [
    'FIDUS',
    `ACC=${String(accessionNumber || '')}`,
    `PAT=${String(patientRef || '').slice(0, 40)}`,
    `TEST=${String(testName || '').slice(0, 60)}`,
    `SPEC=${String(specimenType || '').slice(0, 30)}`,
    `NAME=${String(patientName || '').slice(0, 40)}`,
  ].join('|');
}

function parseNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

// reference_range supports "3.5-5.0", "3.5 - 5.0", "< 5", "> 2", "<=5", ">=2".
export function parseReferenceRange(range) {
  const raw = String(range || '').trim();
  if (!raw) return null;
  const between = raw.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/);
  if (between) return { type: 'between', low: Number(between[1]), high: Number(between[2]), raw };
  const le = raw.match(/^<=\s*(-?\d+(?:\.\d+)?)$/);
  if (le) return { type: 'le', high: Number(le[1]), raw };
  const ge = raw.match(/^>=\s*(-?\d+(?:\.\d+)?)$/);
  if (ge) return { type: 'ge', low: Number(ge[1]), raw };
  const lt = raw.match(/^<\s*(-?\d+(?:\.\d+)?)$/);
  if (lt) return { type: 'lt', high: Number(lt[1]), raw };
  const gt = raw.match(/^>\s*(-?\d+(?:\.\d+)?)$/);
  if (gt) return { type: 'gt', low: Number(gt[1]), raw };
  return { type: 'text', raw };
}

export function evaluateResultFlag(value, referenceRange) {
  const n = parseNumber(value);
  const rr = parseReferenceRange(referenceRange);
  if (n === null || !rr || rr.type === 'text') return { flag: null, numeric: n };
  let abnormal = false;
  if (rr.type === 'between') abnormal = n < rr.low || n > rr.high;
  else if (rr.type === 'le' || rr.type === 'lt') abnormal = n > rr.high;
  else if (rr.type === 'ge' || rr.type === 'gt') abnormal = n < rr.low;
  return { flag: abnormal ? 'abnormal' : 'normal', numeric: n, range: rr };
}

// Critical if explicitly flagged, or if numeric value is outside critical bounds.
export function evaluateCritical(result = {}) {
  const explicit = String(result.flag || '').toLowerCase();
  if (explicit === 'critical' || explicit === 'panic' || result.critical === true) return true;
  const n = parseNumber(result.value);
  const low = parseNumber(result.critical_low ?? result.criticalLow);
  const high = parseNumber(result.critical_high ?? result.criticalHigh);
  if (n === null) return false;
  if (low !== null && n < low) return true;
  if (high !== null && n > high) return true;
  return false;
}

export function normalizeResult(result = {}) {
  const refRange = result.reference_range ?? result.referenceRange ?? result.range ?? '';
  const evald = evaluateResultFlag(result.value, refRange);
  const explicitFlag = String(result.flag || '').trim().toLowerCase();
  const critical = evaluateCritical({ ...result, flag: explicitFlag });
  let flag = explicitFlag || evald.flag || null;
  if (critical) flag = 'critical';
  else if (flag === 'high' || flag === 'low') flag = 'abnormal';
  return {
    name: String(result.name || result.analyte || '').trim().slice(0, 120),
    value: result.value === null || result.value === undefined ? '' : String(result.value).slice(0, 120),
    unit: String(result.unit || '').trim().slice(0, 40),
    reference_range: String(refRange || '').trim().slice(0, 80),
    flag,
    critical,
    comment: String(result.comment || '').trim().slice(0, 300) || undefined,
  };
}

export function summarizeResults(results = []) {
  const normalized = (Array.isArray(results) ? results : []).map(normalizeResult).filter((r) => r.name);
  return {
    results: normalized,
    hasCritical: normalized.some((r) => r.critical),
    hasAbnormal: normalized.some((r) => r.flag === 'abnormal' || r.flag === 'critical'),
  };
}
