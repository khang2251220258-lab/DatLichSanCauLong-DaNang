# Task 10I-E.71 — Runtime and 50-facility catalog readiness

## Outcome

This task is offline-only. It does not restart the demo server, connect to PostgreSQL, cancel Booking #1, import facilities, or alter historical checkpoints.

The source CSV remains unchanged at SHA-256 `2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08`. It contains 50 synthetic catalog rows and 173 planned Courts. The current evidence-based district result is 43 verified mappings and 7 unresolved rows: `DEMO-FAC-006`, `DEMO-FAC-019`, `DEMO-FAC-020`, `DEMO-FAC-036`, `DEMO-FAC-044`, `DEMO-FAC-046`, and `DEMO-FAC-048`. Unresolved rows remain labelled and cannot enter an approved import.

## UTC guarded restart

`backend/src/config/database.js` and `backend/scripts/booking-v3-demo-safety.js` pin PostgreSQL session option `-c timezone=UTC`. An already-running backend does not receive that source change. In a user-controlled PowerShell window, a later separately approved restart must use the guarded launcher only:

```powershell
Set-Location 'C:\path\to\project\backend'
$demoSecure = Read-Host 'booking_v3_demo_runner password' -AsSecureString
$demoPlain = [System.Net.NetworkCredential]::new('', $demoSecure).Password
$demoEncoded = [Uri]::EscapeDataString($demoPlain)
try {
  $env:NODE_ENV = 'development'
  $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:$demoEncoded@127.0.0.1:5432/booking_v3_demo"
  $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
  $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
  npm.cmd run check:booking-v3:demo
  if ($LASTEXITCODE -ne 0) { throw 'DEMO_PREFLIGHT_FAILED' }
  $env:BOOKING_V3_DEMO_CONFIRM = 'I_APPROVE_BOOKING_V3_DEMO_WRITES'
  $env:BOOKING_V3_DEMO_MANUAL_CONFIRM = 'I_APPROVE_BOOKING_V3_DEMO_MANUAL_SESSION'
  npm.cmd run run:booking-v3:demo
} finally {
  $demoPlain = $null
  Remove-Item Env:BOOKING_V3_DEMO_DATABASE_URL,Env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID,Env:BOOKING_V3_DEMO_TARGET_FINGERPRINT,Env:BOOKING_V3_DEMO_CONFIRM,Env:BOOKING_V3_DEMO_MANUAL_CONFIRM -ErrorAction SilentlyContinue
}
```

The frontend need not restart for this backend-only UTC activation. After restart, run `npm.cmd run verify:booking-v3:demo-booking1-cancellation` from a separately credentialed PowerShell session. That verifier is exact-ID, `REPEATABLE READ READ ONLY`, checks `current_setting('TimeZone') = 'UTC'`, Booking #1, Slots #1/#2, both locks, Owner #3 provenance, events and notifications, and always rolls back.

## Booking #1 business cancellation

Booking #1 is a V3 `DIRECT_OWNER_CONTACT` booking in `PENDING_CONFIRMATION`. The implemented customer contract permits cancellation in this state independently of the confirmed-booking cutoff. Its persisted scheduled start and the two-hour cutoff may already be in the past; this does not authorize SQL repair or Owner confirmation.

The cancellation cannot infer whether the customer transferred a deposit. A later separately approved run must explicitly set exactly one of `NOT_TRANSFERRED` or `TRANSFERRED_UNCONFIRMED`. The prepared runner requires confirmation `CANCEL_EXACT_DIRECT_BOOKING_1_VIA_UI`, writes an intent checkpoint before one UI request, stops on `RESULT_UNKNOWN`, and never retries automatically. It preserves BookingSlots, expects both locks to be released, creates the existing reconciliation/notification records, and expects no Refund. `verify:booking-v3:demo-booking1-post-cancellation` is the guarded read-only post-check for status, zero locks and exact audit evidence.

If the user cannot truthfully declare the transfer state, cancellation is blocked. The safe alternative is to leave Booking #1 unchanged and visibly mark it as historical demo evidence; do not confirm it, rewrite its timestamps, or delete locks directly.

## District evidence

The mapper keeps the original CSV address and records a direct public evidence URL plus the official Resolution 1659 registry URL. It maps only an explicit old/new commune name or an exact-address source that identifies that commune. It does not derive a ward from a road name or former district alone. `DEMO-FAC-020` remains unresolved because the official merge list alone does not prove how former Hòa Thuận Đông maps for that exact address.

The 17 newly resolved exact-address rows use sources pinned in `backend/scripts/demo-facility-district-mapping.js`. Seven insufficiently evidenced rows remain fail-closed. The CSV was not rewritten, so its fingerprint and previous non-import approval remain valid.

## Owner and contact

Prisma permits one Owner User to own multiple Facilities. User #3 is only a candidate until a fresh guarded verifier proves its active CUSTOMER + OWNER capability, OwnerProfile provenance and protected existing graph. No catalog row is assigned in this task.

Contact is process-scoped only: `BOOKING_V3_DEMO_CATALOG_PHONE`, optional `BOOKING_V3_DEMO_CATALOG_ZALO`, and exact confirmation `I_CONTROL_THIS_DEMO_CONTACT`. The dry-run validator accepts only 8–15 digit controlled values, never supplies a default, and its public report exposes only configured/not-configured status. Until this and owner/import approvals pass, all catalog cards remain preview-only and booking is disabled.

## Catalog and import boundary

`/demo-catalog` and `/demo-catalog/:demo_id` render all 50 records offline with search, verified-district filter, nine-row pagination, detail, synthetic price/hours/policy, internal placeholders, source/license attribution, an explicit project-data notice, and a distinct unresolved-address label. It does not claim database import, partnership or real booking availability.

The dry-run produces deterministic dataset/source keys, 50 Facility plans, 173 Court plans, 50 PriceRules, 50 CancellationPolicies, zero FacilityImages, protected existing IDs, collision/post-verification requirements and exact rollback boundaries. Apply remains disabled; production import remains forbidden. Current importable count is zero because seven districts, owner/contact approval, demo import approval and a fresh live inventory collision check are mandatory.

## Maximum three next user actions

1. Separately approve and perform the guarded backend restart, then run the exact read-only Booking #1 cancellation verifier.
2. Declare the truthful deposit-transfer state and separately approve exactly one cancellation run, followed by the guarded post-cancellation verifier; otherwise leave Booking #1 unchanged.
3. Supply evidence for the seven unresolved addresses plus a controlled demo contact and explicit demo-import approval; only then run a fresh dry-run/inventory check before considering import.
