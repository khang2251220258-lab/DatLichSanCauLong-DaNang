# Phase 15 — Final release review

Status: BLOCKED. No hosted cleanup, migration, account conversion or import is authorized.

The operator verified all 16 session predicates, the PUBLIC-only TEMP exception, M3 including the pinned M2 pair, exact 493 IDs across 18 tables, 35 valid and in-scope FKs, two active Admins, slot locks and rollback. The hosted aggregate catalog digest was `66e7cc3e59edced1ac3821722e90a272a0a5284220b37f8c6e88bc3605a85e5a`.

The Phase 14 M3 reference built from checked-in M1–M3 was read with the exact Phase 15 SQL and UTF-8 canonicalization. Digest `bb7c95540e32765bbc652d0aaea2b37fc8af0690557e02a9bda588fa3a8ff9ba`. It has 25 relations, 255 columns, 151 constraints, 74 indexes and 21 sequences. The reference lacks `_prisma_migrations`, which is included in the hosted catalog query. The Phase 14 comparison separately verified 13 pairs of equivalent CHECK definitions in PostgreSQL deparse output. Neither fact establishes that every Phase 15 catalog entry matches. Do not pin the hosted digest until per-object comparison explains the whole difference.

Run the existing hosted wrapper with `-CatalogDiagnostics` to get only object identifiers and per-entry digests alongside the aggregate. Compare against `node backend/scripts/phase15-local-catalog-reference.js` on the already stopped Phase 14 cluster. Review ledger structure independently and require exact or previously proven narrow CHECK equivalences. Additional routine, trigger, policy, index or column differences block approval.

## Maintenance review order

1. Pause writers and record the UTC pause time. Require a protected backup whose snapshot begins after the pause. Match project, archive and TOC hashes, then independently restore that exact archive on a guarded disposable target. A successful dump or TOC read does not certify restore. Phase 14 verified only the application public schema. If the write pause is broken, re-establish freshness.
2. Re-run the guarded hosted preflight with independently pinned catalog review and revalidate the exact 493-row manifest. The existing cleanup SQL remains blocked until separate approval of the exact bytes and the maintenance evidence. Its scope checks still run inside the cleanup transaction.
3. Use the Phase 14.6 release candidate and its 13-file verifier. Deploy 10 successor migrations via Prisma 7.10.1 after approving the exact M2 exception and hosted command. Preserve the complete three existing ledger rows and require ten finished exact-pin successor rows.
4. Review hosted Owner conversion separately for 298, 299 and 639 with current approval provenance, account eligibility and atomic stale-session revocation. Retain 1071 and 1072 as CUSTOMER. The isolated conversion script is evidence, and its target guard excludes hosted use.
5. Verify 27 application models and tables, both Admin accounts, Owner roles, constraints, and least-privilege runtime access. Keep gates off until readiness is verified, and follow the gate order in Phase 14.6.
6. Stop before COMMIT on any cleanup mismatch. After a committed stage fails, pause writes, preserve the ledger and evidence, and restore the pinned pre-change archive to a separate verified target before a separately approved recovery cutover.

Artifact hashes and the rehearsed SQL scope are in [Phase 14.4](./PHASE_14_4_REHEARSAL_EVIDENCE.md). Release candidate inventory, gate order and exception scope are in [Phase 14.6](./PHASE_14_6_RELEASE_CANDIDATE.md). The final hosted write command is held pending catalog attestation, backup freshness and exact package approval.

## Final catalog comparison

The operator's hosted diagnostics JSON was read from the protected vault. All 526 application entries match the independently replayed M3 reference exactly. No application entries were missing or additional, and no paired fingerprints differed. The 11 entries absent from the clean SQL replay are the Prisma ledger relation, eight columns, primary key and backing index. All 11 match the existing verified archive restore using the identical query and canonicalization. This comparison includes column positions, constraint expressions, index definitions, sequence properties and relation attributes. No CHECK equivalence override was needed for this comparison. The earlier 13-pair comparison used different source evidence and remains historical.

The independently reviewed before-state digest is pinned in [phase15-catalog-attestation.json](./phase15-catalog-attestation.json), SHA-256 `1805474c720acc6e7e7d65af878e6488913ff64e26c816b07839703ce472bfd8`. The final operator preflight must use these exact bytes and confirm the same catalog. Approval remains false.

The maintenance backup wrapper parses under Windows PowerShell 5.1 and rejects a future write-pause timestamp before file access or connection. It reuses the guarded native backup runner with a fixed target and fresh uniquely named files. Record the actual UTC write-pause time, verify vault ACL and encryption, and obtain the native backup approval before invocation. Maintain the freeze continuously, pinpoint the new archive from the emitted SHA-256, independently restore that archive into a guarded disposable target, and rerun the attested preflight while writes remain paused. The wrapper emits RESTORE_VERIFICATION_REQUIRED and cannot establish freshness alone. Hosted deployment remains blocked until current backup/restore evidence and explicit package approval are recorded.

## Maintenance archive verification

The exact evidence JSON identifies sanCauLong/postgres and reports NONE for database writes. The operator recorded write pause at 2026-11-28T05:40:32Z and backup start at 2026-11-28T05:40:33.9441933Z. Evidence was created at 2026-11-28T05:41:18.0909189Z. Archive SHA-256: `b7ee5a9bcce5b787e70ff7358b70de97376d53d36d47b247628d5d535049f10e`. The original backup tool deletes its transient TOC. Reproducing its Windows PowerShell 5.1 UTF-8/BOM and no-newline serialization gave the pinned TOC digest `7c5985767dcb4c14948ea60a1986594ae5bfe6b7aa6edd23ca86fabb22d8a42f`.

The archive restored into stopped, isolated `booking-phase15-restore-758d5050c9cc490db60077be53e80f29`, bound only to loopback 55435 during restore. Public tables, M1–M3, both Admins, slot-lock structure and consistency, and the 493-ID scope assertions passed. The first scope invocation hit SQLSTATE 42704. The verified rerun passed on the existing restore, and the runner now passes the SQL to psql as a file to preserve quoted identifiers. No cleanup DELETE ran. Catalog comparison was exact for 524/537 entries. The other 13 matched individually after projecting only the previously reviewed varchar-array casts. The hosted attestation digest stays unchanged.

The local fingerprint artifact is `phase15-maintenance-restore-fingerprint.json`, SHA-256 `e5d11f79f063b84e98389879117699dd0ed9db84b3dce24577d1eeaa6a4d15f3`. It contains only digests and counts for all 26 public tables including preserved accounts/reference data and the full ledger, and digests for 21 sequence last_value/is_called pairs. The hosted wrapper's DataFingerprint mode compares those 47 items after attested preflight, fails closed on missing sequence reads or any discrepancy, and never grants privileges. Keep the write pause continuous through verification and execution. Operator confirmation of continuous freeze and a matching current hosted result are both still required. The final mutation package remains unapproved.

### Fingerprint permission diagnostics

The operator's first DataFingerprint run returned SQLSTATE 42501 from runner SHA-256 `61e47d17c51881abcf9d079dd86fb3e2fcec62aabb360c51e089f641f43c69c5`. That response did not identify a statement or object. The earlier SELECT evidence covered tables and did not establish sequence SELECT. The fingerprint scanner now checks effective schema USAGE and table/sequence SELECT for all 47 objects in one catalog query while the read-only snapshot is active. If a privilege is missing, the response identifies every affected object, its expected statement and missing privilege, with no content fingerprints. An unexpected server-side 42501 is labeled with the exact statement and object, and its privilege cause remains unknown until verified.

If the findings confirm only missing sequence SELECT, propose a temporary, explicitly enumerated sequence SELECT grant to `production_auditor` for the confirmed identifiers. Apply and later remove only grants introduced by the approved change. Never grant sequence USAGE, UPDATE, ownership, grant option or schema-wide privileges. Keep the write freeze and rerun the complete attested comparison. No hosted grant, connection or backup operation was performed for this diagnostic update. Targeted tests passed 7/7, and the read-only local restore comparison reproduced all 47 existing fingerprints.

### Operator review — temporary sequence SELECT

Hosted diagnostics confirmed that all 21 public sequences lack SELECT. Table SELECT and schema USAGE are present. The only proposed ACL delta is a direct, non-grantable SELECT edge from postgres to production_auditor on the exact 21 sequence names pinned in the restore fingerprint. No application or managed schema, PUBLIC grant or default privilege is included.

The operator wrapper pins the direct TLS endpoint and both roles. Before granting it verifies the exact 21 names and postgres ownership and grant authority, then captures effective rights, object OIDs and normalized ACL entries. The wrapper stops if another owner is observed or any auditor sequence privilege is already present. During the write freeze, also suspend unrelated role, schema and ACL changes. The advisory lock serializes invocations of this tool only.

Grant and audit are separate sessions. Before the grant commits, save baseline and temporary ACL states to the already protected vault as `phase15-sequence-select.pending.json`. Run the existing attested DataFingerprint wrapper and then revoke in a finally block with the same grantor and RESTRICT, even if the preflight reports an error or times out. After revoke, match the complete effective ACL and grant edges against the original snapshot and retain a restored receipt. PostgreSQL may materialize a NULL catalog ACL into explicit default entries, so restoration is checked by privilege and grant-edge equality and the raw representation change is reported separately.

If the operator process or machine is interrupted, keep the freeze, do not start a new grant, and reuse the same wrapper with the recovery approval token `I_APPROVE_PHASE15_SEQUENCE_SELECT_RECOVERY`. Recovery authenticates the same actor and checks the pending journal. It revokes only if the current state matches the recorded granted snapshot. If the original effective ACL is already present, it verifies and records that outcome. Any other drift blocks recovery for targeted review. Never delete the pending journal to force a retry.

Release review remains blocked until the wrapper prints both ACL restoration PASS and MATCH_47 while the freeze is continuous. The maintenance archive stays pinned at `b7ee5a9bcce5b787e70ff7358b70de97376d53d36d47b247628d5d535049f10e`. No cleanup, migration, role conversion or import is approved by sequence access. The mutation review scope remains the 493-row cleanup SQL SHA-256 `4108870699c4780334856a9d0dcfb5f583d81450c07f6e57ed88bf1de3fd3845`, the ten pinned Prisma 7.10.1 successor migrations in the 13-file inventory, and the three eligible Owner conversions with their provenance and session revocation. The hosted Owner conversion still requires its own reviewed target-controlled artifact. Use the verification, gate order and recovery conditions above. Targeted offline tests for this procedure passed 11/11. No ACL command ran on hosted.

## Final operator approval candidate

Operator evidence on sanCauLong, project `bbjziuzimhvqqxzmsenq`, database `postgres`: all 16 predicates PASS, catalog PINNED_MATCH (537/537), M3 ledger with exact M2 checksum pair, 493 IDs in 18 tables with no differences, 35 valid FKs with zero scope/action discrepancies, two Admins, slot-lock checks and ROLLBACK PASS. Maintenance comparison MATCH_47 covers 26 tables and 21 sequences. ACL restoration PASS for all 21 sequences, with zero materialized default ACLs. The result remained approvedForHosted=false.

The pinned archive is restore-verified and matched the audited hosted state. Freshness for execution requires the owner to explicitly attest a continuous write freeze from **2026-11-28 05:40:32 UTC** through the runner and runtime checks. Any interruption voids this candidate's freshness. Do not authorize a rerun on the strength of matching file timestamps.

### Exact approval scope

Approve only the following on `db.bbjziuzimhvqqxzmsenq.supabase.co:5432/postgres` using the verified direct TLS connection:

1. Transactional deletion of 493 manifest IDs: 18 facilities, 34 courts, 58 bookings, 161 booking slots, 75 locks, 37 payment proofs, 9 refunds, 32 facility images, 16 price rules, 22 facility amenities, 15 bank accounts and 16 cancellation policies. All other scopes in the 18-table manifest are zero. No external storage deletion.
2. The ten pending migrations, M4–M9, M9 hardening, Terms foundation, exclusive roles and OwnerProfile provenance, through Prisma 7.10.1. Permit only the independently attested M2 checksum pair on this project. Preserve the complete three historical ledger rows.
3. Convert 298/request 135, 299/request 261 and 639/request 262 from CUSTOMER to OWNER and atomically revoke existing unrevoked sessions for these users. Preserve credential fields and OwnerProfiles. User 1071/request 481 and 1072/request 482 remain CUSTOMER. Admins 297 and 1074 remain ACTIVE. The runner derives this SQL from the pinned isolated source by replacing its exact local identity predicate with the pinned hosted identity predicate. The business assertions and DML are unchanged.

The 50-facility/173-court import, storage changes, ACL changes and feature-gate activation are outside this approval.

| Artifact | SHA-256 |
|---|---|
| `phase15-hosted-release.js` | `0b49217d288263aa77033e3cba5c75d4913136a5c1ccd5dc605ae0f4d867eefe` |
| `run-phase15-hosted-release.ps1` | `49d6d23be405627e4eabe90ab973056bc256bd38965f857bd1e4c5166c99a2ea` |
| `phase13-cleanup.draft.json` | `91489a66ff4a268c88ddf766a9199fded15b161e0b48ba40d051289b1f28dca1` |
| `phase14-cleanup.commit.sql` | `4108870699c4780334856a9d0dcfb5f583d81450c07f6e57ed88bf1de3fd3845` |
| Owner SQL source | `b560b17a3b006bafc49bb955f05cd73d359870723f104dd11bef993824d54125` |
| Catalog attestation | `1805474c720acc6e7e7d65af878e6488913ff64e26c816b07839703ce472bfd8` |
| Restore fingerprint | `e5d11f79f063b84e98389879117699dd0ed9db84b3dce24577d1eeaa6a4d15f3` |
| Maintenance archive | `b7ee5a9bcce5b787e70ff7358b70de97376d53d36d47b247628d5d535049f10e` |

Migration file pins and exact order: the existing 13-dir package validated by `verifyPhase14Package`; export the original source pins via `node backend/scripts/inspect-phase11b-successor.js`. The runner rechecks those bytes immediately before deployment and uses a pinned schema and CA. The approval token is `I_APPROVE_SANCAULONG_PHASE15_CLEANUP_493_MIGRATIONS_10_OWNERS_3`; the owner separately confirms `CONTINUOUS_FREEZE_FROM_2026_11_28_054032Z`.

### Execution and verification

After approval, run the PowerShell release wrapper with both tokens. It asks for the postgres credential, verifies target/TLS and verifies the Prisma CLI connection via a fixed read-only query. It redoes attestation and 47 fingerprints in a read-only snapshot, then locks the 26 public tables in a new transaction before checking catalog, ledger, 47 fingerprints, 18 scoped ID sets, 35 FK relationships and sequence privilege restoration immediately before DELETE. The cleanup SQL checks the exact graph, per-table counts, trigger state and slot integrity. Before commit, the expected 18 scoped tables must be empty and all other table and sequence fingerprints must match.

Prisma then applies the ten pinned pending migrations. The runner verifies the exact 13-row ledger, original row digests, exact 27 models/tables, the PK and unique lock index, six successor CHECK constraints and three triggers before the Owner step. It verifies eligible provenance and status inside the Owner transaction and verifies roles, Admins and session revocation after commit. The runner leaves the write freeze and all feature gates in place.

Before serving application traffic, verify the dedicated runtime role on hosted with TLS verify-full, no ownership/membership escalation, DDL or grant options, and only necessary schema USAGE, application table DML and sequence usage for ID allocation. The privileged postgres credential and production_auditor are prohibited for application traffic. Load secrets only into backend environment. Verify API health/readiness, Admin access, Owner portal and scoped Customer smoke in restricted localhost. After verification and separate gate approval, proceed in order: EXCLUSIVE_ROLES_SCHEMA_VERIFIED, BOOKING_TERMS_V2_SCHEMA_VERIFIED, BOOKING_TERMS_V2_ENABLED, then RECURRING_V3_DIRECT_ENABLED after recurring smoke. API-only catalog stays out of this release until the separately approved import is publicly verified.

The vault journal `phase15-final-hosted-execution.jsonl` is created exclusively and fsynced at stage boundaries. A failed pre-commit assertion rolls back its transaction. If connection loss leaves COMMIT uncertain, verify actual scoped counts, ledger and roles read-only before deciding anything. Do not erase the journal, blindly rerun, or use migrate resolve to hide partial execution. If cleanup committed, Prisma partially applied, or the Owner stage committed before a later failure, keep traffic paused and gates off. Preserve evidence and verify the pinned pre-change backup restored into a separate target before any separately approved recovery cutover. The backup covers public application schema and data, independently of managed Supabase schemas and storage.

Offline validation: three focused regression tests passed, Windows PowerShell syntax passed, and the actual pinned directory verified at 13 migrations, 27 models and cleanup scope 493. This runner has not executed hosted writes.

### Operator execution receipt — Phase 16 handoff

The operator reported successful hosted execution on project `bbjziuzimhvqqxzmsenq`: connect-and-pin-target PASS, prepare-prisma PASS, attested-maintenance-snapshot PASS, cleanup COMMITTED, prisma-migrate-deploy PASS, owner-conversion PASS and runtime-verification-required KEEP_WRITERS_PAUSED_AND_FEATURE_GATES_OFF. Preserve the hosted execution journal. Do not rerun the release command. The independent post-deployment read-only audit and the runtime check are tracked in [Phase 16](./PHASE_16_HOSTED_RUNTIME_AND_IMPORT.md).
