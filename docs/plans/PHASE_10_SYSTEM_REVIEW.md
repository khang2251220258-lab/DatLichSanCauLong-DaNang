# Phase 10 system review

## Business Scope V2 feature inventory

| Role | Feature | Status | Evidence and boundary |
|---|---|---|---|
| Guest | Home, public facility list/search, regional and availability filters, alphabetical sort, preview catalog, detail/images/amenities, schedules | IMPLEMENTED_OFFLINE | Facility and search tests. Preview and simulated data remain non-bookable. |
| Guest | Tablet/mobile rendering, keyboard and reduced viewport layout | LIVE_UAT_PENDING | See the Phase 10 browser checklist. |
| Customer | Registration, own login portal, logout, profile, password change/reset | IMPLEMENTED_OFFLINE | Auth service, reset tests and mock frontend. Email delivery and live OAuth are outside this run. |
| Customer | Google login | LIVE_UAT_PENDING | State/cookie and verified-subject handling are implemented. Existing local email collisions are rejected. |
| Customer | One-time and recurring booking, terms preview/consent, stale revision, quote, requests and recovery | DATABASE_VERIFICATION_PENDING | Booking writer fixtures, recurring regression and terms tests. Same-request retries do not create synthetic success. |
| Customer | Booking history, detail, pending and eligible occurrence cancellation | DATABASE_VERIFICATION_PENDING | Terms lifecycle, recurring cancellation and ownership tests. |
| Customer | Notification list, read and read-all | IMPLEMENTED_OFFLINE | Recipient-only writes. Single read now preserves the first authoritative timestamp if read-all wins. |
| Customer | Historical payment/refund/proof access | DATABASE_VERIFICATION_PENDING | Legacy flows remain contract-scoped. TERMS_V2 no-write tests cover retired financial endpoints. |
| Owner | Own login portal and multi-facility assignments | DATABASE_VERIFICATION_PENDING | Mock provisioning and authorized assignment regression. |
| Owner | Facility, court, CourtBlock, prices, hours, contact, images, amenities and terms | DATABASE_VERIFICATION_PENDING | Flow implemented. Protected operations retain ownership; cloud image operations need separate fixtures and approval. |
| Owner | Confirm/reject, pending/confirmed cancellation, individual and whole-series cancellation | DATABASE_VERIFICATION_PENDING | Transaction/lifecycle mocks. Slot lock uniqueness and ordered User -> Facility -> Court -> booking/series locking preserved. |
| Owner | Analytics range, facility/court, capacity, occurrence histories and comparison | DATABASE_VERIFICATION_PENDING | Scope/DTO tests. Capacity is based on current configuration; SQL and query plans await rehearsal. |
| Admin | Account list/create/edit/lock/unlock/revoke and constrained deletion | DATABASE_VERIFICATION_PENDING | Mock transaction and role checks. No ordinary ADMIN creation or role switching. |
| Admin | Facility creation/assignment, approval, rejection/suspension, amenities | DATABASE_VERIFICATION_PENDING | Role-scoped API and UI implemented offline. |
| Admin | TERMS_V2 detail and system analytics | DATABASE_VERIFICATION_PENDING | Read-only management boundary. Historical Direct resolution remains restricted to its existing contract. |
| All | Production provisioning, dataset import and publication | PARTIAL | Dry-run manifest available. No authorized mappings or targets. |
| All | Favorites and reviews | DEFERRED | No feature expansion. |

## Security review

- Auth authorization: portal, session, locked status, role, ownership and capability are enforced in backend guards and protected service checks. Frontend guards control navigation. Schema attestation and new Prisma-client compatibility remain gates.
- Password and OAuth: Argon2id, session revocation on password change/reset, hashed reset token, expiry, generic forgot response; Google state checked against the browser cookie and single-use pending state. Existing email collisions do not link accounts automatically. Rate limits and pending OAuth states are process-local. Confirm proxy trust, persistence and route routing for the actual deployment topology before production.
- Request and data boundaries: Origin/CSRF for authenticated mutations, parameterized Prisma queries, explicit DTOs, scoped image/proof paths, bounded file validation and error serialization. Review deployment-specific secret injection, cookie/TLS/CORS, process topology and disabled dev flags before activation. No secrets copied into this report.
- Findings from this batch: the single notification read previously used an update by ID after the ownership read, and it could overwrite the read timestamp established by a concurrent read-all. The update now rechecks recipient and unread state, then returns the authoritative scoped row. The Owner occupancy label now explicitly identifies the current configuration proxy.

## Remaining gates

- P0: reconcile Migration 9 history/constraints and receive specific isolated-target permissions before applying candidates. Keep the strict production inventory guard intact.
- P0: verified backup and separate restore, baseline/client compatibility, concurrent lock and pending-limit rehearsal, role provenance/cutover with legacy-obligation preservation.
- P1: isolated PostgreSQL analytics SQL/EXPLAIN, live UAT, protected desktop/mobile evidence, deployment cookie/proxy/rate-limit validation.
- P1: facility import remains blocked by approved Owner and rights/mapping, contact and terms. Production publication is out of scope.

### Verified offline evidence

- Full backend: node --test --test-concurrency=2 test/*.test.js. Exit 1, 650 PASS, 13 FAIL, 0 SKIP. All failures are the known strict migration inventory gate. Eight pinned hashes still match and the preserved ninth draft remains unapproved.
- Focused security/booking/analytics regression: 56 PASS. Frontend-origin/Auth/catalog regression: 11 PASS. Both exited 0.
- Full frontend: npm.cmd test -- --maxWorkers=1. Exit 0, 715 PASS across 48 files.
- Browser mock: cd frontend, node scripts/run-phase10-mock.js. Exit 0, 4 PASS, 0 FAIL, 0 SKIP. The isolated Vite server is loopback-only and the API uses in-browser mocks. The initial run found missing public facility metadata in the fixture and outdated Admin expectations; the corrected fixture preserves strict validation and uses explicit cancellation consent.
- npm.cmd run prisma:validate, npm.cmd run lint, temporary Vite production build (195 modules), and git diff --check exited 0. Lint warnings remain. No Prisma Client replacement.
- Production now requires a canonical HTTPS frontend origin; paths, queries, fragments and userinfo in the origin are refused. Test covers valid normalization and invalid production configuration. Deployment-specific behavior remains unverified.

### Readiness

READY_FOR_DATABASE_PREFLIGHT: YES, procedure prepared; exact target and read-only access need separate approval. READY_FOR_DATABASE_REHEARSAL: NO. READY_FOR_TEST_DATA_IMPORT: NO. READY_FOR_PRODUCTION_DATA_IMPORT: NO. READY_FOR_RELEASE: NO. No database or external service activity.
Ledger extension verification: backend full regression 652 PASS, 13 known migration inventory FAIL, 0 SKIP (exit 1); ledger tests 2 PASS (exit 0).
