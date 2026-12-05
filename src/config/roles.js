/**
 * Role alias normalization.
 * Only alias when tabs AND server permissions are identical.
 * - Admin -> Administrator: legacy name; same admin workspace; server treats as admin. (see docs/ROLES.md)
 * - Laboratory Personnel -> Laboratory Staff: identical tabs+permissions.
 * NOT aliased (different perms or different tabs): Admin & Finance vs Billing / Finance Staff;
 * Doctor vs Clinician; Doctor vs Medical Director; Receptionist vs Records Officer;
 * Administrator vs Facility Administrator (identical perms but kept distinct for audit clarity).
 */
export const ROLE_ALIASES = {
  Admin: 'Administrator',
  'Laboratory Personnel': 'Laboratory Staff',
};

export function normalizeRole(role) {
  const raw = String(role || '').trim();
  if (!raw) return '';
  return ROLE_ALIASES[raw] || raw;
}

export const CANONICAL_ROLES = [
  'System Administrator',
  'Administrator',
  'Facility Administrator',
  'Medical Director',
  'Doctor',
  'Clinician',
  'Nurse',
  'Midwife',
  'Receptionist',
  'Records Officer',
  'Laboratory Staff',
  'Pharmacist',
  'Pharmacy Staff',
  'Radiology Staff',
  'Billing / Finance Staff',
  'Admin & Finance',
  'Patient',
];
