# Phase 15 — sanCauLong read-only preflight

Target: `bbjziuzimhvqqxzmsenq`, direct `db.bbjziuzimhvqqxzmsenq.supabase.co:5432/postgres`, actor `production_auditor`. Wrapper prompts with SecureString, starts a dedicated Node process with an environment allowlist, sends the password over that process's stdin and clears temporary credential buffers. CA verification requires a valid local certificate plus an authorized TLS socket and server-name match. The wrapper accepts no URL override.

The preflight checks the 13-byte-pinned migration package before connecting. It then reads M1–M3 and the exact hosted M2 checksum, matches all 493 scoped identities, checks FK coverage and actions, validates the two Admin accounts and compares catalog evidence when supplied. It uses REPEATABLE READ READ ONLY with 8-second statement and 2-second lock timeouts and ends with ROLLBACK. Outputs contain aggregate discrepancies, hashes and safe error identifiers.

For catalog PASS supply `-ReviewPath` and `-ReviewSha256` together. The review document must use purpose `SANCAULONG_PHASE14_CATALOG_REVIEW`, the exact project and two M2 hashes, `approvedForHosted: false`, and an independently reviewed digest in `catalogSha256.before`. An observed hash without independent review is diagnostic evidence only. Exit 0 means the requested offline check or DB preflight passed. Exit 1 is an execution or prerequisite failure. Exit 2 means the completed read-only inspection found a blocker.

The wrapper rechecks integrity of the Phase 14 archive and TOC by the original SHA-256 pins. That result is separate from freshness. Backup suitability remains unverified until the operator matches a protected restore-verified backup to the actual write pause and deployment window. No hosted write command is authorized by any result from this script.

Offline verification: Windows PowerShell wrapper exercised with the pinned 13 files and actual CA, malformed review inputs rejected, multi-discrepancy and ROLLBACK tests passed. No hosted connection was executed in Codex.

## Hosted auditor policy review — proposal pending approval

Operator-provided live evidence for sanCauLong, project `bbjziuzimhvqqxzmsenq`, database `postgres`, actor `production_auditor`: authentication and TLS passed, correct session and safe role attributes were true, all 26 public tables were selectable, and the unsafe-table report was empty (table/column writes, MAINTAIN and RLS criteria). Database CREATE and public schema CREATE were false. Outbound memberships were zero. Effective TEMP was true solely through PUBLIC. Eight login roles depend on PUBLIC TEMP. TEMP is the only identified privilege blocker. No ACL or guard change has been approved.

The existing absolute TEMP check limits what the auditor credential could do outside the preflight transaction. PostgreSQL 17 READ ONLY forbids CREATE, ALTER and DROP; DML can still target temporary tables already present in the session. REPEATABLE READ provides a consistent snapshot. A temporary namespace can take precedence for unqualified relation and type names, even with a search path of only pg_catalog, if the namespace exists. Temporary schemas are not searched for function or operator names. A fresh dedicated connection, explicit namespace checks and qualified application relations address the temporary-object substitution risk. [PostgreSQL 17 SET TRANSACTION](https://www.postgresql.org/docs/17/sql-set-transaction.html) and [search_path rules](https://www.postgresql.org/docs/17/runtime-config-client.html).

Revoking PUBLIC TEMP would change effective privileges for eight login roles. The evidence shows privilege dependence and does not establish whether each role needs temporary objects. Managed workloads and application operations would need compatibility testing. A preflight-only exception preserves the database ACL and confines the additional acceptance to a specific audited execution. It leaves the residual capability to create temporary objects if this credential is used separately in a read-write session.

Proposed minimum exception, subject to joint security and operator approval:

- Scope to Phase 15 only and require exact project, direct endpoint, database, session user/current user and TLS verify-full. Accept TEMP only with evidence that PUBLIC is the sole path. Reject direct TEMP, other grant paths, malformed evidence and unexpected memberships. Preserve attribute, CREATE, table/column privilege, MAINTAIN, RLS, catalog and approval checks.
- Require a fresh, dedicated, non-pooled connection and REPEATABLE READ READ ONLY before reading application data. Assert no session temporary namespace with pg_my_temp_schema() = 0. Qualify application relations and trusted catalog references, keep fixed parameterized queries and existing timeouts, then ROLLBACK and close.
- Review callable functions involved in the fixed query paths, including implicit calls through any views or policies. No caller-supplied SQL or application-defined routine execution. Keep the current RLS block. Review reachable SECURITY DEFINER routines and extensions for side effects and review persistent write paths or ownership outside the application tables independently. The 26-table result alone does not establish that the credential has no write path in every schema.
- Make the exception explicit in sanitized evidence and retain fail-closed tests for direct grants, role drift, a reused or contaminated session and unrelated privilege or catalog mismatches. The result may authorize only the read-only preflight. It cannot authorize cleanup or deployment.

Current action: request written approval of this exact policy scope and residual credential risk. The current Phase 15 runner, wrapper, shared production guards and ACL remain unchanged.

### Security review request

**Decision requested:** approve or deny the Phase 15-only PUBLIC TEMP exception described above for `production_auditor` on `bbjziuzimhvqqxzmsenq/postgres`. The operator approved pursuing this direction subject to security review. This does not authorize implementation or execution.

The decision must cover the residual TEMP capability in a separate read-write session and require evidence that the preflight has no unreviewed persistent write path or reachable executable SECURITY DEFINER risk. Preserve all existing identity, privilege, ledger, catalog, dependency, checksum and execution approvals. The exception grants no authority to mutate hosted data or run cleanup or migrations.

**Review status:** prepared, pending submission to the designated security reviewer. Record the reviewer, decision, review reference and exact approved scope here before implementation. A denied or missing decision keeps the current guard in force.

### Project owner decision

The project owner explicitly approved implementation and offline testing of the Phase 15-only PUBLIC TEMP exception for `production_auditor` on `bbjziuzimhvqqxzmsenq/postgres` under the controls above. The owner accepted the residual TEMP capability in a separate read-write session. This supersedes the earlier pending project decision and remains subject to Codex execution safety approval. The decision does not authorize ACL changes, hosted cleanup, migrations or dataset import.

The Phase 15 runner now has a separate fail-closed path for PUBLIC-only TEMP. It requires the exact direct TLS endpoint, empty session temporary namespace, no effective persistent write ACLs in the checked schemas, relations, columns and sequences, and no executable SECURITY DEFINER routine in a usable schema. The existing table SELECT, RLS, identity, dependency, ledger and independent catalog checks still apply. The wrapper is unchanged. Offline targeted regression passed 9/9, including malformed or missing evidence, wrong host, bad TLS and rollback. Hosted exception, catalog and backup freshness remain unverified and require the operator-run preflight and independent maintenance-window evidence.

### Session rejection diagnostics

The wrapper checks the SHA-256 of the adjacent Node script against the digest returned by that script. The prior hosted rejection did not include a digest or predicate details. A new PHASE15_SESSION_REJECTED response includes sanitized PASS, FAIL or NOT_EVALUATED results and all observed FAIL predicates. When an upstream guard fails, later predicates remain NOT_EVALUATED so the diagnostic preserves the original query barriers. The 26-table hosted report did not test all-schema persistent privileges, executable SECURITY DEFINER routines or the temporary namespace on the preflight connection. Offline fixtures simulate those values. Regression for the diagnostic update passed 5/5, including simultaneous failures and PowerShell execution of the pinned adjacent script.

### PostgreSQL 17.6 pg_settings classification

Operator evidence from the hosted read-only transaction identified only PUBLIC UPDATE on `pg_catalog.pg_settings` (one relation-level and 17 derived column-level findings). The target was PostgreSQL 17.6, with owner `supabase_admin`, no auditor ownership, no options, no triggers, the three normally enabled expected rules, matching internal built-in signatures, PUBLIC non-grantable SELECT and UPDATE, no effective ALTER SYSTEM ACLs for loaded or registered parameters, and successful rollback. The implementation matches [PostgreSQL 17.6 system view source](https://github.com/postgres/postgres/blob/REL_17_6/src/backend/catalog/system_views.sql#L586-L598). Its UPDATE rewrite sets session configuration without altering persistent relations.

The Phase 15 runner rechecks the exact deparsed view and three rules, built-in identities and signatures, effective ACL source, ownership, absence of triggers and absence of ALTER SYSTEM in the same snapshot. Only UPDATE on that verified OID, including the derived column checks, is classified as session configuration. UPDATE on a changed object still blocks. PostgreSQL version drift also prevents matching this classification. Other privileges and objects retain their original checks. The wrapper is unchanged.

Targeted regression passed 9/9. The bound SQL was additionally prepared and executed against local PostgreSQL 17.11 in a read-only transaction, to verify SQL compatibility. This local run does not exercise the hosted-only 17.6 classification. Updated hosted preflight has not run.
