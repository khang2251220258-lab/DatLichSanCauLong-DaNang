# Public-only first release

This package publishes an empty, fail-closed catalog until independently verified facility IDs are supplied. It does not run migrations, seed data, or expose authentication and booking routes.

## Required runtime configuration

Backend (Fly.io):

- `NODE_ENV=production`
- `PORT=3000`
- `PUBLIC_CATALOG_ONLY=1`
- `PUBLIC_VERIFIED_FACILITY_IDS=` (empty for the first release)
- `DATABASE_CA_PATH=/app/certs/supabase-ca.crt`
- `DATABASE_URL` must use the dedicated `production_catalog_reader` direct Supabase connection.
- `FRONTEND_URL=https://<pages-project>.pages.dev`

The backend rejects `postgres`, `production_auditor`, and every role other than `production_catalog_reader` in production public-only mode. Never store `DATABASE_URL` in `fly.toml`, an image, or Git.

Frontend (Cloudflare Pages):

- Root directory: `frontend`
- Build command: `npm run build`
- Build output directory: `dist`
- Node.js: `24.14.1`
- `VITE_API_BASE_URL=https://<fly-app>.fly.dev/api/v1`
- `VITE_PUBLIC_CATALOG_ONLY=1`
- `VITE_PUBLIC_CATALOG_MODE=api-only`

`frontend/public/_redirects` provides the SPA fallback. The API-only frontend does not fall back to the offline demo catalog.

## Separate approvals and execution order

1. Review and separately approve creation of `production_catalog_reader`.
2. From `backend`, run `scripts/run-production-catalog-role-provisioning.ps1` exactly once with the pinned production fingerprint, trusted CA, and approval `CREATE_EXACT_PRODUCTION_CATALOG_READER`. A COMMIT-unknown result must be reconciled; do not retry.
3. Create a Fly app in Sydney without a Fly Postgres attachment:

   ```powershell
   fly apps create <unique-app-name> --org <organization>
   fly secrets set -a <unique-app-name> DATABASE_URL='<dedicated-reader-url>' FRONTEND_URL='https://<pages-project>.pages.dev'
   fly deploy -a <unique-app-name> --config fly.toml --remote-only
   ```

   Do not run `prisma migrate`, `db push`, seed, or a Fly release command. The package contains none.

4. Create a Cloudflare Pages project from the reviewed release commit using the settings above. Configure the three `VITE_*` variables before the production build.
5. Run `scripts/test-public-only-release.ps1` from Windows PowerShell 5.1 with known disallowed production Facility/Court IDs and a current date.

## Go/no-go gates

- Release commit includes only reviewed files and the worktree is clean.
- Supabase identity and migration-3 compatibility were independently audited.
- The dedicated role has only CONNECT, public USAGE, and SELECT on the exact catalog relations.
- Fly HTTPS `/api/v1/health` and `/api/v1/ready` return 200.
- Empty allowlist returns zero facilities; disallowed detail and availability return 404.
- Auth, Booking, Owner, Admin, Payment, and Refund routes return 404.
- CORS allows exactly the deployed pages.dev origin.
- No database migrations or writes occur during build, deploy, startup, or smoke test.

## Rollback

Keep the prior immutable release commit/image and the last known environment inventory. Roll back Cloudflare Pages to the previous deployment and redeploy the prior Fly image or commit. If configuration is suspect, stop serving the backend or restore the last known fail-closed variables. This release makes no schema or business-data change, so code/config rollback is independent of database recovery.
