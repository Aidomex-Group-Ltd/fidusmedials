import { normalizeRole } from './roles';
import {
  LayoutDashboard,
  CalendarCheck,
  Users,
  Stethoscope,
  FileText,
  BedDouble,
  Receipt,
  FolderLock,
  Activity,
  HeartPulse,
  FileCheck,
  Shield,
  Mail,
  User,
  Pill,
  Droplets,
  PiggyBank,
  Microscope,
  Package,
  Scan,
  Baby,
  Heart,
  Clipboard,
  ScanLine,
  CreditCard,
} from 'lucide-react';

const ADMIN_TABS = [
  'dashboard',
  'admin-staff',
  'admin-invitations',
  'admin-accommodation',
  'admin-pricing',
  'admin-audit',
  'appointments',
  'patients',
  'doctors',
  'wards',
  'prescriptions',
  'billing',
  'vault',
];

const RECEPTION_TABS = ADMIN_TABS.filter((tab) => !tab.startsWith('admin-'));
const DOCTOR_TABS = ['overview', 'prescriptions', 'patients', 'scans'];
const LAB_TABS = ['overview', 'samples', 'results', 'reports'];
const PHARMACY_TABS = ['overview', 'inventory', 'prescriptions', 'favorites'];
const RADIOLOGY_TABS = ['overview', 'exams', 'reports', 'inventory'];
const FINANCE_TABS = ['dashboard', 'invoices', 'payments', 'reports'];

export const ROLE_TABS = {
  Admin: ADMIN_TABS,
  Administrator: ADMIN_TABS,
  'System Administrator': ADMIN_TABS,
  'Facility Administrator': ADMIN_TABS,
  Receptionist: RECEPTION_TABS,
  'Records Officer': RECEPTION_TABS,
  Doctor: DOCTOR_TABS,
  'Medical Director': DOCTOR_TABS,
  Patient: ['overview', 'appointments', 'prescriptions', 'reports', 'billing', 'profile'],
  Nurse: ['overview', 'patients', 'vitals', 'records'],
  Midwife: ['overview', 'antenatal', 'deliveries', 'postnatal'],
  Clinician: ['overview', 'patients', 'diagnoses', 'referrals'],
  'Laboratory Staff': LAB_TABS,
  'Laboratory Personnel': LAB_TABS,
  'Pharmacy Staff': PHARMACY_TABS,
  Pharmacist: PHARMACY_TABS,
  'Radiology Staff': RADIOLOGY_TABS,
  'Admin & Finance': FINANCE_TABS,
  'Billing / Finance Staff': FINANCE_TABS,
};

export const TAB_META = {
  dashboard: { label: 'Dashboard', icon: LayoutDashboard, section: 'Operations' },
  'admin-staff': { label: 'Staff Management', icon: Users, section: 'Administration' },
  'admin-invitations': { label: 'Invitations', icon: Mail, section: 'Administration' },
  'admin-accommodation': { label: 'Accommodation & Rooms', icon: BedDouble, section: 'Administration' },
  'admin-pricing': { label: 'Pricing Catalogue', icon: Receipt, section: 'Administration' },
  'admin-audit': { label: 'Audit & Security', icon: Shield, section: 'Administration' },
  appointments: { label: 'Appointments', icon: CalendarCheck, section: 'Operations' },
  patients: { label: 'Patients', icon: Users, section: 'Operations' },
  doctors: { label: 'Doctors', icon: Stethoscope, section: 'Operations' },
  wards: { label: 'Wards & Beds', icon: BedDouble, section: 'Operations' },
  prescriptions: { label: 'Prescriptions', icon: FileCheck, section: 'Operations' },
  billing: { label: 'Billing & Invoices', icon: Receipt, section: 'Operations' },
  vault: { label: 'Medical Records', icon: FolderLock, section: 'Operations' },
  overview: { label: 'Overview', icon: HeartPulse, section: 'Workspace' },
  scans: { label: 'Diagnostics & Scans', icon: FolderLock, section: 'Clinical' },
  reports: { label: 'Reports', icon: FileCheck, section: 'Clinical' },
  profile: { label: 'Medical Profile', icon: User, section: 'Account' },
  vitals: { label: 'Vitals & Observation', icon: Activity, section: 'Nursing' },
  records: { label: 'Nursing Notes', icon: FileText, section: 'Nursing' },
  antenatal: { label: 'Antenatal Care', icon: Heart, section: 'Maternity' },
  deliveries: { label: 'Deliveries & Birth Records', icon: Baby, section: 'Maternity' },
  postnatal: { label: 'Postnatal Follow-up', icon: HeartPulse, section: 'Maternity' },
  diagnoses: { label: 'Diagnoses & Cases', icon: FileCheck, section: 'Clinical' },
  referrals: { label: 'Referrals', icon: FolderLock, section: 'Clinical' },
  samples: { label: 'Samples & Tests', icon: Droplets, section: 'Laboratory' },
  results: { label: 'Test Results', icon: Microscope, section: 'Laboratory' },
  inventory: { label: 'Inventory', icon: Package, section: 'Operations' },
  favorites: { label: 'Favorites & Suppliers', icon: Pill, section: 'Operations' },
  exams: { label: 'Imaging Exams', icon: Scan, section: 'Radiology' },
  invoices: { label: 'Invoices', icon: Receipt, section: 'Finance' },
  payments: { label: 'Payments & Collections', icon: CreditCard, section: 'Finance' },
};

export const ROLE_META = {
  'System Administrator': { title: 'System Administration', icon: Shield, badge: 'System Admin' },
  Admin: { title: 'Admin Suite', icon: Activity, badge: 'Hospital Ops' },
  Administrator: { title: 'Admin Suite', icon: Activity, badge: 'Hospital Ops' },
  'Facility Administrator': { title: 'Facility Administration', icon: Shield, badge: 'Facility Admin' },
  Receptionist: { title: 'Reception Suite', icon: Clipboard, badge: 'Front Desk' },
  'Records Officer': { title: 'Records Office', icon: Clipboard, badge: 'Records' },
  Doctor: { title: 'Doctor Portal', icon: Stethoscope, badge: 'Clinical Desk' },
  'Medical Director': { title: 'Medical Director', icon: Stethoscope, badge: 'Clinical Oversight' },
  Patient: { title: 'Patient Hub', icon: HeartPulse, badge: 'Personal Health' },
  Nurse: { title: 'Nursing Station', icon: Heart, badge: 'Ward Care' },
  Midwife: { title: 'Maternity Suite', icon: Baby, badge: 'Maternity Care' },
  Clinician: { title: 'Clinician Portal', icon: Stethoscope, badge: 'Clinical Care' },
  'Laboratory Staff': { title: 'Laboratory', icon: Microscope, badge: 'Diagnostics' },
  'Laboratory Personnel': { title: 'Laboratory', icon: Microscope, badge: 'Diagnostics' },
  'Pharmacy Staff': { title: 'Pharmacy', icon: Pill, badge: 'Dispensing' },
  Pharmacist: { title: 'Pharmacy', icon: Pill, badge: 'Dispensing' },
  'Radiology Staff': { title: 'Radiology', icon: ScanLine, badge: 'Imaging' },
  'Admin & Finance': { title: 'Finance Suite', icon: PiggyBank, badge: 'Finance Ops' },
  'Billing / Finance Staff': { title: 'Finance Suite', icon: PiggyBank, badge: 'Finance Ops' },
};

export const tabsForRole = (role) => ROLE_TABS[normalizeRole(role)] || [];
export const DEV_ROLE = 'Admin';
export const DEV_TABS = ROLE_TABS.Admin;
export function metaForRole(role) { return ROLE_META[normalizeRole(role)] || null; }

