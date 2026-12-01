# Production release manifest

This manifest defines the source package boundary for staging preparation. It
does not authorize deployment, database access, migration execution, or Git
staging/commit.

## Required release source

- `backend/src/**`, `backend/package.json`, `backend/package-lock.json`
- `backend/prisma/schema.prisma` and all eight ordered migration directories
- Booking V3 compatibility modules and the Facility `PREVIEW_ONLY` eligibility
  guard
- production/staging safety, audit, backup, restore, and migration tooling under
  `backend/scripts/` selected by `backend/package.json`
- backend contract, safety, packaging, and migration tests
- `frontend/src/**`, `frontend/public/**`, generator scripts, package manifests,
  Vite configuration, and frontend tests
- current documentation, deployment configuration, `Dockerfile`,
  `.dockerignore`, `.gitignore`, and CI configuration
- the pinned synthetic demo CSV and its current manifests when required by the
  frontend `predev`, `pretest`, and `prebuild` generators

Migration `20261115000000_demo_facility_preview_metadata` is atomic with its
Prisma schema models, Facility public DTO changes, booking eligibility guard,
import/audit tooling, and regression tests. Synthetic facilities must remain
`SYNTHETIC_GRADUATION_DEMO` plus `PREVIEW_ONLY`; the release must not make them
booking-ready.

## Excluded from the source release

- `node_modules/`, `dist/`, `build/`, coverage, logs, test results, and caches
- `*-build-temp-*`, `frontend/dist-quarantine-*`, and
  `phase5b3a-validation-*`
- local `artifacts/`, graduation evidence/report files, and operator-supplied
  image folders
- `.env`, `.env.*` except committed examples
- session/cookie/token data, browser profiles, approval payloads, runtime
  manifests/checkpoints, database dumps, private keys, and credentials
- local/staging CA material unless explicitly approved as public trust material
  for the selected runtime package

## Required environment variable names

Backend production runtime:

- `NODE_ENV`
- `FRONTEND_URL`
- `DATABASE_URL`
- `DATABASE_CA_PATH`
- `PUBLIC_CATALOG_ONLY`
- `PUBLIC_VERIFIED_FACILITY_IDS` when catalog-only mode is enabled
- `BOOKING_FLOW_VERSION`
- `BOOKING_V3_FLOW_VARIANT`
- `BOOKING_DIRECT_PENDING_LIMIT`
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `RESEND_API_KEY`
- `EMAIL_FROM`
- Google OAuth variables documented by the Auth configuration when Google Login
  is enabled

Frontend build:

- `VITE_API_BASE_URL`
- `VITE_PUBLIC_CATALOG_ONLY`
- `VITE_PUBLIC_CATALOG_MODE`
- `VITE_BOOKING_V3_FLOW_VARIANT`

Development-only retry acknowledgements and guarded-demo variables are forbidden
in production.

## Release gates

1. Exact-path staged manifest review and redacted secret scan.
2. All eight migration files and checksums present; no applied migration edited.
3. Production database read-only audit, native backup, and isolated restore
   verification completed under separate authorization.
4. Migration rehearsal and schema postflight completed on isolated staging.
5. Backend targeted/full regression as required, frontend tests/lint/build, and
   Docker static/package checks pass.
6. HTTPS, exact CORS origin, secure cookies, health/readiness, secrets injection,
   monitoring, and rollback are verified on staging before production approval.

## Current unresolved packaging decision

`backend/certs/supabase-ca.crt` is a tracked public trust certificate required by
the current Dockerfile and the default `DATABASE_CA_PATH`. Its working-tree
deletion must be resolved explicitly: either restore the reviewed public CA to
the package, or update the hosting contract to mount an equivalent verified CA
secret-file and adjust the image contract with tests. TLS verification must not
be disabled.
