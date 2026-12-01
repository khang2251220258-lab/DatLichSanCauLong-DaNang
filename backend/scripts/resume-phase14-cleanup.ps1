[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$data = 'E:\BOOKING_REHEARSAL\booking-phase14-f71ab79f71934082bd7d905475935911\data'
$postgres = 'C:\Program Files\PostgreSQL\17\bin\postgres.exe'
$plan = Join-Path $PSScriptRoot '..\..\docs\plans'
if ((Get-Item -LiteralPath $data).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'PHASE14_REPARSE_POINT' }
if ((Get-Content -LiteralPath "$data\PG_VERSION") -cne '17' -or
    (Test-Path -LiteralPath "$data\postmaster.pid") -or
    @(Get-NetTCPConnection -LocalPort 55434 -State Listen -ErrorAction SilentlyContinue).Count) {
    throw 'PHASE14_TARGET_NOT_OFFLINE'
}

function Invoke-LocalSql([string]$Sql, [string]$Database = 'postgres') {
    $ErrorActionPreference = 'Continue'
    $line = ($Sql -split '\r?\n' | Where-Object { $_ -notmatch '^\s*--' }) -join ' '
    $result = @($line | & $postgres --single -D $data $Database 2>&1)
    $safeErrors = @($result | ForEach-Object {
        if ([string]$_ -match '(?:ERROR|FATAL|PANIC):\s+(?:[0-9A-Z]{5}:\s+)?([A-Za-z0-9_]+)') { $Matches[1] }
    })
    if ($LASTEXITCODE -ne 0 -or $safeErrors.Count) {
        $identifier = @($safeErrors | Where-Object { $_ -cmatch '^(PHASE14_[A-Z0-9_]+|(?:SCOPE_DRIFT|ROW_COUNT)_[a-z_]+|ADMIN_DRIFT|FK_DELETE_ACTION_DRIFT|USER_TRIGGER_REVIEW_REQUIRED|SLOT_LOCK_DRIFT)$' })
        throw "PHASE14_SQL_FAILED: $($identifier -join ',')"
    }
    $result
}

$identity = @'
SELECT 'PHASE14_TARGET_PASS'
WHERE current_database()='postgres' AND current_user='phase14_local_a9cad0652819'
AND current_setting('server_version_num')='170011'
AND replace(current_setting('data_directory'),chr(92),'/') =
 'E:/BOOKING_REHEARSAL/booking-phase14-f71ab79f71934082bd7d905475935911/data'
AND (SELECT count(*) FROM public._prisma_migrations)=3
AND EXISTS (SELECT FROM public._prisma_migrations WHERE migration_name='20261015000000_booking_v2_foundation'
            AND checksum='0974f5b169a465c8aaeff71eaade9aa196feb2079fbb834265333bddb21e0425');
'@
if (-not ((Invoke-LocalSql $identity) -match '=\s*"PHASE14_TARGET_PASS"')) { throw 'PHASE14_IDENTITY_FAILED' }
$manifest = Get-Content -Raw -LiteralPath (Join-Path $plan 'phase13-cleanup.draft.json') | ConvertFrom-Json
if ($manifest.approved -ne $false -or $manifest.total -ne 493 -or
    ($manifest.expectedCounts.PSObject.Properties.Value | Measure-Object -Sum).Sum -ne 493) {
    throw 'PHASE14_MANIFEST_INVALID'
}
$body = Get-Content -Raw -LiteralPath (Join-Path $plan 'phase13-seed-cleanup.transaction.sql')
if ($body -notmatch '(?s)END \$cleanup\$;\s*ROLLBACK;\s*$' -or $body -match '(?im)^\s*COMMIT\b') {
    throw 'PHASE14_REHEARSAL_SQL_INVALID'
}
$body = $body.Replace('PIN_VERIFIED_BACKUP_HASH','30aeba0039805ebfa7a692e56499aab2fdd2da364a11014edd7e149bc2d187e3').Replace('NOT_APPROVED','I_APPROVE_PHASE14_REHEARSAL_493')
$specialKeys = @{
    court_slot_locks = 'booking_slot_id::text'
    facility_amenities = "facility_id||':'||amenity_id"
    bank_accounts = 'facility_id::text'
    cancellation_policies = 'facility_id::text'
    favorites = "user_id||':'||facility_id"
}
$scoped = @($manifest.expectedCounts.PSObject.Properties.Name)
if ($scoped.Count -ne 18 -or @($scoped -notmatch '^[a-z_]+$').Count -ne 0) { throw 'PHASE14_TABLE_SCOPE_INVALID' }
$checks = foreach ($table in $scoped) {
    $ids = @($manifest.deleteIds.$table)
    if ($ids.Count -ne $manifest.expectedCounts.$table -or @($ids -notmatch '^\d+(?::\d+)?$').Count) {
        throw 'PHASE14_ID_SCOPE_INVALID'
    }
    $key = 'id::text'
    if ($specialKeys.ContainsKey($table)) { $key = $specialKeys[$table] }
    $expected = (@($ids | ForEach-Object { "'$_'" }) -join ',')
    "SELECT '$table' AS item, (SELECT count(*) FROM (SELECT $key FROM public.$table EXCEPT ALL SELECT unnest(ARRAY[$expected]::text[])) AS a) AS extra, (SELECT count(*) FROM (SELECT unnest(ARRAY[$expected]::text[]) EXCEPT ALL SELECT $key FROM public.$table) AS b) AS missing"
}
$relations = (@($scoped | ForEach-Object { "'public.$_'::regclass" }) -join ',')
$graph = @'
SELECT 'PHASE14_GRAPH:'||concat_ws(':',count(*),
  count(*) FILTER (WHERE NOT convalidated),
  count(*) FILTER (WHERE confrelid IN (__RELATIONS__) AND conrelid NOT IN (__RELATIONS__)),
  count(*) FILTER (WHERE confrelid IN (__RELATIONS__) AND confdeltype NOT IN ('a','r')))
FROM pg_constraint
WHERE contype='f' AND (conrelid IN (__RELATIONS__) OR confrelid IN (__RELATIONS__));
'@
$graph = $graph.Replace('__RELATIONS__',$relations)
$comparison = "SELECT 'PHASE14_SCOPE:'||concat_ws(':',item,extra,missing) FROM ($($checks -join ' UNION ALL ')) AS g ORDER BY item;"
$output = @(Invoke-LocalSql "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; $comparison $graph ROLLBACK;")
$scopeRows = @($output | ForEach-Object { if ([string]$_ -match 'PHASE14_SCOPE:[a-z_]+:\d+:\d+') { $Matches[0] } })
$graphRows = @($output | ForEach-Object { if ([string]$_ -match 'PHASE14_GRAPH:\d+:\d+:\d+:\d+') { $Matches[0] } })
$scopeRows
$graphRows
if ($scopeRows.Count -ne $scoped.Count -or @($scopeRows -notmatch ':0:0$').Count -or
    $graphRows.Count -ne 1 -or $graphRows[0] -notmatch '^PHASE14_GRAPH:[1-9]\d*:0:0:0$') {
    throw 'PHASE14_COMPLETE_SCOPE_MISMATCH'
}

$preserve = @('users','owner_profiles','amenities','_prisma_migrations')
$snapshot = ($preserve | ForEach-Object { "(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text COLLATE `"C`"),'')) FROM public.$_ t)" }) -join ','
$verify = @'
SET CONSTRAINTS ALL IMMEDIATE;
DO $verify$
BEGIN
  IF EXISTS (SELECT FROM public.facilities) OR EXISTS (SELECT FROM public.courts)
     OR EXISTS (SELECT FROM public.bookings) OR EXISTS (SELECT FROM public.booking_slots)
     OR EXISTS (SELECT FROM public.court_slot_locks) OR EXISTS (SELECT FROM public.facility_images)
     OR (SELECT count(*) FROM public.users WHERE id IN (297,1074) AND role='ADMIN' AND status='ACTIVE')<>2
  THEN RAISE EXCEPTION 'PHASE14_POST_DELETE_INVALID'; END IF;
END $verify$;
'@
$body = $body -replace 'ROLLBACK;\s*$', $verify
$scopeTables = @($manifest.expectedCounts.PSObject.Properties.Name | Where-Object { $manifest.expectedCounts.$_ -gt 0 })
$all = ($scopeTables | ForEach-Object { "(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text COLLATE `"C`"),'')) FROM public.$_ t)" }) -join ','
function Get-Snapshot([string]$Fields) {
    $lines = @(Invoke-LocalSql "BEGIN READ ONLY; SELECT 'PHASE14_STATE:'||concat_ws(':',$Fields); ROLLBACK;")
    $rows = @($lines | ForEach-Object { if ([string]$_ -match 'PHASE14_STATE:[0-9a-f:]+') { $Matches[0] } })
    if ($rows.Count -ne 1) { throw 'PHASE14_SNAPSHOT_FAILED' }
    $rows[0]
}
$original = Get-Snapshot "$snapshot,$all"
$kept = Get-Snapshot $snapshot
$rollbackFailure = $null
try { Invoke-LocalSql "$body ROLLBACK;" | Out-Null }
catch { $rollbackFailure = $_ }
if ((Get-Snapshot "$snapshot,$all") -cne $original) { throw 'PHASE14_ROLLBACK_MISMATCH' }
if ($null -ne $rollbackFailure) {
    Write-Output 'PHASE14_SCOPE_ABORT_ROWS_AND_LEDGER_UNCHANGED PASS'
    throw $rollbackFailure
}
Write-Output 'PHASE14_CLEANUP_493_ROLLBACK PASS'

# Commit is authorized only on the exact stopped disposable cluster verified above.
Invoke-LocalSql "$body COMMIT;" | Out-Null
if ((Get-Snapshot $snapshot) -cne $kept) { throw 'PHASE14_PRESERVED_ROWS_CHANGED' }
Invoke-LocalSql "BEGIN READ ONLY; $verify ROLLBACK;" | Out-Null
Write-Output 'PHASE14_CLEANUP_493_ISOLATED_COMMIT PASS'
