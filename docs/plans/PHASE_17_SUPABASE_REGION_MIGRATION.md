# Phase 17 — Sydney → Singapore

Nguồn `bbjziuzimhvqqxzmsenq`, đích `wpmwlmmyllivahwuhpmv`. Cả hai dùng direct PostgreSQL, cổng 5432, database `postgres` và TLS verify-full. Giữ Singapore ngoài luồng traffic và giữ Data API tắt. Xác nhận từng project và region trong Dashboard trước khi dùng credential tương ứng.

## Preflight chỉ đọc

```powershell
Set-Location 'C:\path\to\project'
$ErrorActionPreference = 'Stop'
Get-ChildItem Env: | Where-Object Name -match '^PG[A-Z_]+$' | ForEach-Object {
    [Environment]::SetEnvironmentVariable($_.Name, $null, 'Process')
}
$bin = 'C:\Program Files\PostgreSQL\17\bin'
$psql = Join-Path $bin 'psql.exe'
$restore = Join-Path $bin 'pg_restore.exe'
$dump = Join-Path $bin 'pg_dump.exe'
$sourceCa = (Resolve-Path 'backend/certs/supabase-ca.crt').Path.Replace('\','/')
$destCa = (Resolve-Path 'backend/certs/supabase-singapore-ca.crt').Path.Replace('\','/')
$src = "host=db.bbjziuzimhvqqxzmsenq.supabase.co port=5432 dbname=postgres user=postgres sslmode=verify-full sslrootcert='$sourceCa' connect_timeout=12"
$dst = "host=db.wpmwlmmyllivahwuhpmv.supabase.co port=5432 dbname=postgres user=postgres sslmode=verify-full sslrootcert='$destCa' connect_timeout=12"
function Read-Region([string]$Target, [string]$Sql) {
    $check = "SELECT 1 / CASE WHEN current_database()='postgres' AND session_user='postgres' AND current_user=session_user AND inet_server_port()=5432 AND current_setting('transaction_read_only')='on' AND EXISTS (SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) THEN 1 ELSE 0 END"
    $rows = @(& $psql -X -W -qAt -v ON_ERROR_STOP=1 -d $Target -c "BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; SET LOCAL search_path=pg_catalog; $check; $Sql; ROLLBACK;")
    if ($LASTEXITCODE -ne 0 -or $rows.Count -lt 1 -or $rows[0] -cne '1') { throw 'PHASE17_READ_ONLY_CHECK_FAILED' }
    $rows | Select-Object -Skip 1
}
$inventory = @'
SELECT jsonb_build_object(
  'version',current_setting('server_version'),'versionNum',current_setting('server_version_num'),
  'databaseBytes',pg_database_size(current_database()),
  'publicRelationBytes',coalesce((SELECT sum(pg_total_relation_size(c.oid)) FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','m')),0),
  'locale',(SELECT jsonb_build_array(encoding,datlocprovider,datcollate,datctype,coalesce(to_jsonb(d)->>'datlocale',to_jsonb(d)->>'daticulocale'),datcollversion) FROM pg_database d WHERE datname=current_database()),
  'extensions',(SELECT jsonb_object_agg(e.extname,jsonb_build_array(e.extversion,n.nspname)) FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace),
  'customRoleCandidates',(SELECT coalesce(jsonb_agg(rolname ORDER BY rolname),'[]') FROM pg_roles WHERE rolname !~ '^(pg_|supabase_)' AND rolname NOT IN ('postgres','anon','authenticated','service_role','authenticator','dashboard_user','pgbouncer')),
  'publicTables',(SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p')),
  'publicSequences',(SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='S'),
  'outsidePublicUserTriggers',(SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid WHERE NOT t.tgisinternal AND c.relnamespace<>'public'::regnamespace AND p.pronamespace='public'::regnamespace)
)
'@
$source = Read-Region $src $inventory | ConvertFrom-Json
$destination = Read-Region $dst $inventory | ConvertFrom-Json
$source | ConvertTo-Json -Depth 6
$destination | ConvertTo-Json -Depth 6
$ledger = Read-Region $src "SELECT count(*)=14 AND count(DISTINCT migration_name)=14 AND bool_and(finished_at IS NOT NULL AND rolled_back_at IS NULL) AND count(*) FILTER (WHERE migration_name='20261128000013_primary_graduation_dataset' AND checksum='7864de201ae30e42accbf578e4c820f84ceac760b5b4f1f32da9404fe9a7a279')=1 AND count(*) FILTER (WHERE migration_name='20261015000000_booking_v2_foundation' AND checksum='0974f5b169a465c8aaeff71eaade9aa196feb2079fbb834265333bddb21e0425')=1 FROM public._prisma_migrations"
if ($ledger -cne 't') { throw 'PHASE17_SOURCE_LEDGER_REJECTED' }
```

Đối chiếu PostgreSQL major, dung lượng thật và hạn mức Free có dự phòng cho index và WAL. Review locale/collation, extensions, dependency liên schema và mọi custom role, kể cả nguồn quyền và grant options. Nếu app có object cần phục hồi ngoài `public`, dừng để review đúng object. Không sao chép nguyên schema Supabase managed.

## Freeze, backup và restore

Chạy trong cùng PowerShell. Giữ toàn bộ writers Sydney dừng xuyên suốt, kể cả jobs và operator. Xác nhận ACL/BitLocker của vault. Singapore cần sẵn các extension mà ứng dụng tham chiếu. Trước khi restore, kiểm tra default ACL và dự kiến thu hồi đúng các quyền phát sinh trên object ứng dụng ở đích. Giữ Data API tắt và chặn truy cập ứng dụng ở đích xuyên suốt. Review role referenced trong policies, nếu cần thì tạo role NOLOGIN theo cấu hình đã duyệt trước restore.

```powershell
if ($ledger -cne 't' -or [math]::Floor([int]$source.versionNum / 10000) -ne 17 -or [math]::Floor([int]$destination.versionNum / 10000) -ne 17 -or
    $source.publicTables -ne 28 -or $source.outsidePublicUserTriggers -ne 0) { throw 'PHASE17_PREFLIGHT_SCOPE_REJECTED' }
if ((Read-Host 'After freezing Sydney, type I_APPROVE_PHASE17_SYDNEY_FREEZE_AND_BACKUP') -cne 'I_APPROVE_PHASE17_SYDNEY_FREEZE_AND_BACKUP') { throw 'PHASE17_BACKUP_NOT_APPROVED' }
$paused = [DateTimeOffset]::Parse((Read-Host 'Actual writer freeze timestamp in UTC, ISO 8601'))
$result = @(& .\backend\scripts\run-phase15-maintenance-backup.ps1 -WritesPausedAt $paused -VaultVerification I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE -Approval I_APPROVE_ONE_PRODUCTION_NATIVE_BACKUP)
$proof = $result[-1] | ConvertFrom-Json
if ($proof.status -cne 'RESTORE_VERIFICATION_REQUIRED') { throw 'PHASE17_BACKUP_EVIDENCE_REJECTED' }
$archive = $proof.evidencePath -replace '\.evidence\.json$', '.dump'
if ((Get-FileHash -LiteralPath $archive).Hash -ne $proof.archiveSha256) { throw 'PHASE17_ARCHIVE_HASH_MISMATCH' }
$list = @(& $restore --list $archive)
if ($LASTEXITCODE -ne 0 -or !$list.Count) { throw 'PHASE17_TOC_READ_FAILED' }
$utf8 = [Text.UTF8Encoding]::new($true)
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $tocHash = [BitConverter]::ToString($sha.ComputeHash([byte[]]($utf8.GetPreamble() + $utf8.GetBytes(($list -join ''))))).Replace('-','')
} finally { $sha.Dispose() }
if ($tocHash -ne $proof.tocSha256) { throw 'PHASE17_TOC_HASH_MISMATCH' }
$schema = @($list -cmatch '^\d+;\s+\d+\s+\d+\s+SCHEMA - public\s')
if ($schema.Count -gt 1 -or @($list -cmatch '^\d+;\s+\d+\s+\d+\s+SCHEMA - (?!public\s)').Count) { throw 'PHASE17_TOC_SCHEMA_REJECTED' }
$tocPath = "$archive.phase17-restore.list"
if (Test-Path -LiteralPath $tocPath) { throw 'PHASE17_RESTORE_LIST_EXISTS' }
[IO.File]::WriteAllLines($tocPath, [string[]]@($list | ForEach-Object {
    if ($schema.Count -eq 1 -and $_ -ceq $schema[0]) { ";$_" } else { $_ }
}), [Text.UTF8Encoding]::new($false))
if ((Read-Host 'After approving the archive, ACL and scope, type I_APPROVE_PHASE17_SINGAPORE_RESTORE') -cne 'I_APPROVE_PHASE17_SINGAPORE_RESTORE') { throw 'PHASE17_RESTORE_NOT_APPROVED' }
$empty = Read-Region $dst "SELECT NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace) AND NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace) AND NOT EXISTS (SELECT FROM pg_type WHERE typnamespace='public'::regnamespace) AND NOT EXISTS (SELECT FROM pg_extension WHERE extnamespace='public'::regnamespace)"
if ($empty -cne 't' -or (Get-FileHash -LiteralPath $archive).Hash -ne $proof.archiveSha256) { throw 'PHASE17_RESTORE_TARGET_OR_HASH_REJECTED' }
$restoreLog = "$archive.phase17-restore.stderr"
if (Test-Path -LiteralPath $restoreLog) { throw 'PHASE17_RESTORE_LOG_EXISTS' }
& $restore -W --dbname=$dst --use-list=$tocPath --schema=public --no-owner --no-privileges --single-transaction --exit-on-error $archive 2> $restoreLog
if ($LASTEXITCODE -ne 0) { throw 'PHASE17_RESTORE_FAILED_REVIEW_RESTRICTED_LOG' }
'PHASE17_RESTORE_COMPLETED_VERIFICATION_REQUIRED'
```

Chỉ bỏ entry tạo schema `public` vốn đã có, theo cách restore Phase 14. Stderr lưu trong vault vì có thể chứa giá trị dòng lỗi. Không dùng clean/create, migration replay hoặc sửa ledger. Nếu mất kết nối quanh commit, kiểm tra đích chỉ đọc trước khi cân nhắc chạy lại.

## Integrity, quyền và hiệu năng

```powershell
$fingerprint = (Resolve-Path 'docs/plans/phase16-m13-recovery-fingerprint.sql').Path
function Read-DataFingerprint([string]$Target) {
    $lines = @(& $psql -X -W -qAt -v ON_ERROR_STOP=1 -d $Target -f $fingerprint)
    if ($LASTEXITCODE -ne 0) { throw 'PHASE17_FINGERPRINT_FAILED' }
    $rows = @($lines | ForEach-Object { $_ | ConvertFrom-Json })
    if (@($rows | Where-Object kind -CEQ 'table').Count -ne 28 -or
        @($rows | Where-Object kind -CEQ 'sequence').Count -ne $source.publicSequences -or
        @($rows | Where-Object { $_.kind -ceq 'table' -and $_.relation -ceq '_prisma_migrations' -and $_.count -eq 14 }).Count -ne 1 -or
        @($rows | Where-Object sha256 -CNotMatch '^[a-f0-9]{64}$').Count) { throw 'PHASE17_FINGERPRINT_SCOPE_REJECTED' }
    $lines
}
$before = @(Read-DataFingerprint $src)
$after = @(Read-DataFingerprint $dst)
if (($before -join [char]10) -cne ($after -join [char]10)) { throw 'PHASE17_DATA_OR_SEQUENCE_MISMATCH' }
"PHASE17_DATA_MATCH relations=$($before.Count)"
function Read-Schema([string]$Target) {
    $ddl = @(& $dump -W --dbname=$Target --schema=public --schema-only --no-owner --no-privileges)
    if ($LASTEXITCODE -ne 0) { throw 'PHASE17_SCHEMA_READ_FAILED' }
    $ddl | Where-Object { $_ -cnotmatch '^(-- Dumped from database version |\\(?:un)?restrict )' }
}
$sourceDdl = @(Read-Schema $src)
$destinationDdl = @(Read-Schema $dst)
if (!$sourceDdl.Count -or (($sourceDdl -join [char]10) -cne ($destinationDdl -join [char]10))) { throw 'PHASE17_SCHEMA_REVIEW_REQUIRED' }
'PHASE17_SCHEMA_DDL_MATCH'
```

Digest kiểm tra toàn bộ hàng public, kể cả 14 dòng ledger và checksum M2 nguyên bản, password hashes, Owner assignments, Terms, Cloudinary references và trạng thái sequence. DDL đối chiếu constraint, FK, index, trigger và RLS. Nếu DDL khác, review từng khác biệt. Xác minh đặc biệt PK `court_slot_locks (court_id,start_at)`, UNIQUE `booking_slot_id` và các liên kết FK. Giữ freeze Sydney và chặn traffic Singapore tới khi hoàn tất đối soát.

Review các custom roles từ inventory hai đích và ACL hiệu lực trên nguồn. Với `booking_runtime`, tái sử dụng kế hoạch ghim 61 cặp bảng/quyền, 14 quyền sequence USAGE, CONNECT và schema USAGE. Áp dụng sau khi operator duyệt scope Singapore. Cấp auditor/catalog role khi có nhu cầu và quyền đã đối chiếu. Không mang sang role memberships hoặc mật khẩu cũ. Do restore dùng no-ACL, kiểm tra đích đối với PUBLIC, `anon`, `authenticated`, `service_role`, role custom, quyền ownership, grant options và SECURITY DEFINER. Chỉ thu hồi/cấp trên object ứng dụng đã review, giữ nguyên ACL managed.

```powershell
$planPath = "$archive.phase17-runtime-plan.sql"
if (Test-Path -LiteralPath $planPath) { throw 'PHASE17_ROLE_PLAN_EXISTS' }
$plan = @(node backend/scripts/phase16-runtime-probe.js --print-provisioning-plan)
if ($LASTEXITCODE -ne 0 -or !$plan.Count) { throw 'PHASE17_ROLE_PLAN_FAILED' }
[IO.File]::WriteAllLines($planPath, [string[]]$plan, [Text.UTF8Encoding]::new($false))
Get-FileHash -LiteralPath $planPath
if ((Read-Host 'After reviewing destination ACL and the runtime plan, type I_APPROVE_PHASE17_SINGAPORE_RUNTIME_ROLE') -cne 'I_APPROVE_PHASE17_SINGAPORE_RUNTIME_ROLE') { throw 'PHASE17_RUNTIME_ROLE_NOT_APPROVED' }
& $psql -X -W -v ON_ERROR_STOP=1 -d $dst -f $planPath
if ($LASTEXITCODE -ne 0) { throw 'PHASE17_RUNTIME_ROLE_FAILED' }
```

Chạy probe theo cặp ít nhất năm lần luân phiên từ cùng máy backend. So median và khoảng min–max của `directConnectMs` (kết nối mới + TLS + auth), `readinessMs` (pool ấm) và ba projection Prisma. Có thể dùng cùng phiên psql chỉ đọc và `\timing` cho query list facility đã phân trang, booking theo cùng Customer và slot locks theo cùng Court/time. Cả hai đích dùng cùng bộ tham số và không in hàng dữ liệu nhạy cảm. Probe không mở writer routes.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-runtime-probe.ps1
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-runtime-probe.ps1 -Singapore
```

Ví dụ phép đo query trên một phiên psql read-only với `\timing on`. Chọn cùng một Customer có dữ liệu, court và timestamp UTC trên hai đích. Các truy vấn chỉ trả count.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '8s';
SELECT count(*) FROM (
  SELECT f.id FROM public.facilities f JOIN public.users u ON u.id = f.owner_id
  WHERE f.status = 'ACTIVE' AND u.status = 'ACTIVE' ORDER BY f.id LIMIT 20
) page;
SELECT count(*) FROM (
  SELECT id FROM public.bookings WHERE customer_id = :'customer_id'::bigint ORDER BY id DESC LIMIT 20
) page;
SELECT count(*) FROM public.court_slot_locks
WHERE court_id = :'court_id'::bigint AND start_at = :'slot_utc'::timestamptz;
ROLLBACK;
```

## Cutover và rollback

Sau khi dữ liệu, DDL, quyền hiệu lực và probe Singapore đều PASS, dừng backend Sydney. Với operator duyệt cutover, lưu DPAPI riêng và mở backend Singapore ở đúng HTTPS origin hiện dùng. Giữ Cloudinary và OAuth nguyên cấu hình. Kiểm tra GET health, ready, list/detail và ảnh trước khi mở traffic bình thường. Login ghi session và thuộc phạm vi duyệt writer.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-website.ps1 -Region Singapore -SaveCredential
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-website.ps1 -Region Singapore -FrontendOrigin 'https://localhost:5183' -Approval I_APPROVE_PHASE17_SINGAPORE_CUTOVER
```

Trước lần ghi đầu ở Singapore, có thể dừng backend Singapore và mở lại Sydney với `-Region Sydney` và token Phase 16 đã dùng, sau phê duyệt. Sau khi Singapore đã ghi, freeze Singapore và đối soát các thay đổi trước khi quay lại Sydney. Giữ cả hai project và archive, tránh cho cả hai nhận ghi cùng lúc.

Staging đã xóa: `pqdqhfohvoqgwhtznjdw`, `db.pqdqhfohvoqgwhtznjdw.supabase.co`, CA `supabase-staging-ca.crt` và `STAGING_M8_*`. Các script Phase 11 ghim staging và các tài liệu lịch sử chỉ dùng để tra cứu.
