[CmdletBinding()]
param([int]$Port = 55434, [switch]$Phase15MaintenanceRestore, [string]$Phase16M13Evidence)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($Port -lt 49152 -or $Port -gt 65535) { throw 'PHASE14_PORT_OUT_OF_RANGE' }
$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
$archive = 'C:\path\to\local-backups\phase14-sancaulong\sancaulong-phase14-20261127-224800.dump'
$hash = '30aeba0039805ebfa7a692e56499aab2fdd2da364a11014edd7e149bc2d187e3'
$plan = Join-Path $PSScriptRoot '..\..\docs\plans'
if ($Phase15MaintenanceRestore -and $Phase16M13Evidence) { throw 'RESTORE_MODE_CONFLICT' }
if ($Phase15MaintenanceRestore -or $Phase16M13Evidence) {
    if ($Phase16M13Evidence) {
        $file = Get-Item -LiteralPath $Phase16M13Evidence
        $vault = 'C:\path\to\local-backups\phase14-sancaulong'
        if ($file.DirectoryName -ine $vault -or $file.Name -cnotmatch '^sancaulong-phase16-m13-\d{8}-\d{6}-[a-f0-9]{32}\.evidence\.json$' -or
            ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'PHASE16_M13_EVIDENCE_PATH_REJECTED' }
        $archive = $file.FullName -replace '\.evidence\.json$','.dump'
        $nativeEvidence = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
        $hash = $nativeEvidence.backup_sha256
        $tocPin = $nativeEvidence.toc_sha256
        if ($hash -cnotmatch '^[a-f0-9]{64}$' -or $tocPin -cnotmatch '^[a-f0-9]{64}$' -or
            ((Get-Item -LiteralPath $archive).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'PHASE16_M13_ARCHIVE_PIN_REJECTED'
        }
    } else {
        $archive = 'C:\path\to\local-backups\phase14-sancaulong\sancaulong-phase15-20261128-054033-05257ddcaf4b44f48cc6d05b430a164e.dump'
        $hash = 'b7ee5a9bcce5b787e70ff7358b70de97376d53d36d47b247628d5d535049f10e'
        $tocPin = '7c5985767dcb4c14948ea60a1986594ae5bfe6b7aa6edd23ca86fabb22d8a42f'
    }
    $evidence = Get-Content -Raw -LiteralPath ($archive -replace '\.dump$','.evidence.json') | ConvertFrom-Json
    if ($evidence.status -cne 'PASS' -or $evidence.project_ref -cne 'bbjziuzimhvqqxzmsenq' -or
        $evidence.host -cne 'db.bbjziuzimhvqqxzmsenq.supabase.co' -or $evidence.database -cne 'postgres' -or
        $evidence.database_writes -cne 'NONE' -or $evidence.backup_sha256 -cne $hash -or $evidence.toc_sha256 -cne $tocPin -or
        (Get-FileHash -LiteralPath $archive).Hash.ToLowerInvariant() -cne $hash) { throw 'PHASE15_RESTORE_BACKUP_PIN_MISMATCH' }
    $pinnedList = @(& (Join-Path $pgBin 'pg_restore.exe') --list $archive)
    if ($LASTEXITCODE -ne 0) { throw 'PHASE15_RESTORE_TOC_FAILED' }
    $encoding = New-Object Text.UTF8Encoding($true)
    $digest = [Security.Cryptography.SHA256]::Create()
    try {
        $tocHash = [BitConverter]::ToString($digest.ComputeHash([byte[]]($encoding.GetPreamble() + $encoding.GetBytes(($pinnedList -join ''))))).Replace('-','').ToLowerInvariant()
    } finally { $digest.Dispose() }
    if ($tocHash -cne $tocPin) { throw 'PHASE15_RESTORE_TOC_PIN_MISMATCH' }
} else {
    & (Join-Path $PSScriptRoot 'check-phase14-backup.ps1') -PgBin $pgBin
}
if (@(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).Count) {
    throw 'PHASE14_PORT_IN_USE'
}

$restorePrefix = if ($Phase16M13Evidence) { 'booking-phase16-m13-restore-' }
    elseif ($Phase15MaintenanceRestore) { 'booking-phase15-restore-' } else { 'booking-phase14-' }
$root = Join-Path 'E:\BOOKING_REHEARSAL' ($restorePrefix + [guid]::NewGuid().ToString('N'))
$operator = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
    $operator, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'
)))
[void][System.IO.Directory]::CreateDirectory($root, $acl)
$data = Join-Path $root 'data'
$role = 'phase14_local_' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$password = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$passwordFile = Join-Path $root 'init-password'
$stage = 'init'
$started = $false
$environment = @{}
Get-ChildItem Env:PG* | ForEach-Object { $environment[$_.Name] = $_.Value }

function Invoke-Native([string]$Tool, [string[]]$Arguments) {
    $ErrorActionPreference = 'Continue'
    $output = @(& (Join-Path $pgBin "$Tool.exe") @Arguments 2>&1)
    if ($LASTEXITCODE -ne 0) {
        $safeCodes = @($output | ForEach-Object {
            if ([string]$_ -match '\b(?:ERROR|FATAL):\s+([0-9A-Z]{5}):') { $Matches[1] }
        } | Select-Object -Unique)
        $safeAssertions = @($output | ForEach-Object {
            if ([string]$_ -cmatch '\bERROR:\s+P0001:\s+(PHASE14_[A-Z0-9_]+|ADMIN_DRIFT|FK_DELETE_ACTION_DRIFT|USER_TRIGGER_REVIEW_REQUIRED|SLOT_LOCK_DRIFT|(?:SCOPE_DRIFT|ROW_COUNT)_[a-z_]+)\s*$') { $Matches[1] }
        } | Select-Object -Unique)
        throw "PHASE14_FAILED stage=$stage tool=$Tool exit=$LASTEXITCODE sqlstate=$($safeCodes -join ',') assertion=$($safeAssertions -join ',')"
    }
    $output
}

function Invoke-ClusterControl([string[]]$Arguments) {
    $launch = "const r=require('node:child_process').spawnSync(process.argv[1],process.argv.slice(2),{stdio:'ignore',windowsHide:true,timeout:30000});process.exit(r.status??1)"
    & node -e $launch (Join-Path $pgBin 'pg_ctl.exe') @Arguments
    if ($LASTEXITCODE -ne 0) { throw "PHASE14_FAILED stage=$stage tool=pg_ctl exit=$LASTEXITCODE" }
}

try {
    foreach ($key in $environment.Keys) { Remove-Item -LiteralPath "Env:$key" }
    $env:PGPASSWORD = $password
    $env:PGCONNECT_TIMEOUT = '5'
    $env:PGSSLMODE = 'disable'
    $env:PGCLIENTENCODING = 'UTF8'
    [System.IO.File]::WriteAllText($passwordFile, $password)
    try {
        Invoke-Native initdb @('-D',$data,'-U',$role,'-A','scram-sha-256','-E','UTF8','--pwfile',$passwordFile) | Out-Null
    } finally {
        Remove-Item -LiteralPath $passwordFile
    }
    $stage = 'startup'
    Invoke-ClusterControl @('start','-D',$data,'-l',(Join-Path $root 'postgres.log'),'-w','-t','20','-o',"-h 127.0.0.1 -p $Port")
    $started = $true
    $connection = @('-h','127.0.0.1','-p',"$Port",'-U',$role,'-d','postgres','-w')
    $psql = $connection + @('-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-Atq')
    $stage = 'identity'
    $identity = @(Invoke-Native psql ($psql + @('-c',"SELECT current_database(),current_user,host(inet_server_addr()),inet_server_port(),current_setting('data_directory');")))
    if ($identity.Count -ne 1 -or ($identity[0] -replace '/','\') -ine "postgres|$role|127.0.0.1|$Port|$data") {
        throw 'PHASE14_TARGET_IDENTITY_MISMATCH'
    }
    Write-Output "PHASE14_ISOLATED_TARGET PASS root=$root port=$Port role=$role"

    $stage = 'restore'
    $list = @(Invoke-Native pg_restore @('--list',$archive))
    if (($Phase15MaintenanceRestore -or $Phase16M13Evidence) -and ($list -join '') -cne ($pinnedList -join '')) { throw 'PHASE15_RESTORE_TOC_CHANGED' }
    $schema = @($list -match '^\d+;\s+\d+\s+\d+\s+SCHEMA - public\s')
    if ($schema.Count -gt 1) { throw 'PHASE14_ARCHIVE_PUBLIC_SCHEMA_MISMATCH' }
    $toc = Join-Path $root 'restore.list'
    [System.IO.File]::WriteAllLines($toc, [string[]]($list | ForEach-Object {
        if ($schema.Count -eq 1 -and $_ -ceq $schema[0]) { ";$_" } else { $_ }
    }), (New-Object System.Text.UTF8Encoding($false)))
    Invoke-Native pg_restore ($connection + @('--use-list',$toc,'--schema=public','--no-owner','--no-privileges','--single-transaction','--exit-on-error',$archive)) | Out-Null
    Write-Output 'PHASE14_PUBLIC_RESTORE PASS'

    if ($Phase16M13Evidence) {
        $stage = 'phase16-m13-restored-state'
        $contract = [IO.File]::ReadAllText((Join-Path $plan 'phase16-hosted-schema.read-only.sql'))
        $body = [regex]::Match($contract, '(?ms)^WITH expected_ledger\(.*?(?=^-- Optional effective-privilege inventory)')
        if (!$body.Success) { throw 'PHASE16_M13_PREFLIGHT_BODY_MISSING' }
        $probe = Join-Path $root 'phase16-m13-local-preflight.sql'
        [IO.File]::WriteAllText($probe, "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path=pg_catalog; SET LOCAL statement_timeout='8s';" + [char]10 + $body.Value + 'ROLLBACK;', (New-Object Text.UTF8Encoding($false)))
        $report = (Invoke-Native psql ($psql + @('-f',$probe))) | ConvertFrom-Json
        if ($report.status -cne 'PASS') { throw 'PHASE16_M13_LOCAL_PREFLIGHT_BLOCKED' }
        $fingerprint = @(Invoke-Native psql ($psql + @('-f',(Join-Path $plan 'phase16-m13-recovery-fingerprint.sql'))))
        [pscustomobject]@{ stage='phase16-m13-isolated-restore'; status='PASS'; root=$root; archiveSha256=$hash
            tocSha256=$tocPin; preflight=$report; fingerprint=$fingerprint; approvedForHosted=$false } | ConvertTo-Json -Depth 6 -Compress
        return
    }

    $stage = 'restored-data'
    $counts = "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'), (SELECT count(*) FROM public.users), (SELECT count(*) FROM public.owner_profiles), (SELECT count(*) FROM public.facilities), (SELECT count(*) FROM public.courts), (SELECT count(*) FROM public.bookings), (SELECT count(*) FROM public.booking_slots), (SELECT count(*) FROM public.court_slot_locks), (SELECT count(*) FROM public.payment_proofs), (SELECT count(*) FROM public.refunds), (SELECT count(*) FROM public.users WHERE id IN (297,1074) AND role='ADMIN' AND status='ACTIVE'), (SELECT count(*) FROM public.amenities);"
    $before = @(Invoke-Native psql ($psql + @('-c',$counts)))
    if ($before.Count -ne 1 -or $before[0] -notmatch '^26\|23\|5\|18\|34\|58\|161\|75\|37\|9\|2\|\d+$') { throw 'PHASE14_RESTORE_COUNTS_MISMATCH' }
    $ledgerSql = "SELECT migration_name, checksum, finished_at IS NOT NULL, rolled_back_at IS NULL FROM public._prisma_migrations ORDER BY migration_name;"
    $ledger = @(Invoke-Native psql ($psql + @('-c',$ledgerSql)))
    $expected = @(
        '20260922000000_init|88e951537a8d1041d9aff1575cb4bf385ccd460d83fa59f8569d694df72b0d42|t|t',
        '20261015000000_booking_v2_foundation|0974f5b169a465c8aaeff71eaade9aa196feb2079fbb834265333bddb21e0425|t|t',
        '20261017000000_recurring_booking_foundation|973b455861ed0643092565a1010bda94dce06390396fe9de2eab3c47fe14ccf3|t|t'
    )
    if (($ledger -join "`n") -cne ($expected -join "`n")) { throw 'PHASE14_RESTORE_LEDGER_MISMATCH' }
    $lockSql = @'
SELECT
  EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.court_slot_locks'::regclass AND contype='p'
           AND pg_get_constraintdef(oid) = 'PRIMARY KEY (court_id, start_at)'),
  EXISTS (SELECT FROM pg_index WHERE indrelid='public.court_slot_locks'::regclass AND indisunique AND indisvalid
           AND indnkeyatts=1 AND indpred IS NULL AND pg_get_indexdef(indexrelid,1,true)='booking_slot_id'),
  NOT EXISTS (
    SELECT FROM public.court_slot_locks l
    LEFT JOIN public.booking_slots s ON s.id=l.booking_slot_id
    LEFT JOIN public.bookings b ON b.id=s.booking_id
    WHERE b.court_id IS DISTINCT FROM l.court_id OR s.start_at IS DISTINCT FROM l.start_at
       OR s.end_at-s.start_at IS DISTINCT FROM interval '30 minutes'
       OR s.start_at<b.start_at OR s.end_at>b.end_at
  );
'@
    if ((Invoke-Native psql ($psql + @('-c',$lockSql))) -cne 't|t|t') { throw 'PHASE14_SLOT_LOCK_INTEGRITY_MISMATCH' }
    Write-Output 'PHASE14_RESTORE_COUNTS_AND_LEDGER PASS'

    if ($Phase15MaintenanceRestore) {
        $stage = 'phase15-read-only-scope'
        $scopeFile = Join-Path $plan 'phase13-seed-cleanup.transaction.sql'
        if ((Get-FileHash -LiteralPath $scopeFile).Hash.ToLowerInvariant() -cne '5b300fc7cf3fb4e1db98843184e19c20de2263999051e586a4ed421e3fbc7a34') {
            throw 'PHASE15_SCOPE_SQL_PIN_MISMATCH'
        }
        $guard = [regex]::Match([IO.File]::ReadAllText($scopeFile), '(?ms)^DO \$cleanup\$.*?(?=^  DELETE FROM)')
        if (-not $guard.Success) { throw 'PHASE15_SCOPE_ASSERTIONS_MISSING' }
        $readOnlySql = 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; ' + $guard.Value + 'END $cleanup$; ROLLBACK;'
        $scopeProbe = Join-Path $root 'phase15-read-only-scope.sql'
        [IO.File]::WriteAllText($scopeProbe,$readOnlySql,(New-Object Text.UTF8Encoding($false)))
        Invoke-Native psql ($psql + @('-f',$scopeProbe)) | Out-Null
        [pscustomobject]@{ stage='phase15-isolated-restore'; status='PASS'; root=$root; archiveSha256=$hash;
            tocSha256=$tocPin; cleanupScope=493; admins=2; ledger=3; slotLocks=75; approvedForHosted=$false } | ConvertTo-Json -Compress
        return
    }

    $stage = 'm2-schema-compatibility'
    $reference = 'phase14_m3_reference'
    Invoke-Native psql ($psql + @('-c',"CREATE DATABASE $reference TEMPLATE template0;")) | Out-Null
    $referencePsql = @($psql | ForEach-Object { if ($_ -ceq 'postgres') { $reference } else { $_ } })
    foreach ($migration in $expected) {
        $name = ($migration -split '\|')[0]
        $file = Join-Path $PSScriptRoot "..\prisma\migrations\$name\migration.sql"
        $pin = ($migration -split '\|')[1]
        if ($name -eq '20261015000000_booking_v2_foundation') {
            $pin = 'e6bcd2b52e4fc65968df28d3370d4707665e03e052ec538cba61e051a42c9016'
        }
        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $pin) { throw 'PHASE14_REFERENCE_SQL_PIN_MISMATCH' }
        Invoke-Native psql ($referencePsql + @('-f',$file)) | Out-Null
    }
    $schemaSql = @'
SELECT json_build_array('column',c.relname,a.attname,format_type(a.atttypid,a.atttypmod),
  a.attnotnull,pg_get_expr(d.adbin,d.adrelid))::text
FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
WHERE n.nspname='public' AND c.relkind='r' AND c.relname<>'_prisma_migrations' AND a.attnum>0 AND NOT a.attisdropped
UNION ALL
SELECT json_build_array('constraint',c.relname,k.conname,pg_get_constraintdef(k.oid),k.convalidated)::text
FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname<>'_prisma_migrations'
UNION ALL
SELECT json_build_array('index',c.relname,pg_get_indexdef(i.indexrelid),i.indisvalid)::text
FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname<>'_prisma_migrations'
UNION ALL
SELECT json_build_array('enum',t.typname,e.enumlabel,e.enumsortorder)::text
FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace
WHERE n.nspname='public';
'@
    $referenceSchema = @(Invoke-Native psql ($referencePsql + @('-c',$schemaSql)))
    $restoredSchema = @(Invoke-Native psql ($psql + @('-c',$schemaSql)))
    $differences = @(Compare-Object -ReferenceObject $referenceSchema -DifferenceObject $restoredSchema -CaseSensitive)
    [pscustomobject]@{
        stage = $stage
        referenceEntries = $referenceSchema.Count
        restoredEntries = $restoredSchema.Count
        differenceEntries = $differences.Count
        differenceTypes = @($differences | ForEach-Object { (ConvertFrom-Json $_.InputObject)[0] } | Group-Object | ForEach-Object { "$($_.Name)=$($_.Count)" })
    } | ConvertTo-Json -Compress

    $stage = 'cleanup-rollback'
    $cleanup = [System.IO.File]::ReadAllText((Join-Path $plan 'phase13-seed-cleanup.transaction.sql'))
    if ($cleanup -notmatch '(?s)END \$cleanup\$;\s*ROLLBACK;\s*$') { throw 'PHASE14_ROLLBACK_CONTRACT_MISMATCH' }
    $cleanup = $cleanup.Replace('PIN_VERIFIED_BACKUP_HASH',$hash).Replace('NOT_APPROVED','I_APPROVE_PHASE14_REHEARSAL_493')
    $cleanup = $cleanup -replace 'ROLLBACK;\s*$', @'
DO $verify$
BEGIN
  IF EXISTS (SELECT 1 FROM public.facilities) OR EXISTS (SELECT 1 FROM public.courts)
     OR EXISTS (SELECT 1 FROM public.bookings) OR EXISTS (SELECT 1 FROM public.booking_slots)
     OR EXISTS (SELECT 1 FROM public.court_slot_locks) THEN
    RAISE EXCEPTION 'PHASE14_POST_CLEANUP_ROWS_REMAIN';
  END IF;
  IF (SELECT count(*) FROM public.users WHERE id IN (297,1074) AND role='ADMIN' AND status='ACTIVE') <> 2
     OR EXISTS (SELECT 1 FROM public.payment_proofs) OR EXISTS (SELECT 1 FROM public.refunds) THEN
    RAISE EXCEPTION 'PHASE14_POST_CLEANUP_SCOPE_MISMATCH';
  END IF;
END $verify$;
ROLLBACK;
'@
    $cleanupFile = Join-Path $root 'cleanup-rollback.sql'
    [System.IO.File]::WriteAllText($cleanupFile,$cleanup,(New-Object System.Text.UTF8Encoding($false)))
    $cleanupFailure = $null
    try { Invoke-Native psql ($psql + @('-f',$cleanupFile)) | Out-Null }
    catch { $cleanupFailure = $_ }
    if ($null -ne $cleanupFailure -and $cleanupFailure.Exception.Message -match 'assertion=SCOPE_DRIFT_facility_images$') {
        $imageSql = @'
WITH expected AS (SELECT generate_series(356,387) AS id),
     actual AS (SELECT id FROM public.facility_images WHERE facility_id IN
       (299,300,301,312,313,508,509,510,511,512,513,514,515,516,517,566,825,826))
SELECT (SELECT count(*) FROM actual),
       (SELECT count(*) FROM expected LEFT JOIN actual USING(id) WHERE actual.id IS NULL),
       (SELECT count(*) FROM actual LEFT JOIN expected USING(id) WHERE expected.id IS NULL);
'@
        $imageDiff = @(Invoke-Native psql ($psql + @('-c',$imageSql)))
        if ($imageDiff.Count -eq 1 -and $imageDiff[0] -match '^(\d+)\|(\d+)\|(\d+)$') {
            Write-Output "PHASE14_IMAGE_SCOPE expected=32 restored=$($Matches[1]) missing=$($Matches[2]) unexpected=$($Matches[3])"
        }
    }
    $after = @(Invoke-Native psql ($psql + @('-c',$counts)))
    $afterLedger = @(Invoke-Native psql ($psql + @('-c',$ledgerSql)))
    if (($before -join "`n") -cne ($after -join "`n") -or ($ledger -join "`n") -cne ($afterLedger -join "`n")) {
        throw 'PHASE14_ROLLBACK_CHECK_FAILED'
    }
    Write-Output 'PHASE14_POST_REHEARSAL_COUNTS_AND_LEDGER_UNCHANGED PASS'
    if ($null -ne $cleanupFailure) { throw $cleanupFailure }
    Write-Output 'PHASE14_CLEANUP_493_ROLLBACK PASS'
} finally {
    try {
        if ($started) {
            $stage = 'shutdown'
            Invoke-ClusterControl @('stop','-D',$data,'-m','fast','-w','-t','20')
        }
    } finally {
        Remove-Item Env:PGPASSWORD,Env:PGCONNECT_TIMEOUT,Env:PGSSLMODE,Env:PGCLIENTENCODING -ErrorAction SilentlyContinue
        foreach ($key in $environment.Keys) { Set-Item -LiteralPath "Env:$key" -Value $environment[$key] }
    }
}
