# NAV / Workspace Map (from code)

Source: `src/config/navigation.js` (ROLE_TABS/TAB_META/ROLE_META), `src/components/common/Sidebar.jsx` (renders tabs from ROLE_TABS+TAB_META), `src/App.jsx` (renders portal by role + NOT_ENABLED guard).

## Sidebar behavior
- Sidebar is data-driven: it renders exactly `tabsForRole(role)` with labels/icons from `TAB_META`. No per-role boolean branch. (`Sidebar.jsx`)
- Unknown role => empty workspace message (no admin fallback). (`App.jsx`)
- Unknown/forbidden `/app/<tab>` for a logged-in role => **403 page** with link to role first tab (no silent rewrite). (`App.jsx` `forbiddenTab`)

## Per-role map

| Role(s) | Tabs (ROLE_TABS order) | Sidebar label/icon | Rendered component (App.jsx) | API calls made by component |
|---|---|---|---|---|
| System Administrator / Administrator(Admin) / Facility Administrator | dashboard, admin-staff, admin-invitations, admin-accommodation, admin-pricing, admin-audit, appointments, patients, doctors, wards, prescriptions, billing, vault | Dashboard/LayoutDashboard; Staff Management/Users; Invitations/Mail; Accommodation & Rooms/BedDouble; Pricing Catalogue/Receipt; Audit & Security/Shield; Appointments/CalendarCheck; Patients/Users; Doctors/Stethoscope; Wards & Beds/BedDouble; Prescriptions/FileCheck; Billing & Invoices/Receipt; Medical Records/FolderLock | `AdminPortal activeTab` (all tabs) | AdminPortal: `adminService.*` (/api/admin/*), `workflowService.*` (appointments/lab/radiology/prescriptions/invoices), `bedsService`, `accommodationService`, `documentsService` (per tab) |
| Receptionist / Records Officer | dashboard, appointments, patients, doctors, wards, prescriptions, billing, vault | same labels/icons as above (admin- tabs removed) | `AdminPortal activeTab` | same AdminPortal APIs (server enforces admin-only endpoints) |
| Doctor / Medical Director | overview, prescriptions, patients, scans | Overview/HeartPulse; Prescriptions/FileCheck; Patients/Users; Diagnostics & Scans/FolderLock | `DoctorPortal` -> `ClinicalWorkspace` (subTab) | `dashboardService.getStats`, `workflowService` queue appointments/consultations/prescriptions, create consultation/prescription/lab/radiology, update appointment status |
| Patient | overview, appointments, prescriptions, reports, billing, profile | Overview/HeartPulse; Appointments/CalendarCheck; Prescriptions/FileCheck; Reports/FileCheck; Billing & Invoices/Receipt; Medical Profile/User | `PatientPortal` | `patientService` overview/appointments/prescriptions/reports/invoices/profile/activity/clinicians, book/cancel appointment |
| Nurse | overview, patients, vitals, records | Overview/HeartPulse; Patients/Users; Vitals & Observation/Activity; Nursing Notes/FileText | overview/patients -> `NursePortal` -> `ClinicalWorkspace`; vitals,records -> `ModuleNotEnabled` (NOT_ENABLED) | ClinicalWorkspace APIs above for enabled tabs; none for NOT_ENABLED |
| Midwife | overview, antenatal, deliveries, postnatal | Overview/HeartPulse; Antenatal Care/Heart; Deliveries & Birth Records/Baby; Postnatal Follow-up/HeartPulse | overview -> `MidwifePortal` -> `ClinicalWorkspace`; antenatal,deliveries,postnatal -> `ModuleNotEnabled` | ClinicalWorkspace APIs for overview; none for NOT_ENABLED |
| Clinician | overview, patients, diagnoses, referrals | Overview/HeartPulse; Patients/Users; Diagnoses & Cases/FileCheck; Referrals/FolderLock | overview/patients -> `ClinicianPortal` -> `ClinicalWorkspace`; diagnoses,referrals -> `ModuleNotEnabled` | ClinicalWorkspace APIs for enabled tabs; none for NOT_ENABLED |
| Laboratory Staff / Laboratory Personnel | overview, samples, results, reports | Overview/HeartPulse; Samples & Tests/Droplets; Test Results/Microscope; Reports/FileCheck | `LabPortal` (handles overview/samples/results/reports) | `dashboardService.getStats`, `workflowService.labRequests`, `workflowService.updateLabStatus`, `workflowService.completeLabResult` |
| Pharmacist / Pharmacy Staff | overview, inventory, prescriptions, favorites | Overview/HeartPulse; Inventory/Package; Prescriptions/FileCheck; Favorites & Suppliers/Pill | overview/prescriptions/favorites -> `PharmacyPortal`; inventory -> `ModuleNotEnabled` | `dashboardService.getStats`, `workflowService.prescriptions`, `workflowService.dispensePrescription` (enabled tabs) |
| Radiology Staff | overview, exams, reports, inventory | Overview/HeartPulse; Imaging Exams/Scan; Reports/FileCheck; Inventory/Package | overview/reports -> `RadiologyPortal`; exams,inventory -> `ModuleNotEnabled` | `dashboardService.getStats`, `workflowService.radiologyRequests`, updateImagingStatus, completeRadiologyReport (enabled tabs) |
| Admin & Finance / Billing / Finance Staff | dashboard, invoices, payments, reports | Dashboard/LayoutDashboard; Invoices/Receipt; Payments & Collections/CreditCard; Financial Reports/Receipt | `FinancePortal` | `dashboardService.getStats`, `workflowService.invoices/payments/createInvoice/recordPayment` |

## Flagged tabs (pre-fix audit)

- (a) No sidebar item: none for roles present in `ROLE_TABS`/`Sidebar.jsx` roleConfigs; but sidebar was duplicated/boolean-driven (risk). Fixed by data-driven Sidebar from ROLE_TABS+TAB_META.
- (b) No rendered component / fell through to default: AdminPortal defaulted unknown admin tab to dashboard; non-admin fell to AdminPortal only when role unknown. Fixed by 403 page for forbidden tab and `ModuleNotEnabled` for tabs without working backend.
- (c) Hardcoded data / no-handler buttons (component-level): see `docs/UI_AUDIT.md`. Known: Midwife/Clinician/Nurse portal shells delegated to ClinicalWorkspace (real APIs) but role-specific tabs (antenatal/deliveries/postnatal/diagnoses/referrals/vitals/records) mapped to clinical sections with no role-specific workflow; Radiology "exams" existed but mapped same as overview; Pharmacy "inventory"/Radiology "inventory" had no UI. These are now marked NOT ENABLED on screen.
