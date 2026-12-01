# Guarded Booking V3 staging rehearsal (3 to 7)

This runbook prepares an isolated staging rehearsal only. It must never target
production project `bbjziuzimhvqqxzmsenq` or local `booking_v3_demo`.

## Required evidence

Before any write approval, obtain and review:

1. Encrypted production backup containing schema, data, migration history,
   functions, triggers, sequences, and constraints.
2. Backup SHA-256 and successful `pg_restore --list` evidence.
3. A successful restore into a staging project whose identity differs from
   production.
4. Restore evidence JSON with `version: 1`, `status: PASS`, exact production and
   staging project refs, all inclusion flags, `restore_verified: true`,
   `identity_isolated: true`, and matching backup/restore SHA-256.
5. A migration-3 baseline catalog manifest produced from the approved restored
   database. Its whole-file SHA-256 is supplied separately; manual edits invalidate it.

No evidence file contains a database password or connection URL.

## Creating the trusted migration-3 reference

The expected catalog must come from a new, empty, isolated PostgreSQL reference,
never from production or the staging restore being audited. Configure the
`REFERENCE_M3_*` identity pins and an exact repository commit. The reference
project ref must differ from production `bbjziuzimhvqqxzmsenq` and the existing
staging project `pqdqhfohvoqgwhtznjdw`; only the direct
`db.<project-ref>.supabase.co` endpoint is accepted. Poolers and local
`booking_v3_demo` are rejected.

Before generation, an independent reviewer records the exact Git commit,
dirty/untracked paths, SHA-256 of the generator, PowerShell wrapper, shared
safety utility and preflight verifier, plus exact migration SQL checksums 1-3.
The private provenance approval uses declaration
`I_REVIEWED_REFERENCE_GENERATOR_SOURCE_PROVENANCE`; any later source, migration,
Git or dirty-worktree drift blocks generation.

Run the independent read-only reference preflight first:

```powershell
Set-Location 'C:\path\to\project\backend'
.\scripts\run-migration-3-reference-preflight.ps1
```

It requires reviewed PostgreSQL-major and extension evidence, verified TLS
hostname, an empty `public` schema, no `_prisma_migrations`, and no business
data. It uses `REPEATABLE READ READ ONLY`, short timeouts and explicit rollback.
Its exclusive PASS artifact is valid for at most five minutes.

A separately
approved run may use:

```powershell
Set-Location 'C:\path\to\project\backend'
.\scripts\run-migration-3-reference-generation.ps1 `
  -Approval 'I_APPROVE_CREATE_EMPTY_MIGRATION_3_REFERENCE'
```

The generator first proves that `public` contains zero base tables, applies only
migrations 1, 2 and 3, proves all 25 application tables are empty, and exports a
canonical catalog. It never labels its own output trusted: the result is
`PREPARED_UNREVIEWED`. Output is created exclusively; an existing destination
or an output-path race blocks without overwriting prior evidence.

An independent reviewer compares the repository commit, three migration
checksums, table/catalog inventory, PostgreSQL major version and extensions.
Only then may a private copy of
`scripts/migration-3-baseline.approval.template.json` be completed with status
`APPROVED` and declaration
`I_REVIEWED_AND_APPROVE_THIS_MIGRATION_3_BASELINE`. The generator must not write
that approval file. The approval also pins the reviewed source-provenance file
SHA-256.

If a Supabase organization already uses its two active Free projects for
production and staging, do not repurpose either project. Use a separately
approved additional project/organization or prepare distinct local/Docker
reference tooling that pins the same PostgreSQL major and extensions, rejects
`booking_v3_demo`, and preserves all provenance and empty-schema checks. The
current generator has no automatic local fallback.

## Production native backup readiness

The source backup uses PostgreSQL 17 native tools and custom format. The
operator must provide the exact production identity pins, verified CA, direct
host, `postgres` backup actor, tool paths, and new output/evidence paths. The
archive destination must be an operator-controlled encrypted volume (BitLocker
or independently equivalent encrypted storage) and the operator must provide
the exact encrypted-storage declaration. The wrapper never claims encryption
from a filename or archive format.

The prepared wrapper is `scripts/run-production-native-backup.ps1`. It requires
a separate one-shot approval, uses `sslmode=verify-full`, prompts securely for
the database password, creates a custom-format archive, validates it with
`pg_restore --list`, records SHA-256 and tool versions, and cleans credential
environment variables. Its evidence deliberately records
`restore_rehearsal_verified=false`; backup creation alone is not restore proof.

Restore rehearsal remains separately approved and must target a newly created,
disposable database whose project/host/database fingerprint differs from
production, existing staging, and `booking_v3_demo`. Before restore, prove the
target is empty and explicitly marked `DISPOSABLE_ISOLATED_RESTORE_ONLY`.
Restore with `--no-owner --no-privileges --exit-on-error`; afterwards compare
migrations, schema catalog, non-PII counts and source/restore backup SHA. Never
restore into any of the three protected environments.

On the inspected Windows workstation, PostgreSQL client tools 17.11 are
available under `C:\Program Files\PostgreSQL\17\bin`. Docker CLI and Supabase
CLI are not available. Native PostgreSQL 17 includes `pg_stat_statements`,
`pgcrypto`, `plpgsql`, and `uuid-ossp`, but not `supabase_vault`; therefore it
does not currently satisfy the exact reviewed production extension set. Local
reference generation remains blocked and the Supabase-only generator is not
given a local fallback.

Canonical catalog rows are sorted by `kind,name` and cover columns (type, UDT,
nullability, length, numeric precision/scale, datetime precision and default),
constraints (type and `pg_get_constraintdef`), and indexes (`indexdef`). Dynamic
PostgreSQL OIDs are excluded.

## Read-only preflight

Set the non-secret `STAGING_37_*` identity, CA, manifest path/hash variables.
Then run the wrapper in a user-controlled PowerShell and enter the staging
migration-role password at the secure prompt:

```powershell
Set-Location 'C:\path\to\project\backend'
.\scripts\run-staging-3-to-7.ps1 -Mode Preflight
```

The verifier uses `REPEATABLE READ READ ONLY`, short timeouts, exact migration
checksums, exact catalog fingerprint, prerequisite guards, invariant checks,
and explicit `ROLLBACK`. A rollback failure is BLOCKED.

## Separately approved rehearsal

Only after backup/restore and a fresh preflight PASS, set paths to the reviewed
backup evidence and preflight artifact. A new approval is required:

```powershell
Set-Location 'C:\path\to\project\backend'
.\scripts\run-staging-3-to-7.ps1 -Mode Apply -Approval 'I_APPROVE_ONE_STAGING_3_TO_7_REHEARSAL'
```

The coordinator exposes migrations in exact order 4, 5, 6, 7. Each step gets a
separate Prisma migration directory and is reconciled before the next step.
Failure or ambiguous process outcome is `RESULT_UNKNOWN`: stop, preserve the
artifact, and perform read-only reconciliation. Never retry automatically and
never use `migrate resolve` or delete migration history to force progress.

After step 7, the post-verifier requires seven exact checksums, 26 application
tables, Booking V3 Direct constraints/indexes, reconciliation function/trigger,
legacy V1/V2/VietQR invariants, and unchanged inventory counts as reviewed.

## Recovery

There are no down migrations. If a committed step is unsafe, keep writes
disabled, preserve evidence, and restore the verified backup under a separate
recovery approval. Application rollback is allowed only after compatibility is
proved. Production migration and production runtime cutover are separate tasks.
