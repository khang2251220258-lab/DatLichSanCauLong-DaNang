# Phase 12.2 local website UAT

Use a non-transcribed Windows PowerShell terminal so that the generated browser login credentials appear only in the operator's terminal. The launcher requires separate operator authorization for cluster initialization, the pinned SQL replay, synthetic seeding and startup. Confirm the existing `E:\BOOKING_REHEARSAL` parent is operator-controlled and access-restricted. PostgreSQL 17.11 and existing backend/frontend dependencies are required.

```powershell
Set-Location -LiteralPath 'C:\path\to\project'
$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
node .\backend\scripts\run-phase12-local-uat.js I_APPROVE_PHASE12_LOCAL_PROVISION_SEED_START 'E:\BOOKING_REHEARSAL' $pgBin
```

Wait for `UAT READY`. The launcher prints five role/email/password lines after both listeners respond. Use the Customer, Owner and Admin login links from the website. Credentials are generated for this run, and only password hashes are saved to the synthetic database. Keep the terminal open while testing.

- Frontend: `http://127.0.0.1:5183/`
- Backend: `http://127.0.0.1:3300/api/v1`
- Health: `http://127.0.0.1:3300/api/v1/health`
- Readiness: `http://127.0.0.1:3300/api/v1/ready`

```powershell
Invoke-RestMethod 'http://127.0.0.1:3300/api/v1/health'
Invoke-RestMethod 'http://127.0.0.1:3300/api/v1/ready'
(Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:5183/').StatusCode
```

Use Ctrl+C in the launcher terminal to stop its backend, frontend and PostgreSQL processes. If the launcher was forcibly closed, use the exact UAT work directory printed by that invocation. Confirm it is a real Phase 12 directory before calling the native stop command.

```powershell
$uat = Get-Item -LiteralPath (Read-Host 'Exact Phase 12 work directory printed by launcher')
if ($uat.FullName -notmatch '^E:\\BOOKING_REHEARSAL\\phase12-uat-[0-9a-f-]{36}$' -or
    $uat.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected Phase 12 work directory' }
$data = Get-Item -LiteralPath (Join-Path $uat.FullName 'data')
if ($data.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected Phase 12 data directory' }
& 'C:\Program Files\PostgreSQL\17\bin\pg_ctl.exe' -D $data.FullName -w -m fast stop
```

Each invocation provisions a new SCRAM-authenticated loopback cluster on port 55433 with a fresh password. It applies the pinned SQL from M1 through the final successor candidate only to the new empty database. This is a local SQL replay. Prisma migration commands and production deploy do not use this database or change any existing ledger. The generated Prisma Client is isolated from the repository client. The backend runs exclusive roles and TERMS_V2 recurring Direct with no hosted service configuration loaded. The two separate Owner facilities are synthetic booking fixtures. Catalog entries stay preview-only and local UAT ignores the historical ID cutover. The original catalog and images stay in place.

## Phase 12.4.1B — Resume the existing cluster

The resume runner pins the existing Phase 12 root, PostgreSQL 17.11, the local role and database, listener and successor constraints. It starts existing services without provisioning or seeding. Backend and frontend each run in a separate foreground terminal. Ctrl+C in either terminal stops only its own child. The SQL checkpoint is read-only and rolls back.

### Credential prerequisite

The old launcher generated the existing `phase12_local` PostgreSQL password at runtime, deleted its temporary `initdb` password file and passed the value to its backend child. The five website login passwords are different credentials. No reusable PostgreSQL secret has been verified. Leave the running launcher intact until an approved source for the existing database password is available and the check below succeeds. A future approved transition stops the legacy launcher once because it owns all three services.

Run the following in a private PowerShell console after receiving the existing password from its approved source. The prompt keeps the password out of shell arguments and history. Use the same helper in each terminal that needs the PostgreSQL password.

```powershell
Set-Location -LiteralPath 'C:\path\to\project'
$uatRoot = 'E:\BOOKING_REHEARSAL\phase12-uat-5e5bc39e-5ad5-4fa8-8cb1-badc3496f2e5'
$approval = 'I_APPROVE_PHASE12_EXISTING_CLUSTER_ONLY'
function Invoke-Uat([string]$Stage) {
    node .\backend\scripts\resume-phase12-local-uat.js $Stage $approval $uatRoot
    if ($LASTEXITCODE -ne 0) { throw "Phase 12 blocked at $Stage" }
}
function Invoke-UatWithPassword([string[]]$Stages) {
    $secret = Read-Host 'Existing phase12_local PostgreSQL password' -AsSecureString
    $pointer = [IntPtr]::Zero
    try {
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        $env:PHASE12_PG_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        foreach ($stage in $Stages) { Invoke-Uat $stage }
    } finally {
        Remove-Item Env:PHASE12_PG_PASSWORD -ErrorAction SilentlyContinue
        if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        $secret.Dispose()
    }
}
Invoke-UatWithPassword @('check')
```

After `PHASE12 check PASS` and explicit transition approval, press Ctrl+C **once in the original launcher terminal**. Wait for it to stop and for 55433, 3300 and 5183 to be free. Keep all files in the existing root. In the prepared PowerShell console run:

```powershell
if (Get-NetTCPConnection -State Listen | Where-Object LocalPort -in 3300,5183,55433) {
    throw 'A Phase 12 port is still in use.'
}
Invoke-UatWithPassword @('start-db','apply','backend')
```

The backend command stays in the foreground. In a second PowerShell console, use the same definitions for `$uatRoot`, `$approval` and `Invoke-Uat` and run `Invoke-Uat frontend`. Check the existing HTTP health and readiness URLs and then use the real Customer session. `apply` backs up and replaces only the approved booking service if both source hashes match.

To restart just the backend, press Ctrl+C in the backend console, then run `Invoke-UatWithPassword @('backend')` there. To roll back the booking fix, stop only that backend and run `Invoke-UatWithPassword @('rollback','backend')`. The rollback checks the backup and currently applied file hashes. Restart frontend independently with Ctrl+C in its console followed by `Invoke-Uat frontend`.

To stop the complete resumed environment, stop both foreground apps, then run `Invoke-UatWithPassword @('stop-db')`. The runner requires both application ports to be free and validates the authenticated DB before PostgreSQL shutdown. Preserve the original UAT directory, accounts, bookings and slot locks.

## Phase 12.4.1C — Persistent UAT

Use this workflow for the new persistent cluster. The root is `E:\BOOKING_REHEARSAL\phase12-uat-4f78bdfa-2bf6-4a69-b1eb-68793918afb4`. Retain the original UAT directory and evidence. Both sessions use ports 55433, 3300 and 5183, so the operator must authorize and stop the original launcher in its own console before initial setup. Do not rely on the old cluster as a runnable rollback unless its existing credential is separately available.

Prepare a random 64-character lowercase hexadecimal PostgreSQL password in the operator's password manager. Use the same secret each day. Use a private PowerShell console and verify restricted ACLs and encryption on `E:\BOOKING_REHEARSAL` before setup. The runner uses a password file under the new root only during `initdb` and removes it in its finally block. If setup is forcibly interrupted, treat the directory as restricted evidence and check for that file before any reuse. No database password is printed. Website login passwords are generated independently and printed once when setup completes.

Use these definitions in each new PowerShell console:

```powershell
Set-Location -LiteralPath 'C:\path\to\project'
$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
$uatRoot = 'E:\BOOKING_REHEARSAL\phase12-uat-4f78bdfa-2bf6-4a69-b1eb-68793918afb4'
$approval = 'I_APPROVE_PHASE12_PERSISTENT_RUNTIME'
function Invoke-PersistentUat([string[]]$Stages) {
    if ($Stages.Count -eq 1 -and $Stages[0] -eq 'frontend') {
        node .\backend\scripts\resume-phase12-local-uat.js frontend $approval $uatRoot
        if ($LASTEXITCODE -ne 0) { throw 'Phase 12 frontend failed' }
        return
    }
    $secret = Read-Host 'Persistent phase12_local PostgreSQL password' -AsSecureString
    $pointer = [IntPtr]::Zero
    try {
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        $env:PHASE12_PG_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        foreach ($stage in $Stages) {
            if ($stage -eq 'setup') {
                node .\backend\scripts\run-phase12-local-uat.js I_APPROVE_PHASE12_PERSISTENT_SETUP_ONCE 'E:\BOOKING_REHEARSAL' $pgBin
            } else {
                node .\backend\scripts\resume-phase12-local-uat.js $stage $approval $uatRoot
            }
            if ($LASTEXITCODE -ne 0) { throw "Phase 12 blocked at $stage" }
        }
    } finally {
        Remove-Item Env:PHASE12_PG_PASSWORD -ErrorAction SilentlyContinue
        if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        $secret.Dispose()
    }
}
```

**One-time setup, after approval:** Ctrl+C in the original launcher console. Wait for clean shutdown. In a prepared console, run:

```powershell
if (Test-Path -LiteralPath $uatRoot) { throw 'Persistent UAT root already exists. Preserve it and review.' }
if (Get-NetTCPConnection -State Listen | Where-Object LocalPort -in 3300,5183,55433) { throw 'A UAT port is occupied.' }
Invoke-PersistentUat @('setup')
```

Setup creates the new directory exclusively, snapshots current backend source and dependencies, generates the isolated Prisma Client, replays the pinned local SQL chain and inserts the existing synthetic fixture design once. It then shuts down PostgreSQL and creates the completion marker. A partially prepared directory blocks both repeat setup and runtime start. Preserve it for diagnosis.

**Daily startup:** In console 1 run `Invoke-PersistentUat @('start-db','backend')`. In console 2 run `Invoke-PersistentUat @('frontend')`. If PostgreSQL is already running, use only the backend stage. Check health and readiness and open `http://127.0.0.1:5183/`. Use one of the five generated website logins.

**Restart backend independently:** Ctrl+C in console 1 while the backend is running, then `Invoke-PersistentUat @('backend')`. Backend runs from `$uatRoot\backend\src`. Any future reviewed source update must be copied to the matching path in that isolated workspace while backend is stopped. Keep a copy of previously working source outside that workspace before synchronizing a later update.

**Shutdown and rollback:** Ctrl+C in each application console, then `Invoke-PersistentUat @('stop-db')`. Leave both UAT directories in place. To roll back a later application update, restore the saved application source while backend is stopped and start only backend. Preserve the database and its records. To abandon the transition, stop the persistent environment and preserve its evidence. The old runtime still requires its original credential to restart.

After the approved setup, verify health and readiness and sign in with a real Customer. Use the existing Phase 12.4 matrix. Create the two-pending scenario only with separately approved booking actions on dedicated synthetic fixtures. Compare requests, occurrences, and locks using read-only checks. Do not close existing blocked cases on the basis of setup or offline test results.
