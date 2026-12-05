# Roles (canonical + aliases)

## Canonical roles (server RBAC + client workspace)
- System Administrator
- Administrator
- Facility Administrator
- Medical Director
- Doctor
- Clinician
- Nurse
- Midwife
- Receptionist
- Records Officer
- Laboratory Staff
- Pharmacist
- Pharmacy Staff
- Radiology Staff
- Billing / Finance Staff
- Admin & Finance
- Patient

## Aliases (normalized by client+server `normalizeRole`)
| Alias | Canonical | Reason |
|---|---|---|
| Admin | Administrator | Legacy name. Same admin workspace tabs and same server admin management scope (Facility/legacy admin). |
| Laboratory Personnel | Laboratory Staff | Identical tabs and identical server permission matrix. |

## NOT aliased (intentional differences)
| Role A | Role B | Difference |
|---|---|---|
| Administrator / Facility Administrator | System Administrator | Same workspace tabs but different privilege level: only System Administrator may grant privileged/admin roles / some system actions (server-enforced). |
| Admin & Finance | Billing / Finance Staff | Same tabs (finance workspace) but different server permission matrix: Admin & Finance also has `staff:read, facility:read, reports:export`; Billing/Finance Staff does not. |
| Doctor | Clinician | Same tabs; server permissions currently identical (clinical consult/prescribe/order). Kept separate for clinical identity/audit; do not merge without product decision. |
| Doctor | Medical Director | Medical Director has staff verify/activate/suspend/report export permissions and different clinical scope; tabs currently similar but permissions differ. |
| Receptionist | Records Officer | Same operational tabs but different permissions (Receptionist has appointments:write/patients:register/staff:read; Records Officer has reports:read, no register/appointments:write/staff:read). |
| Pharmacist | Pharmacy Staff | Same tabs and same permission matrix today; kept separate for credential/audit identity. |
| Nurse | Midwife | Same permissions today but different workspaces/tabs and clinical domain; must not merge. |

## Policy
- Unknown roles => no tabs / no access (deny by default). Client shows "Role not configured"; server role permission lookup returns empty.
- Role comes only from verified token/session DB lookup (`requireAuth` loads role from DB). Request body/query/headers are not trusted for role.
- Role changes take effect on next authenticated request because role is re-read from DB; token version/sessions can be revoked.
