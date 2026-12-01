# Guarded demo Facility import

This tooling is only for the isolated local `booking_v3_demo` database. It has
no production or rehearsal fallback and does not load credentials from `.env`.

## Offline preparation

- Dataset SHA-256 is pinned to
  `2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08`.
- Copy `demo-facilities-50.approval.template.json` to a private approval file.
- Keep `approved_for_demo_import` false until a separate import approval exists.
- Keep `approved_for_production_import` false.
- A `FULL` plan requires all 50 exact IDs and evidence-backed district values
  for the seven unresolved records. `SUBSET` imports only exact approved IDs.
- Phone and Zalo must both be supplied through process-scoped environment
  variables controlled by the user. They are not stored in this repository.

Run the offline plan from `backend` with explicit input and approval paths:

```powershell
npm.cmd run demo-facilities:plan -- --input ../data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv --approval <private-approval.json>
```

The plan command does not construct a database client.

## Guarded lifecycle

After a separate write approval, the lifecycle is:

1. `demo-facilities:readiness` performs a repeatable-read, read-only identity,
   migration, Owner, inventory-collision, and protected-history check.
2. `demo-facilities:apply` records an immutable intent artifact, acquires the
   dedicated transaction advisory lock, and creates the exact approved graph in
   one serializable transaction. Facilities are created as `DRAFT`; the tool
   never bypasses Admin approval and creates no images.
3. `demo-facilities:verify` performs exact read-only post-verification.
4. `demo-facilities:reconcile` independently classifies a missing/uncertain
   result as `NOT_APPLIED_VERIFIED`, `APPLIED_VERIFIED`, or `RESULT_UNKNOWN`.
   `RESULT_UNKNOWN` is terminal for that run and must never trigger retry.
5. `demo-facilities:cutover` emits a frontend mapping only after every exact
   imported Facility is independently verified `ACTIVE` and public.

The apply and reconciliation commands require an explicit artifact path. Old
intent/result artifacts are never overwritten. No automatic cleanup or broad
rollback exists; an interrupted import is reconciled by exact IDs and graph.

For the failed exact subset-43 run recorded by
`demo_facility_import_e1c84d89-8bdb-49d5-9903-0f6c84ab19db.json`, use only the
dedicated read-only wrapper after offline tooling validation:

```powershell
Set-Location 'C:\path\to\project\backend'
.\scripts\run-demo-facility-reconciliation-readonly.ps1 `
  -ApprovalPath '<ABSOLUTE_PRIVATE_APPROVAL_JSON_PATH>'
```

The wrapper removes stale write confirmations before connection, never invokes
readiness or apply, reuses the existing intent artifact, and cleans credentials
and contact values in `finally`. Reconciliation is repeatable-read/read-only,
validates the protected Facility/Court/Booking graph in the same snapshot, and
deliberately rolls back on both success and failure.

## Frontend cutover

`frontend/src/generated/demoCatalogCutover.json` is fail-safe. Its default has
`verified:false`, so all offline demo cards remain visible. Only records in an
exact dataset-bound mapping with `public_active_verified:true` are hidden from
the offline catalog. API-backed search, filter, pagination, detail, availability,
and Booking remain unchanged.

The generated cutover file must not be replaced merely because rows were
imported as `DRAFT`. Admin approval and the read-only public verifier are both
required first.

## New one-shot subset-43 apply approval

A consumed write approval must never be reused. Make a new private copy of the
approval template and retain the exact subset IDs and hashes. For one separately
approved apply only, set `database_apply_approved` to `true` and set
`database_apply_approval_id` to a new user-approved UUID v4. Do not edit the
checked-in template and do not reuse an approval ID or artifact path.

After offline validation, the user-controlled PowerShell entry point is:

```powershell
Set-Location 'C:\path\to\project\backend'
.\scripts\run-demo-facility-import-once.ps1 `
  -ApprovalPath '<ABSOLUTE_NEW_PRIVATE_APPROVAL_JSON_PATH>' `
  -ApprovalId '<NEW_USER_APPROVED_UUID_V4>' `
  -WriteApproval 'I_APPROVE_ONE_NEW_EXACT_SUBSET_43_DEMO_IMPORT'
```

The wrapper removes stale confirmations, rejects any existing artifact for that
approval ID, runs read-only readiness, grants write variables only immediately
before one apply, and runs exact post-import verification only after apply exits
successfully. The apply command repeats guarded readiness before recording the
new intent. Any nonzero apply result stops with `DO_NOT_RETRY_APPLY`; reconcile
the exact new artifact read-only instead of invoking apply again.

## Exact subset 43 readiness (no write approval)

The selected subset is pinned by
`demo-facilities-subset-43.manifest.json`. Its canonical graph fingerprint is
`152178bdd41f00796beaa8d8cbad97c77570a0667a6ca22fb342ef80c806a4df` and
contains 43 Facilities, 143 Courts, 43 PriceRules, 43 CancellationPolicies and
zero images. The seven unresolved IDs are excluded.

Before running readiness, copy
`demo-facilities-subset-43.approval.template.json` to a private file. A new
approval must explicitly set `approved_for_demo_import`,
`owner_assignment_approved`, and the exact Owner confirmation. Keep
`database_apply_approved`, `admin_activation_approved`, and
`approved_for_production_import` false. Readiness has no database-write
confirmation and cannot invoke apply.

Run the following only in a user-controlled Windows PowerShell after the Owner
and contact approvals exist. Phone, Zalo and the PostgreSQL password are entered
locally and removed in `finally`; do not paste them into chat or save them in the
approval file.

The readiness implementation uses a Prisma-managed `REPEATABLE READ` transaction,
sets that same transaction to `READ ONLY`, and deliberately throws a private
per-call sentinel only after every check succeeds. Prisma therefore ends both
successful and failed readiness checks with `ROLLBACK`; only the exact success
sentinel is converted back into the sanitized readiness result.

```powershell
Set-Location 'C:\path\to\project\backend'
$approvalPath = '<ABSOLUTE_PRIVATE_APPROVAL_JSON_PATH>'
$databasePassword = Read-Host 'booking_v3_demo_runner password' -AsSecureString
$demoPhone = Read-Host 'Controlled demo phone' -AsSecureString
$demoZalo = Read-Host 'Controlled demo Zalo' -AsSecureString
$databaseBstr = $phoneBstr = $zaloBstr = [IntPtr]::Zero
try {
    $databaseBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($databasePassword)
    $phoneBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($demoPhone)
    $zaloBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($demoZalo)
    $plainDatabasePassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($databaseBstr)
    $plainPhone = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($phoneBstr)
    $plainZalo = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($zaloBstr)
    $encodedPassword = [Uri]::EscapeDataString($plainDatabasePassword)

    $env:NODE_ENV = 'development'
    $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:${encodedPassword}@127.0.0.1:5432/booking_v3_demo"
    $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
    $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
    $env:BOOKING_V3_DEMO_CATALOG_PHONE = $plainPhone
    $env:BOOKING_V3_DEMO_CATALOG_ZALO = $plainZalo
    $env:BOOKING_V3_DEMO_CATALOG_CONTACT_CONFIRMATION = 'I_CONTROL_THIS_DEMO_CONTACT'

    npm.cmd run demo-facilities:readiness -- --input '../data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv' --approval $approvalPath
    if ($LASTEXITCODE -ne 0) { throw "READINESS_BLOCKED_EXIT_$LASTEXITCODE" }
} finally {
    'NODE_ENV','BOOKING_V3_DEMO_DATABASE_URL','BOOKING_V3_DEMO_EXPECTED_DATABASE_OID','BOOKING_V3_DEMO_TARGET_FINGERPRINT','BOOKING_V3_DEMO_CATALOG_PHONE','BOOKING_V3_DEMO_CATALOG_ZALO','BOOKING_V3_DEMO_CATALOG_CONTACT_CONFIRMATION' | ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
    $plainDatabasePassword = $plainPhone = $plainZalo = $encodedPassword = $null
    if ($databaseBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($databaseBstr) }
    if ($phoneBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($phoneBstr) }
    if ($zaloBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($zaloBstr) }
    if ($databasePassword) { $databasePassword.Dispose() }
    if ($demoPhone) { $demoPhone.Dispose() }
    if ($demoZalo) { $demoZalo.Dispose() }
}
```
