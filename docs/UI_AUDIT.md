# UI Audit (staging)

Staging: https://fidus-staging.aidomexgroupltd.workers.dev (DISABLE_AUTH=true, bypass admin).  
Date: 2026-12-04. Method: code + API smoke; no interactive browser session in this pass (manual 375/1280 click-through not executed).

| Portal/route area | Loads (code/API) | Real API (not mock) | Forms persist | Loading/error/empty | Dead buttons / console / 4xx-5xx | Mobile/Desktop | Status |
|---|---|---|---|---|---|---|---|
| Reception (appointments/patients/beds/billing/vault tabs) | Yes (routes wired) | Yes (workflows/beds/patients) | Partial (not click-verified) | Partial | Not browser-verified | Not verified | PARTIAL |
| Doctor/Clinician (overview/prescriptions/patients/scans) | Yes | Yes | Partial | Partial | Not browser-verified | Not verified | PARTIAL |
| Nurse (overview/patients/vitals/records) | Yes | Shared APIs only | Partial | Partial | Not browser-verified | Not verified | PARTIAL |
| Midwife (overview/antenatal/deliveries/postnatal) | Yes | No midwifery backend | N/A | Partial | Placeholder risk | Not verified | PLACEHOLDER |
| Laboratory (overview/samples/results/reports) | Yes | Yes (lab/lims endpoints) | Partial | Partial | Not browser-verified | Not verified | PARTIAL |
| Pharmacy (overview/inventory/prescriptions/favorites) | Yes | Yes (pharmacy/items/stock/dispense) + legacy rx | Partial | Partial | Not browser-verified | Not verified | PARTIAL |
| Radiology (overview/exams/reports/inventory) | Yes | Requests/reports API exists | Partial | Partial | Not browser-verified | Not verified | PARTIAL |
| Finance (dashboard/invoices/payments/reports) | Yes | Yes (invoices/payments/print/export) | Partial | Partial | Not browser-verified | Not verified | PARTIAL |
| Wards/Beds + Accommodation settings | Yes | Yes (beds/accommodation packages/wards) | Partial | Partial | Not browser-verified | Not verified | PARTIAL |
| Catalogue admin | Yes | Yes (catalogue import/items/meta) | Partial | Partial | Not browser-verified | Not verified | PARTIAL |
| System Admin | Yes | Yes (admin/staff/audit/overview) | Partial | Partial | Not browser-verified | Not verified | PARTIAL |
| Patient portal | Yes | Yes (patient endpoints; 403 for non-patient) | Partial | Partial | Not browser-verified | Not verified | PARTIAL |

Hidden (no backend): Theatre, Dental, Orthopaedics, Physiotherapy, Mental Health, Hospice, Outreach — see `docs/ROADMAP.md`. No nav routes found in `Sidebar.jsx`/`App.jsx`.

Blockers found by code/API review: midwifery has no domain backend (placeholder); full click/console/mobile audit not executed. E2E browser flows not executed in this pass.
