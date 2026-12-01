# Phase 10 local migration checksum snapshot

The historical hashes were verified against local file bytes. Candidate digests describe local bytes for review only. Neither database application nor authorization has been established.

| Order | Historical migration | SHA-256 |
|---|---|---|
| 1 | 20260922000000_init | 88e951537a8d1041d9aff1575cb4bf385ccd460d83fa59f8569d694df72b0d42 |
| 2 | 20261015000000_booking_v2_foundation | e6bcd2b52e4fc65968df28d3370d4707665e03e052ec538cba61e051a42c9016 |
| 3 | 20261017000000_recurring_booking_foundation | 973b455861ed0643092565a1010bda94dce06390396fe9de2eab3c47fe14ccf3 |
| 4 | 20261027000000_booking_v3_reconciliation | b06560b990665cecbfd27874cf51feefc105f13925113e19e21c040993e893e3 |
| 5 | 20261028000000_booking_v3_vietqr_notification | fb41a4f4a122f16e4ce79023bc6c3c8bdc57de1947d715ad9f3db536b106f99e |
| 6 | 20261029000000_booking_v3_notification_events | ca8bfd582f80485515d0d1298f7003d966cedb9e4667fd7b9fb45d56a2790f67 |
| 7 | 20261030000000_booking_v3_direct_contact | c1171d0fbbe9125d57bf69534826dfa5851720c736a978342afade4fd116823a |
| 8 | 20261115000000_demo_facility_preview_metadata | 13cb04fad24724427f48dd223aefffc8cf67c3a2efe8a8dbe30da00eb212d679 |

| Review artifact | SHA-256 | Prerequisite |
|---|---|---|
| backend/prisma/migrations/20261124000000_recurring_booking_v3_direct/migration.sql | 7e9a101345ab2c3ca0c674a4015d53ade06cfa29a36e6451d12fc47b66717e1e | Preserved draft. Requires approved baseline and live history reconciliation. |
| docs/plans/business-scope-v2-foundation.candidate.sql | 23bf602a8a73abaa9a02b7d6bfd6e08b8a0f189ed31f138e3a2a686935362aa3 | Requires verified Migration 9 series layout and historical booking constraints. |
| docs/plans/exclusive-roles.candidate.sql | 32690812fdd1da42d584fee65296258696db3c17b6364e05ab2c94ef84008947 | Requires the pinned role CHECK and operator decision on historical role conflicts. |
| docs/plans/owner-profile-provenance.candidate.sql | 022f9ebdbe0813fdbca35876295d03e9a92d3f624a79a0e45f204e21ce44b6ec | Requires exclusive roles and validated historical approval relationships. |

Recompute after any candidate change. Use the read-only ledger classifier and the schema inspection procedure in PHASE_10_DATABASE_REHEARSAL.md before locking an isolated rehearsal plan.
