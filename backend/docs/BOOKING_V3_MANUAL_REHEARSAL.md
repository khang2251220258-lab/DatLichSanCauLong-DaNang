# Booking V3 manual rehearsal backend

> Launcher yêu cầu fixture manual Task 09 đã được setup và verifier PASS. Trước khi chạy, cấu hình basename manifest bằng `BOOKING_V3_MANUAL_FIXTURE_MANIFEST=manual_fixture_<uuid>.json`. Xem `docs/BOOKING_V3_MANUAL_FIXTURE.md`; baseline V1/V2 đơn thuần không còn được coi là dữ liệu đăng nhập/demo hợp lệ.

This launcher is only for the isolated local database `booking_v3_rehearsal`.
It does not read `backend/.env`, `DATABASE_URL`, or `DIRECT_URL` as its source.

## Required process-scoped configuration

From `C:\path\to\project\backend` in PowerShell:

```powershell
$securePassword = Read-Host 'Password booking_v3_runner' -AsSecureString
$passwordPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
  $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPtr)
  $encodedPassword = [Uri]::EscapeDataString($plainPassword)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPtr)
  Remove-Variable plainPassword -ErrorAction SilentlyContinue
}

$env:NODE_ENV = 'development'
$env:BOOKING_V3_REHEARSAL_DATABASE_URL = "postgresql://booking_v3_runner:$encodedPassword@127.0.0.1:5432/booking_v3_rehearsal"
$env:BOOKING_V3_REHEARSAL_EXPECTED_HOST = '127.0.0.1'
$env:BOOKING_V3_REHEARSAL_EXPECTED_DATABASE = 'booking_v3_rehearsal'
$env:BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID = '16949'
$env:BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT = node.exe --input-type=module -e "import { rehearsalTargetFingerprint } from './scripts/booking-v3-rehearsal-safety.js'; process.stdout.write(rehearsalTargetFingerprint(process.env.BOOKING_V3_REHEARSAL_DATABASE_URL))"
Remove-Variable encodedPassword -ErrorAction SilentlyContinue
Remove-Variable securePassword -ErrorAction SilentlyContinue
```

Run the read-only preflight first:

```powershell
npm.cmd run check:booking-v3:rehearsal
npm.cmd run verify:booking-v3:direct:pre-migration
npm.cmd run verify:booking-v3:fixtures
```

Before applying `20261030000000_booking_v3_direct_contact`, run only the first
two commands: the general preflight must report six healthy migrations and
`V3_DIRECT_CONTACT_MIGRATION_PENDING`; the dedicated verifier must prove V1/V2
fixture preservation, historical V3 backfill readiness and absence of partial
Direct schema artifacts. It is read-only and must PASS before a separately
approved migration rehearsal.

The controlled migration must be launched through the Node coordinator so the
shared rehearsal advisory lock remains owned across pre-verification, Prisma
`migrate deploy`, and post-verification. Direct invocation of PowerShell
`ApplyV3` is rejected:

```powershell
$env:BOOKING_V3_REHEARSAL_CONFIRM = 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES'
npm.cmd run migrate:booking-v3:direct:rehearsal -- --confirm=I_APPROVE_BOOKING_V3_REHEARSAL_WRITES
```

After the Direct migration, the first and third commands must pass, the schema must be `V3_MIGRATED`, and the migration
count must be 7, including `20261030000000_booking_v3_direct_contact`. Starting the backend permits manual application writes, so it
requires a separate explicit confirmation:

```powershell
$env:BOOKING_V3_REHEARSAL_CONFIRM = 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES'
$env:BOOKING_V3_MANUAL_CONFIRM = 'I_APPROVE_BOOKING_V3_MANUAL_SESSION'
npm.cmd run run:booking-v3:manual
```

The launcher binds the API to `127.0.0.1:3000`, forces Booking V3 Direct Contact only in its
child process, retains an exclusive PostgreSQL advisory lock, and records new
Booking IDs in an untracked `.booking-v3-rehearsal/manual_*.json` manifest.
The child receives `BOOKING_FLOW_VERSION=3`, `BOOKING_V3_FLOW_VARIANT=DIRECT_OWNER_CONTACT`,
and `BOOKING_DIRECT_PENDING_LIMIT=2`; these values are not written to `.env`.
Press Ctrl+C to stop it. It never deletes manual-test records automatically.

The fixture verifier must report dedicated Customer, Owner and Admin IDs before
startup. Admin is only for the implemented review/escalation UI; it cannot
confirm receipt of money on behalf of the Owner. Create bookings through the UI
instead of pre-seeding them so application locking, audit and notification paths
are exercised.

## Inspect and clean up a stopped Chrome session

The session manifest records the exact Booking and AuthSession IDs observed
after the launcher baseline. Login may create AuthSession rows; Direct create
and transitions may create Booking, BookingSlot, CourtSlotLock, Notification
and BookingReconciliationEvent rows. Owner contact edits update the fixture
Facility, so the launcher also snapshots phone/Zalo before startup.

First run the read-only inspector after stopping the backend. It verifies graph
ownership and stores an exact-ID cleanup preview in the local manifest:

```powershell
npm.cmd run inspect:booking-v3:manual-session -- --manifest=manual_<uuid>.json
```

The inspector blocks if it discovers a foreign actor/recipient, PaymentProof,
Refund or Review. If the launcher was
interrupted between heartbeats, the inspector may recover missing Booking or
AuthSession IDs only after proving that every discovered row belongs to the
dedicated fixture graph; it writes those exact IDs to the local manifest. Do not edit the
manifest to bypass a failure. Investigate and prepare a separately reviewed
exact-ID recovery instead.

Only after the preview PASS and separate cleanup approval:

```powershell
$env:BOOKING_V3_REHEARSAL_CONFIRM = 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES'
$env:BOOKING_V3_MANUAL_SESSION_CLEANUP_CONFIRM = 'I_APPROVE_BOOKING_V3_MANUAL_SESSION_CLEANUP'
npm.cmd run cleanup:booking-v3:manual-session -- --manifest=manual_<uuid>.json
Remove-Item Env:BOOKING_V3_MANUAL_SESSION_CLEANUP_CONFIRM -ErrorAction SilentlyContinue
```

Cleanup rechecks identity, migration 7/7, advisory lock, graph ownership and
the exact preview inside a SERIALIZABLE transaction. It removes graph children
before Booking, removes only exact session IDs, restores the original fixture
phone/Zalo, then runs fixture and baseline verifiers. The evidence manifest is
retained on both PASS and FAIL. Fixture cleanup is a later, independently
approved operation and remains blocked while any related Booking exists.

Do not run another manual or integration runner concurrently. Do not remove the
manifest until every recorded exact ID has been reviewed and any separately
approved recovery has completed.

## Read-only Facility lifecycle repair preflight

The rehearsal Facility repair audit is read-only. It reuses the pinned local
identity/fingerprint guard, requires migration history 7/7, opens a
`REPEATABLE READ READ ONLY` transaction, checks Facility IDs 1 and 8 plus every
other Facility against the Admin list contract, and verifies the active manual
fixture baseline fingerprint and preservation snapshot. It never repairs a row
or edits a manifest.

Run it only in the PowerShell window that already contains the independently
verified rehearsal variables:

```powershell
npm.cmd run audit:booking-v3:facility-repair -- --manifest '.booking-v3-rehearsal/manual_fixture_cce1de38-a43e-4a21-b384-05497dd1552a.json'
```

A PASS is evidence for a separately reviewed exact-ID repair plan only. It is
not evidence that a repair has been executed.

## Exact-ID Facility lifecycle repair tool

Facility `1` (`BOOKING_V3_REHEARSAL_V12`) and Facility `8`
(`BOOKING_V3_MANUAL_DEMO`) were synthetic fixtures inserted directly as
`ACTIVE`. They therefore have no observed submit event. The only approved
repair scope is `facilities.submitted_at` for those two exact IDs, using their
existing `reviewed_at` value. The tool records this policy verbatim:

> This is a reconstructed timestamp for synthetic rehearsal fixtures. It does not represent an observed historical facility submission event.

It never substitutes the current time or `created_at`. It preserves every
other Facility field and all Booking, slot, lock, reconciliation, notification,
User and AuthSession records.

The command defaults to PLAN. PLAN rechecks the pinned database identity,
migrations 7/7, the common rehearsal advisory lock, exact row predicates,
Admin Facility contract, preservation snapshot, active manual fixture manifest
and old/projected baseline fingerprints. It does not create a journal or edit a
manifest:

```powershell
npm.cmd run repair:booking-v3:facility:exact-id -- --plan --manifest '.booking-v3-rehearsal/manual_fixture_cce1de38-a43e-4a21-b384-05497dd1552a.json'
```

APPLY exists for a later, separately approved operation. It requires the
general rehearsal write approval plus a dedicated repair approval in both the
process and CLI. Do not infer approval from development mode, a configured URL,
or a successful PLAN. This runbook intentionally does not provide a ready-to-run
APPLY command.

Before a future commit, APPLY writes a private repair journal containing exact
IDs, original/proposed metadata, the preservation snapshot, old/projected
fingerprints, reconstruction policy and affected manifest hash. It then locks
Facilities 1 and 8 in a SERIALIZABLE transaction, rechecks every predicate,
updates exactly one row per ID, and verifies the projected fingerprint and
preservation snapshot before commit. Any pre-commit mismatch rolls back.

The first approved attempt (`91803e0b-446e-452d-a133-67e5adb6ce28`) is retained
as `FAILED_PRE_COMMIT`. PostgreSQL rejected the former unqualified `FOR UPDATE`
because the query also had a nullable `LEFT JOIN users`. The corrected query
uses `FOR UPDATE OF f`: it locks only the two Facility rows while still reading
and validating reviewer identity, role and status. The failed journal must not
be edited or removed.

`reviewed_at` is a PostgreSQL `TIMESTAMPTZ(3)` instant. The repair compares it
as canonical UTC ISO-8601 with exactly millisecond precision and passes a
JavaScript `Date` to node-postgres. It never adds or subtracts seven hours; an
Asia/Ho_Chi_Minh display such as `+07:00` and its corresponding `Z` value must
normalize to the same instant. PLAN now runs the same exact marker, owner,
reviewer relationship, lifecycle and canonical timestamp predicate validator
used by APPLY before a journal can be created.

Offline tests do not prove PostgreSQL row-lock behavior or the current live
timestamp values. After any source change, run a fresh guarded read-only audit
and PLAN. Do not proceed directly from offline tests to APPLY, and do not treat
the earlier write approval as authorization to retry.

PostgreSQL commit and Windows file replacement are not one atomic transaction.
After commit, the tool compare-and-swaps only the active manual fixture
manifest, retains the original as a run-specific backup, and records progress
as `DB_COMMITTED`, `MANIFEST_SYNCHRONIZED`, then `VERIFIED`. The five manual
session manifests are inspected for preservation but are not rewritten. A
crash or mismatch after commit records `RECOVERY_REQUIRED`; it never performs a
blind database rollback or cleanup. Recovery must first classify actual DB and
manifest fingerprints as not applied, manifest sync required, post-verify
required, manifest rollback required, or inconsistent, followed by separate
operator approval.

Post-verification is read-only and requires both repaired timestamps to equal
their existing review timestamps, all Facilities to satisfy the strict Admin
contract, the database and manifest fingerprints to equal the projected value,
and the complete preservation snapshot to remain unchanged. The manual fixture
readiness verifier also rejects an `ACTIVE` Facility with missing submit/review
metadata.

Stop immediately on identity, migration, lock, exact predicate, affected-row,
fingerprint, manifest hash, preservation or post-verification mismatch. Never
run this tool against Supabase or any database other than the pinned local
rehearsal target. A successful repair/post-verification still requires a later
read-only browser retest; it does not itself prove the Admin page renders.
