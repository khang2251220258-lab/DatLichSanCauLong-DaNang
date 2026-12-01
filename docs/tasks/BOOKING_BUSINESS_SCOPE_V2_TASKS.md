# Booking Business Scope V2 tasks

## Current acceptance checkpoint

- [x] Phase 17 Singapore cutover verified; 14 migration records preserved.
- [x] Phase 18.2 live booking workflows 16/16; 50 facilities and 173 courts active; API-only cutover and synthetic provenance verified.
- [x] Phase 18.5.3 live Owner list and TERMS_V2 payment redirect at desktop/mobile. Phase 18.5.4 accepted the restricted graduation demo.
- [ ] Approve exact release artifacts and verify public HTTPS, origin/cookies, OAuth, proxy/rate limiting and runtime secrets on the selected infrastructure.

The task tables and dated notes below retain their original phase evidence. Pending items for already completed rehearsals or gates describe the earlier checkpoint. See [the current contract](../plans/BOOKING_BUSINESS_SCOPE_V2_PLAN.md) and [feature status](../FEATURE_STATUS.md).

| Task | Modules | Dependency | Acceptance |
| --- | --- | --- | --- |
| Authorization | Auth, Owner onboarding, backend guards, frontend routes | Role conversion contract | Exclusive role matrix passes |
| Persistence | Prisma, new migration, facility terms | Verify migration provenance. D1 Owner publication is approved | Legacy data is unchanged and new state invariants are enforced |
| Writes and recovery | Booking, Series, notifications, validators | Authorization and persistence | Stale terms rejected, snapshots immutable, replay stable, atomic creation and lock release |
| User flows | Customer and Owner booking pages | Strict DTOs and routes | Explicit terms acceptance, safe GET recovery, cancellation without new refund or financial UI |
| Verification | Offline suites and later isolated PostgreSQL | All above | Regression, lint and build evidence plus separately authorized SQL and concurrency proof |

No database execution or activation is authorized in this task.

## Phase 1 — candidate authored, database rehearsal pending

- [x] Prisma persistence fields, conditional constraints and immutable acceptance trigger drafted. See [SQL candidate](../plans/business-scope-v2-foundation.candidate.sql) and [database contract](../DATABASE.md).
- [x] Validate Prisma and run focused static contract and booking regressions.
- [ ] Verify Migration 9 history and exact checksum through a separately authorized read-only audit.
- [ ] Validate complete SQL chain with PostgreSQL grammar and rehearse on isolated legacy, previously migrated and empty fixtures.
- [ ] Wire publication, explicit acceptance/stale rejection and both writers under Facility and Customer locks. Use the current terms revision and text for the series and all children in the same transaction.
- [ ] Adapt strict DTOs, quote pricing, null-safe historical readers, idempotency and recovery, cancellation/rejection events, slot release, notification and UI. Verify no payment or refund writes enter the new contract.

Phase 2 partial: Owner publication, gated public/quote disclosure and an offline acceptance helper are implemented. Writer integration remains pending. Authenticate and compare existing request intent (including accepted revision) before checking current terms or capacity. For new requests, compare current terms under the Facility lock, use total-only pricing and emit a null-safe DTO. Keep the gates disabled until the migration and generated-client compatibility are verified.
## Phase 2B — writer source integrated, activation blocked

- [x] Total-only pricing and nullable create, recovery and recurring quote serialization.
- [x] Both writers use current terms under the Facility lock and compare the accepted revision on replay before reading current terms or checking capacity.
- [ ] Exercise recurring writer creation, recovery and rejection with offline fixtures, including notification and failure branches.
- [ ] Audit ungated implicit Prisma selections and downstream Owner, Admin, list, cancellation and frontend contracts before generating or deploying a new runtime client.
- [ ] Rehearse the migration and confirm database-generated timestamps, no mixed child snapshots and atomic rollback on isolated PostgreSQL.
## Phase 2C — offline writer verification

- [x] Mock recurring creation, snapshot consistency, replay, changed intent, authorization and failure before notification.
- [x] Isolated Prisma schema generation using a temporary copy and prisma-client provider.
- [ ] Close remaining selection, post-disable historical reads and frontend contract blockers in [compatibility inventory](../plans/TERMS_V2_PRISMA_COMPATIBILITY.md).
- [ ] Rehearse SQL and verify real trigger, concurrency and rollback behavior.
## Phase 2D — partial

- [x] Separate one-time read schema attestation from write gate and test recovery with creation disabled.
- [x] Generate isolated client with runtime provider and run the four focused frontend suites.
- [ ] Complete recurring and legacy Prisma projections and verify historical detail/list/recovery on both database baselines.
- [ ] Finish downstream analytics, notification routing and quote compatibility before Phase 3.
## Phase 2E — partial

- [x] Gate-off recurring recovery projection and offline regression.
- [x] TERMS_V2 recurring quote validation.
- [ ] Finish recurring detail/list/occurrence compatibility, verify all retired financial routes, and cover analytics and notification navigation. See [inventory](../plans/TERMS_V2_PRISMA_COMPATIBILITY.md).
Phase 2E continuation: list projections and recipient-scoped series links have offline coverage. Detail preflight is narrowed. Nested detail/occurrence projections, retired financial endpoint tests, Owner/Admin validators and mixed analytics remain open.
Lifecycle dependencies: Customer/Owner series detail projections and gate-off read tests complete. Embedded occurrences retain series agreement and nullable amounts. Financial guard code added with focused no-write proof regression. Phase 3 can proceed offline with lifecycle-specific DTO, notification and per-route mutation tests. Database rehearsal remains pending.
## Phase 3 — lifecycle source and offline verification

- [x] Phase 3C offline closure: six no-write cases for proof approval, three VietQR actions, refund proof and refund confirmation. Four bulk-cancellation failure points exercise transaction orchestration and staged state. Unified backend 85/85 and frontend 39/39, no failures or skips. Prisma validate, lint, temporary production build and diff check passed.
- [ ] Phase 4 is ready to begin as a separate task. PostgreSQL rehearsal, runtime Prisma compatibility and live UAT remain release checks.

- Phase 3C wires Customer and Owner one-time detail to TERMS_V2 actions. Focused UI route and ambiguity tests pass. Transfer claim, recheck and legacy refund-producing cancellation have no-write service coverage. Owner proof approval, VietQR reconciliation, refund proof/confirmation and transaction completion failure scenarios remain open.

- Phase 3B adds service mocks for series rejection, pending Customer cancellation and individual Owner cancellation, plus recurring detail controls for both roles. One-time frontend integration, lifecycle notification matrix and per-endpoint financial no-write coverage remain open.

- [x] One-time TERMS_V2 confirm, reject and cancel routes. Persisted contract and schema capability apply independently of creation switches.
- [x] Series confirm/reject and pending cancellation avoid legacy reconciliation. Owner occurrence and bulk cancellation release only targeted locks.
- [ ] Extend service/route regression for series rejection, pending cancellation, individual cancellation, ownership, no-write financial endpoints and transaction failure.
- [ ] Complete frontend lifecycle integration and validate the candidate on isolated PostgreSQL after approval.
## Phase 4 — partial

- Batch A: offline mutation matrix covers image upload/delete, assigned amenities, contact, terms and price rules against stale Customer role, Admin, locked/revoked Owner and foreign Facility. Terms publication succeeds in both supported modes. Three frontend mismatch cases preserve backend capability boundaries. CourtBlock management has no registered write API, and the Owner analytics contract rejects an unsupported court_id parameter. Positive mutation/financial and portal redirect coverage still needs closure. Phase 5 and 6 remain queued.

- Phase 4C: backend 148/148 across 22 files and frontend 86/86 across seven files. Added writer no-write, Court mutation, presentation read, Owner finance and analytics tests. Profile/Admin onboarding links hidden and exclusive chooser covered. Remaining: full positive/negative route matrix for configuration and financial endpoints plus dedicated navigation and portal redirect scenarios.

- Phase 4B landed recurring transactional authorization, core facility and configuration guards, court mutations, financial Owner checks, analytics route enforcement and service-level onboarding retirement. Public chooser and onboarding route hiding are conditional on the frontend build switch. Finish portal navigation and exclusive-mode regression coverage across route families before closure.

- [x] Portal-specific password login, exclusive session capabilities behind schema attestation, Customer-only Google sessions and offline role matrix.
- [x] Prepare role CHECK candidate and read-only conflict inventory.
- [ ] Complete role-aware Owner guards, retire the remaining Admin OwnerRequest mutations, remove onboarding navigation and finish the public chooser cutover.
- [ ] Verify mixed-account resolution and end-to-end role isolation before activation.

### Admin account and facility batch (historical snapshot)

- Phase 4 PARTIAL. Focused Admin tests check the authoritative role inside the transaction. Opening-hours denial cases now cover wrong role, locked or revoked sessions, and cross-owner access. The Customer, Owner and Admin portal redirects pass targeted mock tests. Remaining financial authorization coverage requires separate closure. Track Analytics Court ID filtering in Phase 8 and unrelated security coverage in Phase 10.
- Phase 5 PARTIAL. Admin account read and Customer creation, name edit, lock, unlock, session revocation and dependency-restricted deletion are implemented behind exclusive roles. OWNER provisioning returns OWNER_PROVISIONING_UNAVAILABLE. OwnerProfile.approved_request_id is required and unique, and a fabricated OwnerRequest would corrupt provenance.
- Phase 6 PARTIAL. ADMIN can create a DRAFT for an active OWNER with an OwnerProfile. Owner configuration and existing approval lifecycle follow afterward. CourtBlock remains open because expiry cleanup needs an explicit contract for legacy series spanning bookings, with aggregate and lock ordering preserved.
- Runtime gates remain disabled. DATABASE_REHEARSAL_PENDING. READY_FOR_RELEASE: NO.

Offline verification for this batch: targeted backend 32 pass, 0 fail, 0 skip. Targeted frontend (Admin account, facility and auth) 77 pass, 0 fail. Full backend 630 pass, 13 fail, 0 skip in migration provenance/audit and staging tooling. Full frontend snapshot 705 pass across 45 files. Prisma validate, frontend lint and temporary-directory build exited 0 after a lower-concurrency retry. Lint reported warnings. Mocked transaction tests cover service decisions and call order only.

### Owner provisioning and Admin management continuation

- Phase 4 PARTIAL. Added financial no-write coverage for locked/revoked Owner on proof approval, VietQR confirmation and refund proof submission. Existing TERMS_V2 no-write cases pass. Complete the remaining route/ownership matrix before closing the phase.
- Phase 5 PARTIAL. Admin Owner creation and account form are implemented with atomic provenance. Unsupported schema fails closed. Deletion checks related records under the User lock and retains restrictive FK protection. Owner provenance SQL is a candidate only.
- Phase 6 PARTIAL. The mocked flow covers Owner portal sign-in, multiple DRAFT assignments, submitting and approving, wrong role, locked Owner and ownership isolation. CourtBlock API is implemented and blocks overlapping booking-owned locks. The V2 expiry path must clean expired holds independently. Live and PostgreSQL evidence are pending.
- Full offline backend: 636 pass, 13 fail, 0 skip (exit 1). See docs/plans/OWNER_PROVISIONING_OFFLINE_REGRESSION.md for the five suite results and exact assertions. Full frontend: 710 pass, 46 files (exit 0). Targeted backend: 21 pass. Targeted Admin frontend: 2 pass. Prisma validation, lint, temporary-directory build and Git diff check exit 0. Lint reports generated-artifact warnings.
- Phase 6.5 planning is available at docs/plans/FACILITY_DATA_INTEGRATION_PHASE_6_5.md. Import is blocked on per-asset rights/mapping, approved Owner and configuration mappings, and isolated rehearsal. DATABASE_REHEARSAL_PENDING. READY_FOR_PHASE_7: NO. READY_FOR_RELEASE: NO.

### Facility integration and frontend readiness

- Phase 4 PARTIAL. Financial route tests reject missing sessions and wrong roles, then verify Owner/Customer scoping through real route and service entry points with mocks. Existing locked/revoked-session and TERMS_V2 no-write cases pass.
- Phase 5 PARTIAL. Admin management offline regression passes. PostgreSQL provenance and dependency behavior await rehearsal.
- Phase 6 PARTIAL. CourtBlock UI runs behind the existing exclusive-role flag. It uses Vietnam time, explicit confirmation, conflict feedback and authoritative refresh. Mock tests verify both conflict directions and no booking-owned slot changes when unblocking.
- Phase 6.5 offline preparation implemented. Deterministic dry-run plans 50 facilities and 173 courts. The 46 local WebP files have 46 unique digests and pass container-header checks. Five project SVG assignments are explicit. All local WebP mappings and rights remain under review. Import eligibility is 0.
- Phase 7 started through Owner CourtBlock integration. Customer and Admin flows retain current source behavior and passed frontend regression. Browser and PostgreSQL rehearsal remain pending.
- Verification: 643 backend pass, 13 fail, 0 skip (exit 1), with the prior migration inventory gate failures. 59 targeted backend pass. 711 frontend pass across 47 files (exit 0). Prisma, lint, temporary production build (191 modules), and git diff check exit 0. Existing generated files produce lint warnings.
- Development migration diagnostic confirms all eight pins match. Candidate Migration 9 application is unknown. Production divergence remains rejected. READY_FOR_TEST_DATA_IMPORT: NO. READY_FOR_PRODUCTION_DATA_IMPORT: NO. READY_FOR_PHASE_8: NO. READY_FOR_RELEASE: NO.

### Frontend completion and analytics continuation

- Phase 4 PARTIAL. Owner/Admin insights require active persisted sessions and roles. Authorized historical capabilities remain supported. Full financial/live authorization closure remains pending.
- Phase 5 PARTIAL. Admin account and Owner provisioning source are unchanged. Provenance and database checks still require rehearsal.
- Phase 6 PARTIAL. Facility assignment and CourtBlock sources are preserved. No lifecycle/database rehearsal was run.
- Phase 6.5 offline data review remains available. The deterministic manifest now includes explicit contact review state. 50 facilities, 173 courts, 46 WebP assets and 0 eligible facility imports. Owner, rights/mapping and terms remain unresolved.
- Phase 7 frontend source continuation adds name sorting, recipient-only mark-all, Owner terms publication, Customer Terms V2 consent and recurring UUID recovery, and read-only Admin Terms V2 booking detail. Historical booking actions remain contract-scoped. Offline fixture checks do not establish browser UAT or database readiness.
- Phase 8 Owner analytics implements court filtering across insight, capacity and performance views, shared period/chart UI and existing capacity displays. Phase 9 Admin analytics adds a role-gated read-only dashboard. SQL aggregation results and query plans remain pending isolated PostgreSQL rehearsal.
- Backend latest full regression: 648 pass, 13 fail, 0 skip, exit 1. All 13 are the expected preserved migration-inventory guard failures. Prisma validate and production build exit 0. No database or deployment work was performed.
- READY_FOR_PHASE_10: NO. READY_FOR_TEST_DATA_IMPORT: NO. READY_FOR_PRODUCTION_DATA_IMPORT: NO. READY_FOR_RELEASE: NO.
- Frontend full regression: 715 PASS across 48 files, exit 0. Final targeted Owner and Admin Analytics/Booking checks: 20 PASS. Backend focused: 19 PASS. Frontend lint exits 0 with warnings. Temporary production build: 195 modules. git diff --check: exit 0.

## Phase 10

See PHASE_10_SYSTEM_REVIEW.md, PHASE_10_DATABASE_REHEARSAL.md and PHASE_10_LIVE_UAT.md. Notification read is recipient- and unread-scoped at write time. Production frontend origin validation requires HTTPS. Owner occupancy labels disclose current configuration. Latest offline evidence: backend 650 PASS, 13 known inventory FAIL, 0 SKIP; frontend 715 PASS, 48 files; local mock Playwright 4 PASS. Prisma validate, lint, temporary production build (195 modules) and git diff check pass. The read-only preflight and postflight SQL, rehearsal fixtures and facility review template are prepared and were not executed against a database. Separate approvals and successor-schema test wiring still gate rehearsal.

### Phase 10 ledger verification extension

The offline ledger classifier reports baseline and draft presence independently of release approval. Its tests verify older/pinned/draft classifications and fail-closed history handling. The production gate is unchanged. No live ledger was requested or inspected.
Ledger extension verification: backend full regression 652 PASS, 13 known migration inventory FAIL, 0 SKIP (exit 1); ledger tests 2 PASS (exit 0).

## Business Scope V2 compliance correction — 2026-11-26

- IMPLEMENTED_IN_SOURCE: exclusive role gate for Terms writers, Admin legacy-only Booking reads, Owner exclusive Facility creation UI restriction, Terms writer reconciliation removal and Owner terms preparation with writers off.
- IMPLEMENTED_IN_SOURCE: exclusive Owner overview booking-value DTO and Facility approve/reject/suspend notifications. FACILITY_SUSPENDED requires the updated non-executable Terms foundation candidate.
- OFFLINE_VERIFIED: backend full offline 658 PASS / 13 known migration inventory FAIL / 0 skip. The migration guard and original pins remain in force. Frontend full 716 PASS across 48 suites; the subsequently added analytics validator case passed in the 58-case focused rerun. Mock browser 4 PASS. Prisma validate, lint and temporary Vite build (195 modules) exited zero.
- DATABASE_REHEARSAL_PENDING and LIVE_UAT_PENDING: verify the migration ledger, candidate constraints, Prisma Client compatibility, role cutover, transaction/slot-lock invariants and authorized legacy access.
- LEGACY_ONLY: Owner onboarding and dual capability, individual Admin Booking support, fixed deposits, bank/QR, proofs and refunds.
- DEFERRED: favorites and reviews. EXCLUDED: promotions, CMS, gateway, automatic refunds, chat, AI and spreadsheet/PDF export.
- See [thesis correction package](../plans/THESIS_BUSINESS_SCOPE_V2_CORRECTIONS.md) from this task. Diagrams have not been visually verified.

## Final Business Scope V2 closure ? 2026-11-26

- OFFLINE_VERIFIED: F02 Admin legacy-only list, pagination, filter, detail and mutation HTTP coverage with authorized legacy and aggregate positive controls. Admin response validation also rejects individual Terms payloads.
- OFFLINE_VERIFIED: F05 consistent synthetic/preview filtering in exclusive Owner and Admin analytics SQL, occurrence-based grouping and Terms-only, LEGACY-only and mixed DTO fixtures. PostgreSQL aggregate execution remains unverified.
- OFFLINE_VERIFIED: F07 Terms configuration with writer disabled, schema/role/ownership rejection, restricted Facility states, frontend capability discovery and protected direct URL browser mocks. Existing snapshot/replay assertions remain in the regression suite.
- F06 DATABASE_REHEARSAL_PENDING: confirm CHECK compatibility, transactional rollback, concurrent request deduplication, recipient and destination as specified in PHASE_10_DATABASE_REHEARSAL.md.
- Final offline backend: 662 PASS, 13 existing migration inventory FAIL, 0 SKIP (exit 1). Frontend: 720/720 across 48 files (exit 0). Playwright API mock: 6/6 (exit 0). Prisma validate, frontend lint with warnings, and standard production build with both local input generators exited zero. Build transformed 195 modules.
- LIVE_UAT_PENDING. No database connection, migration, Prisma Client generation or runtime gate activation was performed. Migration 9 ledger state and candidate/source compatibility remain prerequisites.

## Phase 11B.1 ? Offline hardening

- [x] Pin additive M9 hardening, read-only conflict counts and rollback-only PostgreSQL fixture cases.
- [x] Verify baseline and successor hashes separately from eight-pin production tooling.
- [x] Prepare Windows cluster lifecycle and local archive/TOC validation scripts.
- [ ] Provision encrypted storage and portable encryption tooling; approve independent eight-pin backup artifact and verify restore.
- [ ] Finish Windows-native guarded database creation/restore, portable catalog comparator and same-session write checks before running any stage.
- [ ] Complete successor-compatible PostgreSQL fixture runner, isolated client generation and execute the integration matrix under separate approval.

## Phase 11B.2

- [x] Implement guarded Windows-native create, restore, portable ledger/catalog/count comparison and transactional pinned SQL stages.
- [x] Add offline unsafe-target, backup integrity, portable comparer and successor approval tests.
- [x] Implement guarded rollback-only M9 CHECK test invocation.
- [ ] Prepare independently reviewed source backup and successor stage checkpoint manifest, including extension and localized ownership/ACL policy.
- [ ] Implement full successor integration fixture provisioning and isolated Prisma harness; obtain separate execution approvals.

## Phase 11B.3

- [x] Add guarded private Prisma workspace workflow and successor-only application integration entry point.
- [x] Add synthetic fixture provisioning, dependency-aware cleanup and executable scenario assertions.
- [x] Verify offline target, workspace environment, fixture and business contract tests.
- [ ] Separately authorize and verify the SQL successor cluster, manifest checkpoints and restore portability.
- [ ] Generate the isolated Prisma Client, run PostgreSQL scenarios and verify cleanup.
- [ ] Rehearse deployable migrations with accurate ledger history independently of the SQL rehearsal.

## Phase 11C.10 — Backup security

- [x] Operator approved the phase-specific role requirements and exact administrative membership exception. See [the current security policy](../plans/STAGING_BACKUP_SECURITY_POLICY.md).
- [x] Build and verify the Phase 11C.10 eight-pin artifact offline. Backup and hosted migration regressions passed 35/35. Diagnostic and portable tooling regressions passed 19/19.
- [ ] Verify the corrected eight-pin backup artifact with the full live read-only diagnostic.
- [ ] Obtain separate approval before running the backup.

## Phase 11E.1 — Local cluster initialization

- [x] Correct the PowerShell 5.1 ancestor type check while retaining StrictMode and reparse-point rejection.
- [x] Verify nested directories, drive-root termination, invalid file ancestors, junction rejection and the approved absent cluster root offline.
- [ ] Operator runs Initialize for the approved root and RunId.

## Phase 11E.4.1 — Portable restore payload

- [x] Verify the four source files against independent SHA-256 pins and reproduce uppercase pin rejection offline.
- [x] Verify the corrected parser on the original 11C.10 payload and run the portable restore and backup regression suites offline.
- [ ] Operator verifies the existing authenticated rehearsal target is empty before the separately approved restore retry.

## Phase 11E.4.2 — Default schema conflict

- [x] Check pinned archive and TOC offline and confirm one `CREATE SCHEMA public` in the portable SQL.
- [x] Check schema ownership, contents and dependencies before a same-transaction DROP RESTRICT. Add sanitized native errors and run offline regressions.
- [ ] Operator repeats updated read-only preflight and runs the separately approved restore on the existing target.

## Phase 11E.4.3 — Post-restore catalog diagnosis

- [x] Verify the original metadata pin and trace the comparator failure to the read-only post-commit check.
- [x] Implement and test an authenticated read-only diagnostic for all captured catalog sections without changing strict verification.
- [ ] Operator runs `diagnose-restore` against the existing target. Review its report before deciding if further restore work is necessary.

## Phase 11E.4.4 — Targeted CHECK diagnosis

- [x] Map all 13 reported positions to exact CHECK identities and inspect their pinned metadata, archive DDL and historical migration definitions.
- [x] Add and test an authenticated read-only stage for precisely those constraints.
- [x] Operator ran `diagnose-constraints` and confirmed the same exact cast relocation in all 13 definitions.

## Phase 11E.4.5 — Portable M3 verification

- [x] Implement and test the pinned M3 verify-only equivalence, including negative tests for expression and property drift and preservation of the raw successor checkpoint.
- [x] Operator ran guarded read-only `verify` on the existing restored database with exit 0 and raw checkpoint `5b163ec3855eb180ccdd4e2dfd33cb5e7cf16cec274f6522e9bdd09253d1db07`.
- [ ] Keep the separate migration approval and checkpoint gates in force.

## Phase 11F.1 — Successor checkpoints

- [x] Verify the ten SQL pins and prepare the independent reference runner, unapproved manifest generator and rollback-only CHECK fixtures.
- [x] Capture and independently review all ten before/after checkpoints on the separate reference.
- [ ] Approve and pin the resulting manifest before any migration on the existing restored target.

## Phase 11F.2.1 — Reference fixture and evidence recovery

- [x] Confirm stage 6 fixture failure at `facilities_owner_id_fkey` and correct stage 6 and 9 ownership provenance.
- [x] Persist successful stage evidence incrementally and verify rollback, continuity and failure redaction offline.
- [x] Run the corrected batch on a separate reference and reconcile all ten persisted stage records with the draft.

## Phase 11F.3 — Reference evidence review

- [x] Review all ten stage diffs, the original ledger and the two rollback-only CHECK fixture results. Record evidence pins and final raw checkpoint in the runbook.
- [x] Prepare fail-fast target execution with separate manifest approval and incremental target evidence.
- [x] Operator used the approved manifest and completed all ten target stages and both rollback-only fixtures.
- [x] Verify target evidence offline. Final raw checkpoint: `1f1e975671e10f29985ea6b0a0c658b67a948a39fed15dbf8a9fa6792d6ee82a`.

## Phase 11G — Successor application integration

- [x] Review successor fixture dependencies and correct the legacy V2 deadline fields.
- [x] Prepare isolated Prisma service coverage, sanitized results and the guarded final clean checkpoint check.
- [ ] Separately authorize PREPARE and RUN on the existing successor target. Record the scenario results and verify the final clean checkpoint.
- [ ] Use separately approved scoped recovery cleanup only when needed. Recheck the clean checkpoint and retain any failed run evidence.

## Phase 11G.1 — Application failure diagnostics

- [x] Preserve the failed evidence and correlate recorded timestamps with the filtered PostgreSQL log. The original runtime failure remains unconfirmed.
- [x] Implement structured clean-check and application failure reports, and test authentication, connection, query, mismatch and rollback cases offline.
- [x] Run the guarded read-only diagnostic on the existing target. The saved Phase 11G.2 clean checkpoints before and after the run both passed. The integration scenario result was 10 PASS and 1 FAIL. No recovery cleanup was needed.

## Phase 11G.2 — Recurring Owner scenario correction

- [x] Verify the occurrence ID mismatch in the original workspace and reproduce the TypeError offline.
- [x] Correct the scenario to use `booking_id` and assert selected and unaffected occurrence states, locks, notifications and no financial writes.
- [x] Preserve stable scenario names and report bounded step and error codes without raw failure data.
- [x] Verify 74 offline tests PASS and PowerShell 5.1 syntax and invalid PREPARE approval rejection PASS.
- [ ] Separately approve the versioned workspace PREPARE and the guarded integration rerun. Require the suite and both clean checks to pass.
- [ ] After integration PASS, prepare a separate disposable local runtime for manual website acceptance.
