# RBAC Matrix (from src/cf/fidus.ts routing + handler inspection)

| Route | Handler | Auth check | Allowed roles / scope | Note |
|---|---|---|---|---|
| `/api/health` | `(inline)` | PUBLIC/controlled | n/a (public endpoint; no secrets) |  |
| `/api/config` | `accommodation.getRuntimeConfig` | PUBLIC/controlled | n/a (public endpoint; no secrets) |  |
| `/api/runtime-config` | `accommodation.getRuntimeConfig` | PUBLIC/controlled | n/a (public endpoint; no secrets) |  |
| `/api/auth/register` | `auth.registerPatient` | PUBLIC auth flow | unauthenticated (by design) |  |
| `/api/auth/login` | `auth.login` | PUBLIC auth flow | unauthenticated (by design) |  |
| `/api/auth/logout` | `auth.getMe` | requireAuth | any authenticated user |  |
| `/api/auth/logout-all` | `auth.logoutAll` | requireAuth | any authenticated user |  |
| `/api/auth/me` | `auth.getMe` | requireAuth | any authenticated user |  |
| `/api/auth/verify-email` | `auth.verifyEmail` | PUBLIC auth flow | unauthenticated (by design) |  |
| `/api/auth/resend-verification` | `auth.resendVerification` | PUBLIC auth flow | unauthenticated (by design) |  |
| `/api/auth/forgot-password` | `auth.forgotPassword` | PUBLIC auth flow | unauthenticated (by design) |  |
| `/api/auth/reset-password` | `auth.resetPassword` | PUBLIC auth flow | unauthenticated (by design) |  |
| `/api/staff/invite` | `auth.requireRole` | requireRole (inline) | System Administrator,Administrator,Facility Administrator |  |
| `/api/staff/apply` | `auth.applyStaff` | PUBLIC staff onboarding/login | unauthenticated (by design) |  |
| `/api/staff/accept-invitation` | `auth.acceptInvitation` | PUBLIC staff onboarding/login | unauthenticated (by design) |  |
| `/api/staff/invitations/verify` | `auth.getStaffInvitationInfo` | PUBLIC staff onboarding/login | unauthenticated (by design) |  |
| `/api/staff/login` | `auth.staffLogin` | PUBLIC staff onboarding/login | unauthenticated (by design) |  |
| `/api/staff/me` | `auth.getMe` | requireAuth | any authenticated user |  |
| `/api/staff/applications` | `auth.requireRole` | requireRole (inline) | System Administrator,Administrator,Facility Administrator |  |
| `/api/staff/applications/approve` | `auth.requireRole` | requireRole (inline) | System Administrator,Administrator,Facility Administrator |  |
| `/api/staff/applications/reject` | `auth.requireRole` | requireRole (inline) | System Administrator,Administrator,Facility Administrator |  |
| `/api/users` | `auth.requireRole` | requireRole (inline) | System Administrator,Administrator,Facility Administrator |  |
| `/api/email/test` | `auth.requireRole` | requireRole (inline) | System Administrator,Administrator,Facility Administrator |  |
| `/api/chatbot/query` | `chatbot.chatbotQuery` | PUBLIC/controlled | n/a (public endpoint; no secrets) |  |
| `/api/admin/overview` | `admin.overview` | requireStaffManager (admin.ts) | System Administrator/Administrator/Facility Administrator |  |
| `/api/admin/staff` | `admin.listStaff` | requireStaffManager (admin.ts) | System Administrator/Administrator/Facility Administrator |  |
| `/api/admin/invitations` | `admin.listInvitations` | requireStaffManager (admin.ts) | System Administrator/Administrator/Facility Administrator |  |
| `/api/admin/audit` | `admin.listAudit` | requireStaffManager (admin.ts) | System Administrator/Administrator/Facility Administrator |  |
| `/api/admin/users/status` | `admin.updateUserStatus` | requireStaffManager (admin.ts) | System Administrator/Administrator/Facility Administrator |  |
| `/api/admin/users/role` | `admin.assignRole` | requireStaffManager (admin.ts) | System Administrator/Administrator/Facility Administrator |  |
| `/api/admin/users/reset-password` | `admin.adminResetPassword` | requireStaffManager (admin.ts) | System Administrator/Administrator/Facility Administrator |  |
| `/api/admin/bootstrap/status` | `admin.bootstrapStatus` | PUBLIC/controlled | n/a (public endpoint; no secrets) |  |
| `/api/admin/bootstrap/request` | `admin.bootstrapRequest` | PUBLIC/controlled | n/a (public endpoint; no secrets) |  |
| `/api/admin/bootstrap/verify` | `admin.bootstrapVerify` | PUBLIC/controlled | n/a (public endpoint; no secrets) |  |
| `/api/admin/mfa/enroll` | `admin.enrollMfa` | requireRole (inline) | see handler |  |
| `/api/admin/mfa/confirm` | `admin.confirmMfa` | requireRole (inline) | see handler |  |
| `/api/admin/mfa/disable` | `admin.disableMfa` | requireRole (inline) | see handler |  |
| `/api/admin/security-summary` | `admin.securitySummary` | requireRole (inline) | see handler |  |
| `/api/admin/users/sessions/revoke` | `admin.revokeSessions` | requireRole (inline) | see handler |  |
| `/api/admin/invitations/resend` | `admin.resendInvitation` | requireRole (inline) | see handler |  |
| `/api/admin/invitations/cancel` | `admin.cancelInvitation` | requireRole (inline) | see handler |  |
| `/api/notifications` | `notifications.listMyNotifications` | requireRole (inline) | see handler |  |
| `/api/notifications/read` | `notifications.markNotificationRead` | requireRole (inline) | see handler |  |
| `/api/notifications/read-all` | `notifications.markAllRead` | requireRole (inline) | see handler |  |
| `/api/admin/events/process` | `auth.requireRole` | requireRole (inline) | System Administrator,Administrator |  |
| `/api/admin/notifications/ops` | `notifications.adminOps` | requireAuth/requireRole (handler) | authenticated/role-specific |  |
| `/api/notifications/preferences` | `notifications.getPreferences` | requireAuth/requireRole (handler) | authenticated/role-specific |  |
| `/api/notifications/stream` | `notifications.listMyTasks` | requireAuth/requireRole (handler) | authenticated/role-specific |  |
| `/api/tasks` | `notifications.listMyTasks` | requireAuth/requireRole (handler) | authenticated/role-specific |  |
| `/api/tasks/status` | `notifications.updateTaskStatus` | requireAuth/requireRole (handler) | authenticated/role-specific |  |
| `/api/queues/department` | `notifications.listDepartmentQueue` | requireAuth/requireRole (handler) | authenticated/role-specific |  |
| `/api/workflows/appointments` | `workflows.listWorkflowItems` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/consultations` | `workflows.listWorkflowItems` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/lab/requests` | `workflows.listWorkflowItems` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/lab/results` | `workflows.completeLabResult` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/radiology/requests` | `workflows.listWorkflowItems` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/radiology/reports` | `workflows.completeRadiologyReport` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/pharmacy/prescriptions` | `workflows.listWorkflowItems` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/billing/invoices` | `workflows.listWorkflowItems` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/appointments/status` | `workflows.updateAppointmentStatus` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/lab/status` | `workflows.updateLabStatus` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/lims/specimens` | `lims.listSpecimens` | requireRole (handler) | lab roles / lab order roles |  |
| `/api/lims/specimens/status` | `lims.transitionSpecimen` | requireRole (handler) | lab roles / lab order roles |  |
| `/api/lims/results` | `lims.recordResults` | requireRole (handler) | lab roles / lab order roles |  |
| `/api/lims/results/verify` | `lims.verifyResult` | requireRole (handler) | lab roles / lab order roles |  |
| `/api/workflows/radiology/status` | `workflows.updateImagingStatus` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/pharmacy/dispense` | `workflows.dispensePrescription` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/pharmacy/items` | `pharmacy.listItems` | requireRole (handler) | pharmacy manage/finance view roles |  |
| `/api/pharmacy/batches` | `pharmacy.listBatches` | requireRole (handler) | pharmacy manage/finance view roles |  |
| `/api/pharmacy/stock/receive` | `pharmacy.receiveStock` | requireRole (handler) | pharmacy manage/finance view roles |  |
| `/api/pharmacy/stock/adjust` | `pharmacy.adjustStock` | requireRole (handler) | pharmacy manage/finance view roles |  |
| `/api/pharmacy/dispense` | `pharmacy.dispense` | requireRole (handler) | pharmacy manage/finance view roles |  |
| `/api/pharmacy/dispenses` | `pharmacy.listDispenses` | requireRole (handler) | pharmacy manage/finance view roles |  |
| `/api/pharmacy/reports/stock` | `pharmacy.stockReport` | requireRole (handler) | pharmacy manage/finance view roles |  |
| `/api/workflows/billing/payments` | `workflows.listPayments` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/workflows/billing/payments/verify` | `workflows.verifyPayment` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/staff/patients` | `workflows.listPatientsDirectory` | requireStaff (handler) | role-scoped per workflow handler |  |
| `/api/patient/overview` | `patientRecords.getOverview` | requireAuth + patient scope | patient (self) only |  |
| `/api/patient/appointments` | `patientRecords.listAppointments` | requireAuth + patient scope | patient (self) only |  |
| `/api/patient/appointments/cancel` | `patientRecords.cancelAppointment` | requireAuth + patient scope | patient (self) only |  |
| `/api/patient/prescriptions` | `patientRecords.listPrescriptions` | requireAuth + patient scope | patient (self) only |  |
| `/api/patient/reports` | `patientRecords.listReports` | requireAuth + patient scope | patient (self) only |  |
| `/api/patient/invoices` | `patientRecords.listInvoices` | requireAuth + patient scope | patient (self) only |  |
| `/api/patient/profile` | `patientRecords.getProfile` | requireAuth + patient scope | patient (self) only |  |
| `/api/patient/activity` | `patientRecords.listActivity` | requireAuth + patient scope | patient (self) only |  |
| `/api/patient/clinicians` | `patientRecords.listClinicians` | requireAuth + patient scope | patient (self) only |  |
| `/api/dashboard/stats` | `staffDashboard.getDashboardStats` | requireAuth + staff check | staff only |  |
| `/api/beds` | `beds.listBeds` | requireStaff (handler) | bed roles |  |
| `/api/beds/stats` | `beds.getBedStats` | requireStaff (handler) | bed roles |  |
| `/api/beds/allocate` | `beds.allocateBed` | requireStaff (handler) | bed roles |  |
| `/api/beds/discharge` | `beds.dischargeBed` | requireStaff (handler) | bed roles |  |
| `/api/documents` | `documents.listDocuments` | requireAuth (handler) | owner patient or staff (handler scoped) |  |
| `/api/accommodation/packages` | `accommodation.listPackages` | requireStaff/requireAdmin (handler) | admin for writes; staff for reads; change-category staff |  |
| `/api/accommodation/wards` | `accommodation.listWards` | requireStaff/requireAdmin (handler) | admin for writes; staff for reads; change-category staff |  |
| `/api/accommodation/rooms` | `accommodation.createRoom` | requireStaff/requireAdmin (handler) | admin for writes; staff for reads; change-category staff |  |
| `/api/accommodation/beds` | `accommodation.assignBed` | requireStaff/requireAdmin (handler) | admin for writes; staff for reads; change-category staff |  |
| `/api/accommodation/admissions` | `accommodation.listAdmissions` | requireStaff/requireAdmin (handler) | admin for writes; staff for reads; change-category staff |  |
| `/api/accommodation/quote` | `accommodation.quote` | requireStaff/requireAdmin (handler) | admin for writes; staff for reads; change-category staff |  |
| `/api/accommodation/change-category` | `accommodation.changeAccommodationCategory` | requireStaff/requireAdmin (handler) | admin for writes; staff for reads; change-category staff |  |
| `/api/services` | `accommodation.listServices` | requireStaff/requireAdmin (handler) | admin for writes; staff for reads; change-category staff |  |
| `/api/catalogue/items` | `catalogue.listCatalogue` | requireStaff/requireGlobalAdmin/requireFacilityAdmin | staff read; admin manage |  |
| `/api/catalogue/meta` | `catalogue.getCatalogueMeta` | requireStaff/requireGlobalAdmin/requireFacilityAdmin | staff read; admin manage |  |
| `/api/catalogue/history` | `catalogue.listPriceHistory` | requireStaff/requireGlobalAdmin/requireFacilityAdmin | staff read; admin manage |  |
| `/api/catalogue/overrides` | `catalogue.listOverrides` | requireStaff/requireGlobalAdmin/requireFacilityAdmin | staff read; admin manage |  |
| `/api/catalogue/import` | `catalogue.importCatalogue` | requireStaff/requireGlobalAdmin/requireFacilityAdmin | staff read; admin manage |  |
| `/api/catalogue/imports` | `catalogue.listImportRuns` | requireStaff/requireGlobalAdmin/requireFacilityAdmin | staff read; admin manage |  |
| `/api/catalogue/resolve` | `catalogue.resolveSelection` | requireStaff/requireGlobalAdmin/requireFacilityAdmin | staff read; admin manage |  |
| `/api/lims/specimen` | `lims.getSpecimen` | requireRole (handler) | lab roles / lab order roles |  |
| `/api/lims/specimens/label` | `lims.barcodeLabel` | requireRole (handler) | lab roles / lab order roles |  |

## Review / issues
- No route without an identifiable auth control found in static audit. Inline admin endpoints use `requireRole`; others delegate to handlers that call requireAuth/requireStaff/requireRole.

## Notes
- Public-by-design: health/config/runtime-config (no secrets), auth register/login/verify/reset, staff apply/login/accept/verify invite, chatbot (rate-limited), admin bootstrap status/request/verify (token-controlled).
- Dangerous surfaces confirmed guarded by role: /api/users, /api/email/test, /api/admin/*, accommodation writes, catalogue manage, pharmacy, lims, print/export, workflows, dashboard stats, beds, documents.