# Phase 10 database preflight and rehearsal

## Dependency map and stop rules

1. Pin the default schema and the eight reviewed migrations in the order reported by PINNED_MIGRATION_INVENTORY in backend/scripts/audit-production-database.js. The sequence is init, Booking V2 foundation, recurring foundation, V3 reconciliation, V3 VietQR notification, V3 notification events, V3 Direct Contact, and demo facility preview metadata. A 3-of-8 or 7-of-8 target requires a distinct approved baseline reconciliation. Do not start current-schema rehearsal on it.
2. Reconcile 20261124000000_recurring_booking_v3_direct separately. Verify absence or exact finished checksum and actual objects. If absent, its application must be explicitly included in the isolated migration authorization. If partial, failed, checksum-divergent, or different objects exist, stop for a recovery review. Preserve the draft and production eight-pin guard.
3. After exact series layout is verified, rehearse business-scope-v2-foundation.candidate.sql. It requires Migration 9 columns/checks, the current booking variant constraints, and the current notification event check. The candidate adds Facility terms, Booking/BookingSeries terms fields and immutable snapshot triggers, financial nullability for TERMS_V2, and lifecycle event support. Verify generated acceptance timestamps and names of replaced checks.
4. Independently validate the users-role CHECK and historical dual-capability account conflicts. Rehearse exclusive-roles.candidate.sql only after approval. Do not promote legacy Customers based solely on OwnerProfile presence. Review accounts with both owner and Customer history; decide future access and preserve obligations before changing roles. Revoke impacted sessions at an approved cutover, then require the correct portal.
5. Apply owner-profile-provenance.candidate.sql after the exclusive-role schema is approved and validated. It preserves the existing unique approval link, adds the authenticated Admin provenance FK and checks, and validates historic approvals. Existing legacy approve rows and all referenced bookings/Facilities must survive.
6. Treat the fallback restored schema, owner/court eligibility, terms reads and legacy financial paths as separate compatibility cases. Generate Prisma Client from the exact candidate schema in a disposable checkout/output after approval. Never overwrite the active client during rehearsal. Check projections with flags off and attested historical terms reads with writes off, then test exclusive role and Terms writers separately. Enable recurring Direct last, after one-time V3 Direct and Terms consistency pass. Keep protected import disabled.

## Operator read-only preflight

1. Generate local evidence with node backend/scripts/inspect-development-migrations.js from the repository root. Record HEAD, actual ordered pin hashes, candidate hash and approval state.
2. Obtain a dedicated isolated auditor and target fingerprint separately. Verify exact host/project, database, role and CA with TLS verify-full. Do not use generic DATABASE_URL or a production fallback. Start only with explicit operator authorization for that exact target.
3. In the approved psql session execute the following script with ON_ERROR_STOP enabled:

       psql -X -v ON_ERROR_STOP=1 -f docs/plans/phase10-database-preflight.read-only.sql

   Supply the validated auditor connection outside the command and redact reports. Compare actual order/checksums and no failed/unfinished history against local pins. Inspect column types, required named constraints, validated status, unique indexes, triggers, legacy profiles and role-conflict counts. If a required relation is absent, stop and record the absence. No account IDs, row contents or secrets are needed here.
4. Verify permissions separately with existing staging auditor tooling on its supported exact baseline. Aggregate pending legacy proof/refund obligations are prerequisites, along with business approval for account cutover. Use this output as a decision input only.

## Isolated write rehearsal, after separate approval

1. Confirm target identity again with the approved writer. Make a restorable encrypted backup and successfully verify restoration on a separately isolated instance before migration. Preserve schema, data, role/grant metadata, extensions and migration history. Record independent SHA-256 and TOC.
2. On the verified disposable copy, apply only the pinned reviewed SQL migration artifacts, in the approved sequence above, using the existing migration runner/ledger contract. Block on any SQL failure or catalog delta outside the approved plan. No manual edits to a failed ledger. Review restored data and old constraints before retries.
3. Generate/use isolated Prisma Client. Verify old baseline behavior with existing historical client and release schema/client compatibility with gates disabled. Attest read capability only after schema checks. Enable role and writer gates on that isolated runtime only after explicitly authorized. Record rollback switches and prior binary/schema versions.
4. Use the deterministic synthetic fixture matrix in phase10-rehearsal-fixtures.json. Apply two-session barriers before booking mutations and observe actual committed locks, bookings and notifications from a separate observer. Inject failures before slot insert, before child insert and on transaction completion; distinguish start/commit ambiguity and rehearse UUID recovery. Check constraint failures with synthetic rows only.
5. Existing integration entry points include backend/test/booking-v3-direct.integration.js, booking-series.integration.js, owner-analytics.integration.js, and auth.integration.js. Execute only after confirming the exact harness baseline guards, matched generated client and dedicated target. Existing direct concurrency runner expects its own historical rehearsal migration set and approval. Do not repoint it to a successor schema without reviewing its guard and fixture contracts. Extend the isolated runner for the candidate schema, new cross-writer races, account deletion and Admin analytics before executing those assertions. The deterministic scenario package is prepared; these successor-schema DB integrations and assertions have not been executed.
6. For Owner/Admin Analytics capture parameterized SQL through the isolated app, compare expected fixtures before EXPLAIN (FORMAT JSON). With separately authorized performance conditions, use EXPLAIN (ANALYZE, BUFFERS) for read-only SELECTs. Compare 1/31/366-day windows, all locations/single court, empty period, adjacent Vietnam midnight and overlapping blocks. Confirm bounded output, no cross-owner rows, no series duplication, valid index/scan strategy and no spurious sequential loop growth. Label capacity as current configuration.
7. Verify postflight fixture counts, no legacy/candidate cross-contract financial writes, no excess pending requests, exact court_slot_locks and nullable Terms fields. Retain evidence and reset/dispose only the approved database. If writers fail, disable the isolated write gates, retain verified reads when compatible, and restore the approved backup if needed. Reverting to old NOT NULL constraints after new Terms/Owner writes is unsafe without restore or a separately reviewed forward repair.

## Separate authorizations

- Dedicated read-only target access for the preflight.
- Encrypted backup, isolated restore and creation/disposal of test databases.
- Exact migration candidate list and order, isolated test writes/fixtures and gate activation.
- Live browser UAT with isolated demo accounts, and any test-data import or asset upload.
- Production publication, migration, deployment, Git commit/push and release tag remain separate.

### Executable isolated postflight

Run phase10-rehearsal-postflight.read-only.sql as the isolated auditor after the approved test writes. Set rehearsal_fixture_prefix to the exact synthetic namespace, such as phase10-rehearsal-20261126-, used for the test accounts. The script reports aggregate violations across the request/occurrence budgets, series snapshot/child completeness, forbidden financial records and slot-lock linkage. Require strictly positive fixture and Terms counts and zero violation counts. Compare this output with the per-scenario before/after evidence. An empty result set or all-zero rows alone do not prove rehearsal success. Benchmark and concurrency cases still require the approved isolated writer and a schema-compatible runner.

### Offline ledger classification

Keep the operator-exported ledger outside the repository. After separately approved identity and privilege checks, export only the following JSON value from the same read-only preflight transaction. Preserve its chronological order and exclude no rows.

    SELECT coalesce(json_agg(r ORDER BY r.started_at,r.migration_name),'[]'::json)
    FROM (
      SELECT migration_name, checksum, started_at, started_at IS NOT NULL AS started,
             finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back
      FROM public._prisma_migrations
    ) r;

Run node backend/scripts/classify-phase10-migration-ledger.js <ledger.json> offline. It classifies an older pinned prefix, exactly eight pinned migrations, or the exact ninth draft as present and requiring review. Missing, unfinished, rolled-back, duplicate, reordered, unknown and checksum-divergent histories are blocked. Classification always reports approval false. A matching ledger still requires separate object/constraint review and approval. The production gate remains unchanged.

Local checksum reference: PHASE_10_MIGRATION_CHECKSUMS.md pins the ordered local baseline and records the exact review-artifact bytes. Treat it as a review snapshot and recompute before approving any isolated rehearsal.

### Compliance correction follow-up

Verify the exact reviewed Terms foundation candidate includes FACILITY_SUSPENDED in the notification CHECK. Verify historical approval/rejection event types, transactional Owner notification, duplicate prevention and final Owner destination. Rehearse with both writers disabled first, including Terms preparation and historical Booking reads. Enable exclusive roles and writers only under a separately approved rehearsal configuration after attestation and validated rollback.

### Acceptance cases supplied by Business Scope V2 closure

Use only a disposable target isolated from production and existing demo. Record verified project/host, database, TLS CA, role and fingerprint. Auditor needs read-only catalog, ledger and approved aggregate access with short statement/lock timeouts. Require an ordered ledger match and actual schema evidence before selecting the candidate path.

| Case | Expected evidence during separately approved rehearsal |
|---|---|
| Facility approval, rejection, suspension | Correct recipient and owner facility destination per action. Catalog confirms the notification CHECK accepts FACILITY_SUSPENDED. |
| Notification write failure | Facility state and event count unchanged after rollback. |
| Two same-action requests with synchronized start | One transition and notification commit. The other rejects revalidated state. Successive legitimate transitions after intervening states remain possible. |
| Analytics Terms-only, legacy-only and mixed | Count each occurrence once. Verify total and completed booking value, no exclusive deposit/refund fields and exclusion of synthetic and preview facilities from numerator and capacity. Compare Admin and Owner filter scope, including foreign Facility/Court and an owned facility with zero courts. |
| Terms writer off | Verified Owner can prepare Terms. Missing schema, wrong role, wrong owner and restricted Facility states fail closed. Prior accepted snapshots survive publication changes. |
| Admin access | Terms individual list/detail/mutation absent or denied while authorized LEGACY support and aggregate Terms analytics remain available. |
