# Deploy / Migrations

## Staging
- Worker: `fidus-staging` (https://fidus-staging.aidomexgroupltd.workers.dev)
- D1: `fidus-staging-db` (19d312d4-f467-4908-877d-a6fb2dc10ab2), R2: `fidus-documents`
- Auth bypass is staging-only: `DISABLE_AUTH=true` in top-level vars; `env.production` omits it and sets `NODE_ENV=production`. Guard: `src/cf/auth/session.ts` `isAuthBypassEnabled()`.

## Migrations (idempotent, apply in order)
001_auth_email.sql
002_admin_rbac_mfa.sql
003_column_additions.sql
003_production_column_additions.sql
004_patient_clinical_records.sql
005_beds_and_documents.sql
006_accommodation_and_services.sql
007_pricing_catalogue.sql
008_pharmacy_inventory.sql
009_lims.sql
010_accommodation_category_changes.sql (note: ADD COLUMN not idempotent on SQLite/D1; apply once; table/index are IF NOT EXISTS)

Applied on staging (this pass): 001-009 previously applied; 010 applied (columns + `admission_accommodation_changes` table/index created).

## Production apply (before deploy)
1. Backup/export D1 first:
   `npx wrangler d1 export fidusmeduals-prod --remote --output /tmp/fidus-prod-backup.sql`
2. Apply migrations in numeric order (only those not yet applied):
   `npx wrangler d1 execute fidusmeduals-prod --remote --file src/cf/migrations/<file>.sql`
3. Deploy: `npx wrangler deploy --env production`
4. Smoke: run `node scripts/smoke.js https://fidusmedicals.space` and `node scripts/accommodation_proofs.js https://fidusmedicals.space` (proofs require admin auth/token; do NOT enable DISABLE_AUTH in production).

## Verification commands
- `npm test`
- `npm run build`
- `node scripts/smoke.js <baseUrl>`
- `node scripts/accommodation_proofs.js <baseUrl>` (staging/bypass only unless adapted for auth)
