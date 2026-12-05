export const ROLE_ALIASES: Record<string, string> = {
  Admin: 'Administrator',
  'Laboratory Personnel': 'Laboratory Staff',
};

export function normalizeRole(role?: string | null): string {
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
] as const;
