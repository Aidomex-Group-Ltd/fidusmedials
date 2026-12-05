# UI Audit

## Evidence policy
- WORKING = browser evidence captured (screenshot + no blocking console/page/4xx/5xx for the flow).
- PARTIAL = real UI/API wired but incomplete workflow; or code-reviewed only (must not be called WORKING).
- NOT ENABLED = honest placeholder page shown; no fake data/actions.

Current status in this commit is **code-reviewed/static only** (no browser run in this environment). Do not mark WORKING until Playwright artifacts exist under `test-results/ui-audit/<role>/`.

## Screen classification

| Role | Tab | Component | Classification | Notes / evidence path |
|---|---|---|---|---|
| System Administrator / Administrator / Facility Administrator | dashboard | AdminPortal | PARTIAL | Renders real admin dashboard; needs browser evidence. |
| same | admin-staff | AdminPortal | PARTIAL | Real adminService calls; browser evidence needed. |
| same | admin-invitations | AdminPortal | PARTIAL | Real adminService calls. |
| same | admin-accommodation | AdminPortal | PARTIAL | Real accommodation/beds flows. |
| same | admin-pricing | AdminPortal | PARTIAL | Real catalogue flows. |
| same | admin-audit | AdminPortal | PARTIAL | Real admin audit flows. |
| same | appointments/patients/doctors/wards/prescriptions/billing/vault | AdminPortal | PARTIAL | Wired to workflow/beds/documents services; browser evidence needed. |
| Receptionist / Records Officer | dashboard,appointments,patients,doctors,wards,prescriptions,billing,vault | AdminPortal | PARTIAL | Same component; admin-only tabs hidden by ROLE_TABS. |
| Doctor / Medical Director | overview | ClinicalWorkspace | PARTIAL | Real dashboard/queue APIs. |
| same | prescriptions | ClinicalWorkspace | PARTIAL | Real prescription queue/create APIs. |
| same | patients | ClinicalWorkspace | PARTIAL | Uses queue-derived patient view; needs browser evidence. |
| same | scans | ClinicalWorkspace | PARTIAL | Maps to clinical workspace; imaging/lab request modals exist. |
| Patient | overview/appointments/prescriptions/reports/billing/profile | PatientPortal | PARTIAL | Real patientService APIs. |
| Nurse | overview | ClinicalWorkspace | PARTIAL | Real queue/stats APIs. |
| Nurse | patients | ClinicalWorkspace | PARTIAL | Real queue view. |
| Nurse | vitals | ModuleNotEnabled | NOT ENABLED | Honest placeholder; no fake vitals/charting. `test-results/ui-audit/nurse/` (after run) |
| Nurse | records | ModuleNotEnabled | NOT ENABLED | Honest placeholder; no fake notes. |
| Midwife | overview | ClinicalWorkspace | PARTIAL | Real queue/stats APIs. |
| Midwife | antenatal | ModuleNotEnabled | NOT ENABLED | Honest placeholder. |
| Midwife | deliveries | ModuleNotEnabled | NOT ENABLED | Honest placeholder. |
| Midwife | postnatal | ModuleNotEnabled | NOT ENABLED | Honest placeholder. |
| Clinician | overview/patients | ClinicalWorkspace | PARTIAL | Real queue/stats APIs. |
| Clinician | diagnoses | ModuleNotEnabled | NOT ENABLED | Honest placeholder. |
| Clinician | referrals | ModuleNotEnabled | NOT ENABLED | Honest placeholder. |
| Laboratory Staff / Personnel | overview/samples/results/reports | LabPortal | PARTIAL | Real lab queue/status/result APIs. |
| Pharmacist / Pharmacy Staff | overview | PharmacyPortal | PARTIAL | Real dashboard/queue APIs. |
| same | inventory | ModuleNotEnabled | NOT ENABLED | No wired inventory UI; placeholder shown. |
| same | prescriptions | PharmacyPortal | PARTIAL | Real dispense queue. |
| same | favorites | PharmacyPortal | PARTIAL | Shows dispensed/closed queue (real data). |
| Radiology Staff | overview | RadiologyPortal | PARTIAL | Real queue/stats. |
| same | exams | RadiologyPortal | PARTIAL | Real radiology queue rendered (same data surface as overview). |
| same | reports | RadiologyPortal | PARTIAL | Real report release flow. |
| same | inventory | ModuleNotEnabled | NOT ENABLED | No wired equipment inventory; placeholder shown. |
| Admin & Finance / Billing / Finance Staff | dashboard/invoices/payments/reports | FinancePortal | PARTIAL | Real dashboard/invoice/payment APIs. |

## Forbidden-route behavior
- Unknown/forbidden `/app/<tab>` => 403 page with role-first-tab link (`data-testid="forbidden-tab"`). Requires browser evidence.

## Artifacts (to be produced by Playwright)
- `test-results/ui-audit/<role>/` screenshots + console/page/network logs per role/tab.
