# Phase 14.5 — SanCauLong release readiness

Hosted approval remains false. This package reuses the pinned public-schema restore, 493-record cleanup rehearsal and the Prisma 7.10.1 migration rehearsal from [Phase 14.4](./PHASE_14_4_REHEARSAL_EVIDENCE.md).

## Owner conversion

All five accounts were ACTIVE CUSTOMER with matching legacy approval provenance. On the isolated database, the transaction rolled back successfully on rehearsal and then committed the eligible subset. It preserved all five OwnerProfiles, credential fields, approval records and both Admins. Unrevoked sessions for converted accounts were revoked in the same transaction.

| User | Request | Isolated outcome |
|---|---|---|
| 298 | 135 | OWNER |
| 299 | 261 | OWNER |
| 639 | 262 | OWNER |
| 1071 | 481 | CUSTOMER, no password for Owner login |
| 1072 | 482 | CUSTOMER, no password for Owner login |

Final distribution is 18 CUSTOMER, 3 OWNER and 2 ADMIN. Fixture portal tests are distinct from authentication of historical accounts. The [isolated SQL](./phase14-owner-conversion.isolated.sql) requires the local data directory and role. A hosted conversion package requires a reviewed credential or provisioning decision for 1071 and 1072 plus current exact-scope checks.

## Migration and runtime

- The 13-artifact release inventory reuses the five historical successor pins and five candidate pins and retains all three legacy artifacts. The review-only M2 comparator constrains the exception to the exact target, exact M2 checksum pair, complete expected ledger, and matching independently approved and observed catalog digests. Its return value does not authorize deployment. Three unit tests pass and the original production guards remain in effect.
- PostgreSQL application integration passed all 12 scenarios plus the parent suite. The 27-table data snapshot and the 13-row ledger matched before and after fixture cleanup. The run covered the live services and PostgreSQL, including correct/wrong password-login portals, Owner provisioning and assignment, approval notifications, booking and CourtBlock concurrency, two-request/14-occurrence limits, UUID recovery, Terms acceptance and immutable snapshots, cancellation and precise lock release, Owner confirm/reject, atomic rollback and the absence of Terms financial side effects. Browser UAT and connection loss across COMMIT were outside this run.
- Full backend regression: 726/739 pass, 13 fail. Full frontend regression: 735/735 pass. The eight-pin production audit intentionally rejects the active successor inventory. Do not bypass this check or hide its failing tests.

## Maintenance and feature gates

Before any hosted write, verify current target identity, backup freshness, exact 493 scoped keys/FKs and approvals, Owner conversion eligibility, and the expected pre-deploy ledger/catalog. Hold app writes across cleanup and schema rollout. Preserve both Admins and verify the three historical rows after deployment. The ten successor artifacts and checksum inventory are linked in Phase 14.4.

Keep runtime gates off during cleanup and migrations. After approvals and protected production checks, verify schema before enabling `EXCLUSIVE_ROLES_SCHEMA_VERIFIED` and `BOOKING_TERMS_V2_SCHEMA_VERIFIED`. Verify portal routing and eligible Owner access before enabling the Terms writer with `BOOKING_TERMS_V2_ENABLED`. Enable `RECURRING_V3_DIRECT_ENABLED` after recurring creation, recovery and scoped cancellation smoke checks. Stop on failed checkpoints. After a commit, restore the pinned pre-change backup into a separate target and verify it before a recovery cutover. No hosted write command is approved.

## Dataset

The CSV and image manifests remain the source. Regenerate the offline package with `node backend/scripts/prepare-facility-integration.js` from the repository root. The dry run verified 50 facilities, 173 courts and 46 distinct WebP assets. The current package reports 50 unverified Owner assignments, 50 entries without approved local image mapping and zero import-eligible facilities. Keep preview status and synthetic provenance until individually reviewed. No Cloudinary upload, database import or API catalog cutover ran.
