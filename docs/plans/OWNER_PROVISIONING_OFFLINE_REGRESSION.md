# Offline migration regression diagnosis

All five affected test files were run separately from the full application suite. Their shared prerequisite is readMigrationInventory(): exactly the eight pinned release migrations, in order, with exact checksums. There are eight tracked SQL migrations plus the existing untracked executable-directory draft 20261124000000_recurring_booking_v3_direct. The loader throws PRODUCTION_AUDIT_MIGRATION_DIVERGED before a database connection or the downstream assertions. This is a workspace inventory mismatch and an intentional fail-closed audit result.

| File and line | Expected assertion | Actual |
|---|---|---|
| demo-facility-migration.test.js:18 | Historical order and Migration 8 digest | Inventory rejected |
| migration-3-baseline-tooling.test.js:61 | Canonical unreviewed baseline manifest | Inventory rejected before fixture generation |
| migration-3-baseline-tooling.test.js:69 | Detect schema, provenance and hash drift | Inventory rejected before drift tests |
| migration-3-baseline-tooling.test.js:83 | Independent approval pins provenance | Inventory rejected before approval |
| migration-3-baseline-tooling.test.js:94 | Partial V3 objects change canonical hash | Inventory rejected before hash comparison |
| production-readiness-gates.test.js:48 | Exactly eight pinned migrations | Ninth directory rejected |
| production-readiness-gates.test.js:59 | Distinguish 7/8 and inconsistent history | Inventory rejected before classification |
| production-readiness-gates.test.js:82 | Mock successful read-only audit and rollback | Inventory rejected before mock audit |
| production-readiness-gates.test.js:94 | Reject invalid applied migration history | Inventory rejected before applied-history checks |
| production-readiness-gates.test.js:112 | Reject identity, read-only, schema and index drift | Inventory rejected before predicate checks |
| production-readiness-gates.test.js:128 | Reject inappropriate privileges or schema access | Inventory rejected before privilege assertions |
| staging-3-to-7-tooling.test.js:20 | Build mock baseline with the first three pinned checksums | Module initialization rejected |
| staging-backup-restore-tooling.test.js:37 | Build mock statements from pinned baseline checksums | Module initialization rejected |

Keep the audit, checksums, assertions and draft unchanged until Migration 9 application history has been independently verified. Rerun the audit regressions against the clean approved release artifact and against the separately approved successor baseline. Reconciliation of Migration 9 and a reviewed new pin set are required before the expanded inventory can pass release checks.

Development diagnostics now use node backend/scripts/inspect-development-migrations.js. The eight pinned files match all expected hashes. The ninth directory is reported as a candidate with applicationState UNKNOWN. Production audit still rejects it. Resolving the release gate requires a separately authorized read-only migration-history reconciliation of the exact target, including the draft checksum and any failed or partial migration. Then approve the specific release inventory and run the production guard against that artifact.
