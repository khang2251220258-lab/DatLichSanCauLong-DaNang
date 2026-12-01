# Exact-path staging release candidate

This is a review manifest only. It does not authorize `git add`, commit, push,
deployment, or database mutation. Paths are relative to the repository root.

## Baseline files that must remain in the release

- `Dockerfile`
- `.dockerignore`
- `backend/certs/supabase-ca.crt`
- `backend/prisma/migrations/20260922000000_init/migration.sql`
- `backend/prisma/migrations/20261015000000_booking_v2_foundation/migration.sql`
- `backend/prisma/migrations/20261017000000_recurring_booking_foundation/migration.sql`
- `backend/prisma/migrations/20261027000000_booking_v3_reconciliation/migration.sql`
- `backend/prisma/migrations/20261028000000_booking_v3_vietqr_notification/migration.sql`
- `backend/prisma/migrations/20261029000000_booking_v3_notification_events/migration.sql`
- `backend/prisma/migrations/20261030000000_booking_v3_direct_contact/migration.sql`

## Exact changed and new paths required for review/staging

Packaging and manifests:

- `.gitignore`
- `frontend/.oxlintrc.json`
- `docs/release/PRODUCTION_RELEASE_MANIFEST.md`
- `docs/release/EXACT_PATH_RELEASE_CANDIDATE.md`

Migration 8 atomic group:

- `backend/prisma/schema.prisma`
- `backend/prisma/migrations/20261115000000_demo_facility_preview_metadata/migration.sql`
- `backend/src/modules/bookings/facility-eligibility.js`
- `backend/src/modules/bookings/service.js`
- `backend/src/modules/bookings/series-service.js`
- `backend/src/modules/bookings/transaction.js`
- `backend/src/modules/facilities/public/service.js`
- `backend/src/modules/facilities/recurring/service.js`
- `backend/src/modules/facilities/service.js`
- `backend/scripts/audit-staging-migration8.js`
- `backend/scripts/prepare-demo-facility-production-import.js`
- `backend/test/demo-facility-migration.test.js`
- `backend/test/demo-facility-production-import.test.js`
- `backend/test/staging-migration8-audit.test.js`
- `backend/test/verified-public-catalog.test.js`
- `backend/test/recurring-search.test.js`
- `backend/test/booking-v3-direct-contact-create.test.js`

Staging/production safety tooling:

- `backend/package.json`
- `backend/scripts/audit-production-database.js`
- `backend/scripts/booking-v3-rehearsal-safety.js`
- `backend/scripts/provision-production-catalog-role.js`
- `backend/scripts/staging-3-to-7-safety.js`
- `backend/scripts/verify-staging-3-to-7.js`
- `backend/scripts/backup-restore-evidence.template.json`
- `backend/scripts/run-staging-native-backup.js`
- `backend/scripts/run-staging-native-backup.ps1`
- `backend/scripts/staging-backup-restore-safety.js`
- `backend/scripts/verify-isolated-staging-restore.js`
- `backend/test/production-readiness-gates.test.js`
- `backend/test/staging-3-to-7-tooling.test.js`
- `backend/test/staging-backup-restore-tooling.test.js`

Frontend/backend behavior and regression fixes already present in the worktree:

- `frontend/src/features/admin/AdminBookingRedesign.jsx`
- `frontend/src/features/admin/admin-ui.css`
- `frontend/src/features/bookings/BookingConfirmPage.jsx`
- `frontend/src/features/bookings/BookingDetail.jsx`
- `frontend/src/features/bookings/directCreateRecovery.js`
- `frontend/src/features/facilities/FacilityCard.jsx`
- `frontend/src/features/facilities/FacilityDetail.jsx`
- `frontend/src/features/facilities/detail.css`
- `frontend/src/features/facilities/facilities.css`
- `frontend/src/features/owner/OwnerPages.jsx`
- `frontend/src/services/responseValidators.js`
- `frontend/test/admin-booking.test.jsx`
- `frontend/test/booking-v3-direct-customer.test.js`
- `frontend/test/booking-v3-mutation-contract.test.js`
- `frontend/test/bookings.test.jsx`
- `frontend/test/detail.test.jsx`
- `frontend/test/facilities.test.jsx`
- `frontend/test/owner-payment.test.jsx`
- `frontend/test/recurring.test.jsx`

## Exact local paths excluded from the release

- `50_anh_cau_long/`
- `admin-polish-build-temp-20261112/`
- `artifacts/`
- `bao-cao-do-an/`
- `customer-phase4-build-temp-20261112/`
- `frontend/dist-quarantine-20261113T042708Z-5b3b/`
- `owner-phase3-build-temp-20261112/`
- `owner-phase3-polish-build-temp-20261112/`
- `phase5b3a-validation-0d08d3d5f88746949830cf6db4559ee6/`
- `release-build-temp-20261120-1919/`
- `frontend/.env.development.local`
- guarded runtime manifests, browser authentication state, database dumps, logs,
  credentials, private keys, and filled approval payloads

Before staging, compare the exact staged set against this file, run
`git diff --cached --check`, and perform a redacted secret scan on the staged
content. Do not use `git add .` or `git add -A` at repository root.
