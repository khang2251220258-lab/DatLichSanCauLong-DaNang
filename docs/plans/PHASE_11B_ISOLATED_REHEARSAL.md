# Phase 11B — Kế hoạch rehearsal PostgreSQL cô lập

Đầu vào là kết quả Phase 11A. Staging có ledger M1–M3 khớp pin, 25 bảng ứng dụng, không có booking, proof hoặc refund, và không phát hiện xung đột vai trò lịch sử. Staging chỉ là nguồn backup đã định danh. Tất cả lệnh bên dưới là lệnh chuẩn bị cho operator sau khi có từng phê duyệt tương ứng.

## Thứ tự và điều kiện dừng

| Bước | Artifact | Phụ thuộc và đối chiếu |
|---|---|---|
| 4 | `20261027000000_booking_v3_reconciliation` | Thay CHECK version/deadline/status của Booking, thêm metadata V3, tạo reconciliation events với FK và hai index theo booking/actor và thời gian. |
| 5 | `20261028000000_booking_v3_vietqr_notification` | Thêm BIN và snapshot VietQR, validate định dạng trên dữ liệu hiện có. Kiểm tra riêng fixture V3 hợp lệ và xung đột trước bước này. |
| 6 | `20261029000000_booking_v3_notification_events` | Mở rộng CHECK notification cho reconciliation. Giữ các event lịch sử. |
| 7 | `20261030000000_booking_v3_direct_contact` | Precheck booking và event lịch sử, backfill V3 cũ thành `VIETQR_RECONCILIATION`, giữ V1/V2. Thay CHECK theo variant, nới nullability snapshot, thêm partial unique UUID, pending lookup và trigger guard reconciliation. |
| 8 | `20261115000000_demo_facility_preview_metadata` | Default Facility cũ là `BOOKABLE`, ảnh cũ là non-illustrative. Đối chiếu unique external keys, FK/index ảnh và CHECK metadata. |
| 9 | `20261124000000_recurring_booking_v3_direct` | Cần cấu trúc Series M3 và tập event M7. Series cũ nhận version 2, thêm variant, UUID, contacts và cancellation, nới deadline/bank nullability. Xác minh hai partial indexes, CHECK Series, FK/index notification và giữ event cũ. |
| Terms | `business-scope-v2-foundation.candidate.sql` | Cần M7 và M9. Thêm Facility terms và Booking/Series contract mặc định LEGACY. Hai trigger stamp bằng DB clock và chặn sửa snapshot. Thay hai CHECK trực tiếp của M7, mở rộng event CHECK gồm `FACILITY_SUSPENDED`. Legacy vẫn buộc deposit/balance, Terms buộc NULL. |
| Roles | `exclusive-roles.candidate.sql` | Thay `m02_users_role_check` để cho phép OWNER. SQL không chuyển vai trò hay revoke session. Việc phân loại tài khoản lịch sử cần quyết định cutover riêng. |
| Provenance | `owner-profile-provenance.candidate.sql` | Chạy sau Roles. Precheck approval đúng người và APPROVED. Giữ unique/FK approval hiện có, nới nullability, thêm FK/index Admin, CHECK hai nguồn và trigger trên profile. |

M9 giữ nguyên draft và SHA-256 `7e9a101345ab2c3ca0c674a4015d53ade06cfa29a36e6451d12fc47b66717e1e`. CHECK flow của M9 dùng phép `=` với variant nullable, nên V3 có variant NULL có thể trả UNKNOWN và lọt CHECK khi các cột Direct còn lại hợp lệ. CHECK cancellation cũng có thể trả UNKNOWN với CANCELLED, timestamp hợp lệ và actor NULL. Kiểm thử SQL trực tiếp hai trường hợp này. Candidate Terms siết cả variant và actor cho TERMS_V2, còn nhánh LEGACY vẫn dựa vào M9. Chốt cách xử lý bằng thay đổi tiếp nối được duyệt nếu bất biến DB phải áp dụng cả cho Legacy Direct. Không sửa draft trong Phase 11B.

Candidate Terms không chạy được trực tiếp trên M3 hoặc M8 do thiếu layout Series M9 và, trên M3, thiếu các cột/CHECK Booking M7. Các CHECK tiền lịch sử dùng phép toán với NULL và PostgreSQL chấp nhận UNKNOWN. CHECK mới phân biệt hợp đồng và vẫn bắt buộc tiền legacy. Không thấy xung đột thứ tự DDL với đúng M1–M9 qua rà soát tĩnh. Cần PostgreSQL xác nhận cả dữ liệu hợp lệ và các ca reject. Timestamp Terms được stamp từng dòng, nên Series và các child có thể khác timestamp. Provenance trigger kiểm tra lúc INSERT/UPDATE profile. Cần kiểm thử các thay đổi role và approval sau đó theo guard ứng dụng trước cutover.

Prisma 7.10.1 hiện có UUID, nullable amounts, FK notification/provenance và partial indexes tương ứng. Prisma schema không chứng minh CHECK, trigger, predicate index hay khả năng chạy các projection ngầm trên baseline cũ. Kiểm tra riêng catalog và runtime theo từng baseline. Client successor chỉ dùng trong checkout rehearsal.

## 1. Backup staging sau khi được cấp quyền riêng

Áp dụng [policy bảo mật 11C.10](STAGING_BACKUP_SECURITY_POLICY.md). Backup yêu cầu auditor và backup actor. Hosted migration mới yêu cầu phiên xác thực bằng migrator. Trước khi xin phê duyệt backup, chạy diagnostic chỉ đọc với `-FinalBackupArtifact` và lưu kết quả đã lọc. Diagnostic chỉ dựng mẫu evidence trong bộ nhớ. Evidence backup thật vẫn cần archive, TOC và checksum thực tế.

Công cụ đã thấy tại máy là PostgreSQL native 17.11 dưới `C:\Program Files\PostgreSQL\17\bin`, Node và npm.cmd. Docker và GPG không có trong PATH. Dùng native PostgreSQL với cluster mới. Cần ổ/thư mục hạn chế ACL trên volume mã hóa do operator kiểm soát, và GPG được cài/phê duyệt nếu dùng gói mã hóa có thể chuyển giao bên dưới.

Chạy backup từ bản copy công cụ có inventory tám pin đã được duyệt. Biến `$BackupBackend` trỏ backend của bản copy này, có dependencies riêng. Backup gọi `assertMigrationRows` rồi đến inventory guard, nên workspace có draft M9 sẽ bị chặn. Giữ nguyên guard và repo gốc. Operator cấp `staging_backup` đúng project, fingerprint và CA đã duyệt, rồi khai báo `STAGING_BACKUP_PROJECT_REF`, `STAGING_BACKUP_EXPECTED_HOST`, `STAGING_BACKUP_EXPECTED_DATABASE`, `STAGING_BACKUP_EXPECTED_USER`, `STAGING_BACKUP_TARGET_FINGERPRINT`, `STAGING_BACKUP_CA_PATH`. Dùng PowerShell riêng, tắt transcript, cung cấp password qua prompt của script. `$Vault` là đường dẫn đã duyệt, trên volume mã hóa, bên ngoài repo. Xác minh mã hóa volume và ACL trước khi chạy. Mỗi lệnh native phải dừng nếu exit code khác 0.

```powershell
$Repo = 'C:\path\to\project'
$Pg = 'C:\Program Files\PostgreSQL\17\bin'
function Invoke-Checked([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "Native command failed ($LASTEXITCODE)" }
}
$env:STAGING_BACKUP_ENCRYPTED_STORAGE_VERIFIED = 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE'
$env:STAGING_BACKUP_ARCHIVE_PATH = Join-Path $Vault 'm3.dump'
$env:STAGING_BACKUP_TOC_PATH = Join-Path $Vault 'm3.toc'
$env:STAGING_BACKUP_METADATA_PATH = Join-Path $Vault 'm3.metadata.json'
$env:STAGING_BACKUP_EVIDENCE_PATH = Join-Path $Vault 'm3.evidence.json'
$env:STAGING_BACKUP_PG_DUMP_PATH = Join-Path $Pg 'pg_dump.exe'
$env:STAGING_BACKUP_PG_RESTORE_PATH = Join-Path $Pg 'pg_restore.exe'
& "$BackupBackend\scripts\run-staging-native-backup.ps1" -Approval I_APPROVE_ONE_STAGING_PRE_MIGRATION_BACKUP
$Evidence = Get-Content -LiteralPath (Join-Path $Vault 'm3.evidence.json') -Raw | ConvertFrom-Json
$Dump = Join-Path $Vault 'm3.dump'
$Toc = Join-Path $Vault 'm3.toc'
$DumpHash = (Get-FileHash -LiteralPath $Dump -Algorithm SHA256).Hash
if ($DumpHash -ne $Evidence.archive_sha256) { throw 'Dump hash mismatch' }
if ((Get-FileHash -LiteralPath $Toc -Algorithm SHA256).Hash -ne $Evidence.toc_sha256) { throw 'TOC hash mismatch' }
```

Script dùng snapshot xuất từ phiên read-only để chụp dump và bằng chứng nhất quán. Đây là backup schema `public`, không phải full backup Supabase. Kiểm tra TOC, extension, ACL/ownership và dữ liệu trước khi chọn phạm vi restore. Bản xuất dưới đây chỉ đóng gói các file trong vault vào gói mã hóa, với khóa người nhận đã xác nhận riêng. Giữ hash gói và hash dump qua kênh evidence độc lập. Giải mã kiểm chứng trong thư mục rỗng trên volume mã hóa khác trước restore.

```powershell
$Bundle = Join-Path $Vault 'm3.tar'
$Ciphertext = Join-Path $Vault 'm3.tar.gpg'
if ((Test-Path -LiteralPath $Bundle) -or (Test-Path -LiteralPath $Ciphertext)) { throw 'Backup output exists' }
Invoke-Checked { tar.exe -cf $Bundle -C $Vault m3.dump m3.toc m3.metadata.json m3.evidence.json }
Invoke-Checked { gpg.exe --encrypt --recipient $ApprovedRecipientFingerprint --output $Ciphertext $Bundle }
$CipherHash = (Get-FileHash -LiteralPath $Ciphertext -Algorithm SHA256).Hash
# $ExpectedCipherHash and $ExpectedDumpHash come from the independent evidence.
# $RestoreVault is an approved, empty, encrypted directory.
if ((Get-FileHash -LiteralPath $Ciphertext -Algorithm SHA256).Hash -ne $ExpectedCipherHash) { throw 'Ciphertext hash mismatch' }
$RestoreBundle = Join-Path $RestoreVault 'm3.tar'
Invoke-Checked { gpg.exe --output $RestoreBundle --decrypt $Ciphertext }
Invoke-Checked { tar.exe -xf $RestoreBundle -C $RestoreVault }
$Dump = Join-Path $RestoreVault 'm3.dump'
if ((Get-FileHash -LiteralPath $Dump -Algorithm SHA256).Hash -ne $ExpectedDumpHash) { throw 'Restored dump hash mismatch' }
Invoke-Checked { & "$Pg\pg_restore.exe" --list $Dump } | Out-Null
```

## 2. Restore và xác nhận baseline sau khi được cấp quyền tạo cluster

Chạy dưới tài khoản Windows riêng cho rehearsal. `$Cluster` là đường dẫn tuyệt đối mới trên volume mã hóa, có ACL riêng. Cổng 55432 phải còn trống. Tắt egress cho tiến trình local nếu có thể và bỏ toàn bộ env database, provider và `PG*` kế thừa trước khi tiếp tục. Dùng password tạm nhập qua prompt của `initdb` và libpq. Không dùng service Windows hay role staging cho local.

```powershell
if (Test-Path -LiteralPath $Cluster) { throw 'Cluster path exists' }
if (Get-NetTCPConnection -LocalPort 55432 -State Listen -ErrorAction SilentlyContinue) { throw 'Port in use' }
Invoke-Checked { & "$Pg\initdb.exe" -D $Cluster -U phase11b_admin -A scram-sha-256 -W }
Add-Content -LiteralPath (Join-Path $Cluster 'postgresql.conf') -Encoding Ascii -Value @(
    "listen_addresses = '127.0.0.1'", 'port = 55432', "timezone = 'UTC'"
)
Invoke-Checked { & "$Pg\pg_ctl.exe" -D $Cluster -l (Join-Path $Cluster 'server.log') -w start }
$Local = @('-h','127.0.0.1','-p','55432','-U','phase11b_admin')
$env:PGSSLMODE = 'disable' # Local loopback only and only after the staging shell is closed.
Invoke-Checked { & "$Pg\createdb.exe" @Local -T template0 phase11b_rehearsal }
# Compare current_setting('data_directory') to the exact new cluster path before restoring.
Invoke-Checked { & "$Pg\psql.exe" @Local -X -v ON_ERROR_STOP=1 -d phase11b_rehearsal -c "SELECT current_database(),current_user,inet_server_addr(),inet_server_port(),current_setting('data_directory');" }
Invoke-Checked { & "$Pg\pg_restore.exe" @Local -d phase11b_rehearsal --single-transaction --exit-on-error --no-owner --no-privileges $Dump }
Invoke-Checked { & "$Pg\psql.exe" @Local -X -v ON_ERROR_STOP=1 -d phase11b_rehearsal -f "$Repo\docs\plans\phase10-database-preflight.read-only.sql" }
```

Xác nhận ledger chính xác ba dòng theo pin, 25 bảng ứng dụng, absence M4/M8/M9 và mọi count theo metadata nguồn. Đối chiếu toàn bộ catalog public với evidence backup, gồm type/default/nullability, CHECK, FK, index, trigger, extension và count từng bảng trong một snapshot read-only. Khôi phục portable chủ động remap ownership và bỏ ACL nguồn. Lưu diff ACL/owner và kiểm thử quyền bằng role local riêng. Trình xác minh restore hosted hiện có pin cấu hình Supabase, nên cần verifier local tương ứng để so các phần portable và xác nhận ACL remap. Không xem exit code restore hoặc báo cáo preflight là bằng chứng đầy đủ. Tạo checkpoint của bản restore đã xác nhận trước nâng schema.

## 3. Nâng schema theo từng chặng đã duyệt

Dùng copy backend sạch khỏi `.env` thật, có dependency cài riêng bằng lockfile và một `DATABASE_URL` do operator inject chỉ trỏ `127.0.0.1:55432/phase11b_rehearsal`. So cả identity, cổng và data directory trước mỗi chặng. Xóa `DIRECT_URL` và cấu hình runner hosted kế thừa. Đặt `BOOKING_TERMS_V2_ENABLED`, `BOOKING_TERMS_V2_SCHEMA_VERIFIED`, `EXCLUSIVE_ROLES_SCHEMA_VERIFIED` và `RECURRING_V3_DIRECT_ENABLED` bằng `0` trước mọi lệnh. Giữ import tắt.

Trong bản copy riêng, chuyển thư mục draft ra ngoài migration path **chỉ trong bản copy** trước chặng M4–M8. So đủ tám hash với pin. `prisma migrate deploy` ghi ledger theo SQL bytes, chạy từ backend copy đã kiểm tra. Dùng migrate status và ledger/catalog sau từng chặng, kiểm tra cả applied count và tên/checksum trạng thái. Dừng tại lỗi, giữ evidence và phục hồi checkpoint vào đích dùng một lần mới khi được duyệt.

```powershell
# From the isolated backend copy, after M4–M8 authorization and inventory review.
$DraftName = '20261124000000_recurring_booking_v3_direct'
$DraftInCopy = Join-Path (Resolve-Path '.\prisma\migrations') $DraftName
$DraftHeld = Join-Path (Resolve-Path '.') $DraftName
if ($DraftInCopy -notlike "$RehearsalBackend\*" -or (Test-Path -LiteralPath $DraftHeld)) { throw 'Unsafe draft path' }
Move-Item -LiteralPath $DraftInCopy -Destination $DraftHeld -ErrorAction Stop
Invoke-Checked { & .\node_modules\.bin\prisma.cmd migrate deploy }
Invoke-Checked { & .\node_modules\.bin\prisma.cmd migrate status }
# After separate M9 approval and verified M8 catalog and ledger.
$ApprovedM9Hash = '7e9a101345ab2c3ca0c674a4015d53ade06cfa29a36e6451d12fc47b66717e1e'
if ((Get-FileHash -LiteralPath (Join-Path $DraftHeld 'migration.sql')).Hash -ne $ApprovedM9Hash) { throw 'M9 hash mismatch' }
Move-Item -LiteralPath $DraftHeld -Destination $DraftInCopy -ErrorAction Stop
Invoke-Checked { & .\node_modules\.bin\prisma.cmd migrate deploy }
Invoke-Checked { & .\node_modules\.bin\prisma.cmd migrate status }
```

Sau khi xác minh M9, duyệt exact bytes/digests Terms, Roles, Provenance. Chạy từng file trên local với `ON_ERROR_STOP` và transaction đã có trong file. Ghi bằng chứng riêng cho từng candidate gồm SHA-256, exit code và catalog trước/sau. Các lệnh này là rehearsal SQL ngoài ledger Prisma. Nếu chọn quản lý candidate bằng ledger Prisma, cần một phê duyệt riêng cho các thư mục migration successor và dùng duy nhất một phương thức trên target đó.

```powershell
Invoke-Checked { & "$Pg\psql.exe" @Local -X -v ON_ERROR_STOP=1 -d phase11b_rehearsal -f "$Repo\docs\plans\business-scope-v2-foundation.candidate.sql" }
# Verify Terms schema and legacy data before Roles.
Invoke-Checked { & "$Pg\psql.exe" @Local -X -v ON_ERROR_STOP=1 -d phase11b_rehearsal -f "$Repo\docs\plans\exclusive-roles.candidate.sql" }
# Verify role CHECK, conflict counts and legacy approval links before Provenance.
Invoke-Checked { & "$Pg\psql.exe" @Local -X -v ON_ERROR_STOP=1 -d phase11b_rehearsal -f "$Repo\docs\plans\owner-profile-provenance.candidate.sql" }
# Only in the isolated backend copy with private node_modules.
Invoke-Checked { & .\node_modules\.bin\prisma.cmd validate }
Invoke-Checked { & .\node_modules\.bin\prisma.cmd generate }
```

Kiểm tra catalog trước và sau generate. Xác nhận statements đọc/ghi bằng cả client tương ứng với baseline cũ và successor, kể cả các projection ngầm. Chạy schema attestation và exclusive roles chỉ sau phê duyệt riêng trên local. Trước hết kiểm thử đọc khi writer tắt, rồi writer one-time, rồi recurring. Chuẩn bị runner tích hợp successor với guard loopback/data directory, manifest hash và fixture cleanup. Runner Direct hiện tại pin rehearsal lịch sử. Không trỏ runner đó sang successor. Sau khi runner successor được duyệt, chạy các nhóm dưới đây bằng Node, với hai kết nối đồng bộ và kết nối quan sát độc lập. Các entry point hiện tại để lựa chọn khi manifest tương thích là `test/booking.integration.js`, `test/booking-series.integration.js`, `test/auth.integration.js`, `test/facility.integration.js`, `test/court.integration.js`, `test/payment.integration.js`, `test/owner-analytics.integration.js`. Dùng `node --test --test-concurrency=1 <file>` cho từng nhóm. Dùng postflight SQL đã có và prefix fixture đã duyệt để đối chiếu count, trạng thái, khóa, nghĩa vụ legacy và cleanup.

## Ma trận acceptance PostgreSQL

Sau khi runner đã commit fixture và trước cleanup, chạy postflight bằng role local chỉ đọc. Prefix phải trùng chính xác với fixture manifest.

```powershell
Invoke-Checked { & "$Pg\psql.exe" -h 127.0.0.1 -p 55432 -U phase11b_auditor -d phase11b_rehearsal -X -v ON_ERROR_STOP=1 -v rehearsal_fixture_prefix=phase10-rehearsal-20261126- -f "$Repo\docs\plans\phase10-rehearsal-postflight.read-only.sql" }
```

| Nhóm | Fixture và assertion |
|---|---|
| Tạo booking | One-time, Series và toàn bộ children. Giá server đúng, cùng revision/text, trạng thái và lock chính xác, không phát sinh proof/refund của Terms. |
| Tranh chấp slot | Hai kết nối với barrier cho one-time/one-time, Series/Series, one-time/Series, Booking/CourtBlock. Một kết quả chiếm slot, khóa unique theo Court và start, loser không để lại children/event. Xóa block giữ booking locks. |
| Rollback và release | Tiêm lỗi giữa parent/child/slots/notification và quanh COMMIT. Quan sát từ kết nối độc lập. Reject/cancel nhả đúng slot, giữ slot còn hiệu lực và lịch sử. |
| Ngân sách | 2 requests, 14 occurrences đúng biên. Trộn one-time và Series, race tại biên và replay khi đã đầy. Series tính một request, pending children chỉ tính occurrences. |
| Terms | Thiếu consent, revision stale, race đổi Terms, snapshot immutable bằng SQL trực tiếp, timestamp DB, publish mới giữ snapshot cũ. Thử status/cancel invalid và NULL CHECK của M9. |
| Idempotency | UUID trùng intent trả cùng kết quả, intent khác bị từ chối, phân biệt unknown result trước/sau COMMIT, lookup chỉ đọc và đúng Customer. |
| Phân quyền | Customer/Owner khác chủ, Admin ngoài luồng Terms, session locked/revoked, Origin/CSRF. Admin tạo Facility DRAFT cho active OWNER có Profile, sai role hoặc thiếu profile bị chặn, tiêm lỗi tạo profile rollback nguyên tử. |
| Facility và notification | Approve/reject/suspend đúng recipient và đích Owner. Hai action đồng thời chỉ một transition/event; lỗi notification rollback; transition hợp lệ sau đó vẫn phát event. |
| Legacy tài chính | Fixture V1/V2/V3 VietQR/Direct lịch sử, proof/refund đang mở và đã kết thúc, cả tài khoản có hai loại lịch sử. So giá trị, trạng thái và liên kết trước/sau. Terms không tạo hoặc thay proof/refund. |
| Analytics | Terms-only, legacy-only, mixed, nhiều Court/Facility, biên nửa đêm Việt Nam, preview/synthetic exclusion theo contract, đếm child một lần, đối chiếu tổng giá trị và phạm vi Owner/Admin. |
| Schema | Checkpoint M3, M7, M8, M9 và successor. Kiểm tra expected ledger/catalog và client được hỗ trợ cho từng baseline, gate-off, attested read/write-off, rồi từng writer. Thử dữ liệu V3 không hợp lệ làm M7 rollback, provenance legacy không hợp lệ chặn candidate. |

## Inventory, phê duyệt và kết quả

Tám hash lịch sử và ba candidate khớp snapshot Phase 10 trong kiểm tra local Phase 11B. Guard production yêu cầu chính xác tám SQL đã pin, theo thứ tự và checksum. Draft nằm trong thư mục migrations làm guard throw `PRODUCTION_AUDIT_MIGRATION_DIVERGED` trước assertions. 13 lỗi đã ghi nhận gồm demo (1), M3 baseline (4), production gates (6), staging 3→7 (1) và backup/restore (1). Chạy lại 5 file trên artifact release tám pin được duyệt và giữ negative test cho thừa, thiếu, sửa, sai thứ tự. Với successor, cần bằng chứng read-only riêng cho đích production được định danh, gồm ledger đầy đủ, trạng thái và checksum M9, schema/catalog và dấu hiệu apply dở, rồi phê duyệt pin set và artifact successor. M3 staging chỉ xác nhận staging. Giữ nguyên guard, assertions và draft đến khi có quyết định đó.

Operator phải duyệt riêng nguồn backup và credential dedicated, khóa/volume mã hóa và retention, tạo/restore/dispose cluster local, M4–M8 theo pin, exact M9 bytes cho rehearsal, từng candidate SQL, role local và fixture writes, thứ tự attestation/gates trong local. Cần artifact công cụ backup tám pin, verifier portable, runner successor và bằng chứng restore trước khi chạy SQL nâng schema. Nếu thất bại sau khi đã ghi Terms, rollback bằng checkpoint/restore đã duyệt hoặc remediation tiến tới được duyệt. Tắt writer không đảo schema hoặc dữ liệu đã ghi.

- READY_TO_EXECUTE_ISOLATED_REHEARSAL: NO
- READY_FOR_TEST_DATA_IMPORT: NO
- READY_FOR_RELEASE: NO

## Phase 11B.1 ? Corrective candidate and local tooling

Order: M4?M8 ? exact M9 draft ? migration9-series-hardening.candidate.sql ? Terms foundation ? exclusive roles ? OwnerProfile provenance. Run migration9-series-conflicts.read-only.sql at the verified M9 checkpoint before hardening. Stop if either count is nonzero. Resolve provenance and historical eligibility separately; never synthesize a missing cancellation actor. Hardening preserves the original M9 checks, V2 NULL variant, valid V3 Direct and Terms rules. Its SHA-256 is 8b8c24c55d8b6f4966b1e83d0a799cf1819071177569a4f747aedcf45c47c8e5.

Offline: node backend/scripts/inspect-phase11b-successor.js verifies the M1?M3 restore baseline and ten ordered SQL artifacts. Its output is an inventory with approved=false. It cannot authorize SQL or replace the eight-pin backup artifact. The production guard and historical migration inventory retain their original checks.

Future operator execution after separate approval:

1. Use the existing run-staging-native-backup.ps1 from an independently verified eight-pin artifact, on a restricted encrypted volume outside the repository. Preserve archive, TOC, metadata and evidence. Capture the evidence SHA-256 and independent bundle hash at creation. For portable packaging, provision an approved GnuPG CLI with gpg.exe on PATH and a separately verified recipient public key/fingerprint. Tar is already available. Require encryption in transit and at rest, verified decryption on a separate encrypted volume and restricted ACLs. No automatic installation.
2. Run verify-phase11b-backup-files.ps1 with -BundleDirectory and independently pinned -EvidenceSha256 and -MetadataSha256. Verify archive length, archive hash and TOC hash before any restore. This step only validates files. Retain the bundle hash independently. Successful file verification alone does not prove portability or restore.
3. Use manage-phase11b-local-cluster.ps1 with -ClusterRoot <approved-encrypted-parent>\phase11b-<RunId>, -RunId <GUID> and -Stage Initialize, Start or Stop. Each stage requires its matching I_APPROVE_PHASE11B_INITIALIZE, I_APPROVE_PHASE11B_START or I_APPROVE_PHASE11B_STOP value after permission is granted. Init asks for a dedicated local SCRAM password. Verify ACL/encryption independently. Start is loopback-only on 55432. Stop operates on the matching marker and PG_VERSION. No recursive deletion is provided. Retain a failed initialization for operator review.
4. Before database creation, restore, every SQL stage and fixture write, require an authenticated check of server address 127.0.0.1, port 55432, role phase11b_local, approved data_directory and expected database (postgres before create; phase11b_rehearsal afterward). Verify restored catalog, ordered ledger and row counts against the backup metadata. The existing Supabase-oriented restore verifier cannot attest this Windows-native portable restore. The Windows-native DB write adapter and metadata comparator remain pending. Do not execute the older illustrative local SQL commands until these guards and comparison are available.
5. After the compatible guarded runner is available, rehearse at M3, M7, M8, M9/hardening and successor checkpoints. Use the pinned successor stages and a separately approved ledger policy; never use the offline inventory as a migration approval. Generate Prisma Client only in a disposable backend dependency tree. Run migration9-series-hardening.rehearsal.sql at the hardening and successor checkpoints with explicitly approved valid V2 and V3 fixtures (both LEGACY and TERMS_V2 on successor). It rolls back positive updates and tests named CHECK failures. Run the full acceptance matrix above in a successor-compatible harness; the historical integration runners cannot independently establish successor readiness.

Offline evidence: PostgreSQL native tools 17.11, PowerShell syntax and artifact checks passed. Two successor inventory tests passed. Existing staging tooling suites remain blocked by exact eight-pin inventory divergence in this worktree. No SQL, backup, restore, service start or database test was executed. The decision remains READY_TO_EXECUTE_ISOLATED_REHEARSAL: NO.

## Phase 11B.2 ? Windows-native guarded stages

Use this sequence in place of the older illustrative local commands. These commands require separate operator authorization and have not been executed in this phase.

1. Approve a restricted encrypted volume for both backup and cluster scratch space. The existing guarded native backup on the independent eight-pin artifact uses the encrypted volume, so GnuPG is optional unless the operator requires a portable recipient-encrypted bundle. No GPG or age CLI was found in PATH. Keep the evidence hash and metadata hash in an independent trusted record. If PowerShell blocks reviewed scripts, start a dedicated Windows PowerShell with powershell.exe -NoProfile -ExecutionPolicy RemoteSigned. This applies only to that process. For an individually reviewed file marked as downloaded, prefer verifying its reviewed digest and using Unblock-File -LiteralPath for that file if authorized. If Group Policy still blocks execution, stop and use the operator-approved signing path.
2. Run the staging backup section above from the verified eight-pin backup artifact with I_APPROVE_ONE_STAGING_PRE_MIGRATION_BACKUP. Run verify-phase11b-backup-files.ps1 using the four produced files and both independently pinned input hashes.
3. Initialize and start with manage-phase11b-local-cluster.ps1 and distinct INITIALIZE and START approval. Export PHASE11B_CLUSTER_ROOT and PHASE11B_RUN_ID for the exact cluster just created. Load PHASE11B_LOCAL_PASSWORD from the dedicated local SCRAM secret in the same PowerShell process. Set PHASE11B_ENCRYPTED_STORAGE_VERIFIED=I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE only after volume and ACL verification. Set PHASE11B_BUNDLE_DIRECTORY, PHASE11B_EVIDENCE_SHA256 and PHASE11B_METADATA_SHA256.

Phase 11E.1: Windows PowerShell 5.1 returns a plain `DirectoryInfo` from `.Parent`, so `PSIsContainer` raised `PropertyNotFoundStrict` before `initdb`. The ancestor loop now checks the native type and still rejects reparse points. For this pre-init failure, reuse the approved root and RunId only when the root is still absent. If the root exists, stop for review. Run the offline regression with Windows PowerShell 5.1 using `backend/test/phase11b-local-cluster.test.ps1`.
4. From repository root invoke node backend/scripts/run-phase11b-local.js create, then restore, then verify. Set PHASE11B_APPROVAL respectively to I_APPROVE_PHASE11B_CREATE, I_APPROVE_PHASE11B_RESTORE and I_APPROVE_PHASE11B_VERIFY, after separately authorizing each stage. Stop after any nonzero exit. Restore uses --no-owner/--no-privileges and a same-psql-session identity/emptiness predicate, with one transaction. The comparison covers ordered ledger, catalog and aggregate row counts. Source hosted ownership, ACLs and extension portability require separate review. Restore and verification do not establish that hosted privileges or extensions were recreated locally.

Phase 11E.4.1: PowerShell SHA-256 pins in uppercase triggered the old lowercase-only payload check before restore execution. The runner accepts either hex case for the two operator pins, preserves the embedded evidence hash contract and validates the payload before opening a connection. For an already created rehearsal database, skip `create`. Set `PHASE11B_APPROVAL=I_APPROVE_PHASE11B_CHECK_RESTORE_TARGET` and run `node backend/scripts/run-phase11b-local.js check-restore-target`. This checks the authenticated target and all public relations in a read-only transaction. Retry `restore` with its own approval only after that check passes. Keep the existing RunId, cluster and all four source files.

Phase 11E.4.2: The archive has one `SCHEMA - public` entry and emits `CREATE SCHEMA public;`, which conflicts with the default schema in a new database. The updated read-only check must show `public_schema_replaceable: true`. It checks the default schema owner, database ownership, relations, routines, types and local dependencies. Inside the authenticated restore transaction, repeat the same checks before `DROP SCHEMA public RESTRICT`, then run the unmodified archive SQL. Keep `--single-transaction`, `ON_ERROR_STOP=1`, `--no-owner` and `--no-privileges`. A SQL failure during apply rolls back the replacement. The separate post-commit comparison still needs to pass. If the command fails, keep the existing database and report the sanitized tool, stage, exit code and SQLSTATE before considering another retry.

Phase 11E.4.3: `PHASE11B_RESTORE_MISMATCH: catalog` is a post-commit comparison failure. Preserve the existing database. With the same cluster, dedicated local password and independently pinned backup metadata, set `PHASE11B_APPROVAL=I_APPROVE_PHASE11B_DIAGNOSE_RESTORE` and run `node backend/scripts/run-phase11b-local.js diagnose-restore`. The runner checks identity and collects one repeatable-read read-only snapshot, then rolls back. Clear the password and approval environment variables in a PowerShell `finally` block. Keep the sanitized JSON for review. Object fingerprints and one-based positions reference the original catalog arrays, or the individual query result if the combined catalog query fails. A mismatch or incomplete report exits nonzero. Ordering-only evidence does not change the strict verifier. Stop before migration or another restore until differences are reviewed.

Phase 11E.4.4: Positions 278, 335–345 and 380 are one-based in the full pinned catalog. All 13 entries are CHECK constraints on varchar inputs. The pinned metadata and archive DDL contain the same status/event/role literals and the same varchar-to-text-array cast shape. To inspect the existing target, set `PHASE11B_APPROVAL=I_APPROVE_PHASE11B_DIAGNOSE_CONSTRAINTS` and run `node backend/scripts/run-phase11b-local.js diagnose-constraints` with the same RunId, pinned bundle and local password. The stage reads only those 13 table/constraint pairs, captures both deparser modes under the original path and under transaction-local `pg_catalog`, then rolls back. Clear the password and approval in `finally`. A successful collection does not verify semantic equivalence. The strict comparator and the migration gate remain in force.

Phase 11E.4.5: The operator confirmed that all 13 definitions match after moving the outer text-array cast to a text cast on each varchar literal. Use `PHASE11B_APPROVAL=I_APPROVE_PHASE11B_VERIFY` and `node backend/scripts/run-phase11b-local.js verify` on the existing database. The read-only verifier enables this single alternate representation only for the independently pinned M3 metadata. It checks actual CHECK flags and columns in the same snapshot, then compares the complete catalog, ledger, tables and counts. Default collation compatibility across platforms has not been established. This exception applies only to `verify`. The raw snapshot, successor hash checks and migration entry comparison stay exact. A successful verify report is restore evidence. Migration has its own gate and separate approval.
5. Supply a separately reviewed PHASE11B_MANIFEST and PHASE11B_MANIFEST_SHA256. The JSON requires approved=true, purpose=PHASE11B_ISOLATED_SUCCESSOR, runId matching the cluster, and stages matching the offline successor inventory. Each stage additionally needs independently approved before/after checkpoint SHA-256 values. Checkpoints are hashes of canonical JSON (object keys sorted recursively, arrays ordered) of migrations, tables, catalog and row_counts. Include original M1?M3 migration timestamps when preparing references from the approved backup. No checkpoint manifest is issued by this task. Do not infer or authorize expected checkpoints from the unverified target.
6. For each individually approved stage set PHASE11B_STAGE_INDEX to that exact index, PHASE11B_APPROVAL to I_APPROVE_PHASE11B_MIGRATE_<index>, then run node backend/scripts/run-phase11b-local.js migrate. Use this index order: 0 M4, 1 M5, 2 M6, 3 M7, 4 M8, 5 M9, 6 hardening, 7 Terms, 8 Roles, 9 Provenance. The runner executes the independently hashed stage in a same-session serializable transaction and checks before/after checkpoints before commit. It stops on a ledger difference, M9 conflict or historical role conflict. This rehearsal uses a preserved M1?M3 Prisma ledger and external checkpoint evidence, with no insertion of invented Prisma ledger entries.
7. Generate the client only from the separate approved successor backend copy with private node_modules. Validate the isolated output location before invoking its local Prisma CLI. Do not run legacy integration entry points on successor solely because they compile. The guarded check-series stage runs the pinned rollback-only CHECK tests against prepared valid fixtures. Set PHASE11B_FIXTURE_CHECKPOINT to 6 or 9 and supply the approved snapshot hash under manifest.seriesFixture[checkpoint], then use I_APPROVE_PHASE11B_CHECK_SERIES with node backend/scripts/run-phase11b-local.js check-series. Full synthetic fixture provisioner and app-level successor integration harness remain open.
8. After evidence capture use manage-phase11b-local-cluster.ps1 -Stage Stop with I_APPROVE_PHASE11B_STOP for the same root and RunId. Clear local secret environment variables. Retain data according to the approved policy. Any disposal is a separate operator action restricted to the verified disposable cluster path.

Offline results: successor and guard tests 6/6. The two legacy staging tooling files still fail at the exact eight-pin production inventory gate in this M9 worktree. No PostgreSQL command was executed. REHEARSAL_TOOLING_COMPLETE: NO; READY_TO_EXECUTE_ISOLATED_REHEARSAL: NO.

## Phase 11B.3 ? Application fixture and integration workflow

This procedure requires the already approved Phase 11B.2 SQL successor cluster and separate authorization for each stage. The workspace is a new phase11b-app directory under the verified encrypted cluster root. Keep the original backend untouched. The workspace excludes application env files, certificate files, migration directories, Prisma CLI config and package scripts. It carries a private dependency copy, pinned Prisma schema and the intended M1?M3 ledger pins. Generation invokes only the copied Prisma generate command without a connection string. Service tests import only the targeted domain services and supply their local Prisma adapter directly. They do not start the application or call external adapters.

In the dedicated operator PowerShell from the repository root, keep PHASE11B_CLUSTER_ROOT and PHASE11B_RUN_ID from Phase 11B.2, and set PHASE11B_ENCRYPTED_STORAGE_VERIFIED to I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE after verification. Run these stages separately:

    $env:PHASE11B_APPROVAL = 'I_APPROVE_PHASE11B_APP_PREPARE'
    node backend/scripts/run-phase11b-app.js prepare

Prepare performs local copies and Prisma generation only. If a partial workspace remains after failure, retain it for review. Before Run, load the dedicated phase11b_local password into PHASE11B_LOCAL_PASSWORD in the same process through the approved local secret mechanism. Run checks identity on every pool acquire and verifies the preserved ledger plus successor catalog constraints before fixture writes.

    $env:PHASE11B_APPROVAL = 'I_APPROVE_PHASE11B_APP_RUN'
    node backend/scripts/run-phase11b-app.js run

Fixture setup and ordinary cleanup are included in the Run approval. If an interruption leaves fixtures, authorize and execute recovery cleanup separately on the same target and with the same RunId:

    $env:PHASE11B_APPROVAL = 'I_APPROVE_PHASE11B_APP_CLEANUP'
    node backend/scripts/run-phase11b-app.js cleanup

Clear PHASE11B_LOCAL_PASSWORD after the authorized run. The cleanup stage deletes only fixture records in dependency order. It refuses foreign Facility or booking associations. Shutdown and physical disposal still follow the earlier runbook with separate authorization.

## Phase 11F.1 — Independent successor checkpoints

Operator verified the existing M3 restore with exit 0, 3 ledger rows, 26 tables, 511 catalog entries, 25 row counts and `LOCAL_OWNER_AND_ACL_DIFFER_BY_DESIGN`. The raw M3 checkpoint is `5b163ec3855eb180ccdd4e2dfd33cb5e7cf16cec274f6522e9bdd09253d1db07`. It already includes the restored representation of the 13 CHECKs. For a fresh reference restore and the M4 entry guard the same pinned-source comparison still validates those 13 definitions and their flags. The raw checkpoint and all later comparisons retain exact array order and definitions. This section supersedes the earlier `seriesFixture` manifest and the verify-only applicability described in Phase 11E.4.5.

The authoritative paths and SQL hashes come from `node backend/scripts/inspect-phase11b-successor.js`. They are ordered M4, M5, M6, M7, M8, exact M9, M9 hardening, Terms foundation, exclusive roles, OwnerProfile provenance. `node backend/scripts/phase11b-checkpoints.js` emits the target RunId, purpose, SQL pins, original ledger timestamps and an unapproved draft. Unknown digests are null. The original M1–M3 timestamps were extracted offline at microsecond precision from the pinned archive. They are checked separately before and after each stage. The raw digest preserves the existing snapshot projection (including its timestamp precision). Neither reference nor target SQL rehearsal inserts successor entries into the Prisma ledger.

Use a newly initialized, separately authorized reference cluster on an encrypted restricted parent, with a fresh RunId, PostgreSQL 17.11 and libc collation/ctype `Vietnamese_Vietnam.1252`. The reference reuses port 55432. Stop the protected rehearsal cluster only with its stop approval, and keep it intact. The reference must reproduce the existing raw M3 hash before stage 0. A locale, ledger or hash mismatch blocks collection. A reference RunId equal to the target RunId is rejected.

Run from the repository root in a clean PowerShell session. The following block is for the next authorized execution only. Review each of the ten reference stage approvals and both fixture approvals before invoking it. Set `$EncryptedParent` to the independently verified restricted directory and `$EvidenceDir` to a new destination under it. Use a new dedicated local SCRAM password during initialization and enter it again for the reference runner.

```powershell
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath 'C:\path\to\project'
$targetId = '6f58d016-f790-4786-84b3-ba6147523e70'
$targetRoot = Join-Path 'E:\BOOKING_REHEARSAL' ("phase11b-" + $targetId)
$refId = [guid]::NewGuid().ToString()
$refRoot = Join-Path $EncryptedParent ("phase11b-" + $refId)
if (Test-Path -LiteralPath $EvidenceDir) { throw 'Reference evidence directory already exists' }
New-Item -ItemType Directory -Path $EvidenceDir | Out-Null
function Invoke-Cluster([string]$Stage, [string]$ClusterRoot, [string]$Id, [string[]]$Options = @()) {
    $approval = 'I_APPROVE_PHASE11B_' + $Stage.ToUpperInvariant()
    & powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File '.\backend\scripts\manage-phase11b-local-cluster.ps1' -Stage $Stage -ClusterRoot $ClusterRoot -RunId $Id -Approval $approval @Options
    if ($LASTEXITCODE -ne 0) { throw "Cluster stage failed: $Stage" }
}
Invoke-Cluster Stop $targetRoot $targetId
Invoke-Cluster Initialize $refRoot $refId @('-Locale','Vietnamese_Vietnam.1252')
Invoke-Cluster Start $refRoot $refId

$env:PHASE11B_RUN_ID = $refId
$env:PHASE11B_CLUSTER_ROOT = $refRoot
$env:PHASE11B_BUNDLE_DIRECTORY = 'C:\path\to\local-backups\phase11b'
$env:PHASE11B_EVIDENCE_SHA256 = '256BE77EFE6FAD1AA356D4A0C6D2FA34142B492C17B95E96D1CE24E770160CAC'
$env:PHASE11B_METADATA_SHA256 = '5368FBCA9C8B08DE8B26036BD6FFEE19014D61720554C89968E8E44A88B3987C'
$env:PHASE11B_ENCRYPTED_STORAGE_VERIFIED = 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE'
$secret = $null
$ptr = [IntPtr]::Zero
try {
    $secret = Read-Host 'Reference phase11b_local password' -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $env:PHASE11B_LOCAL_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    foreach ($stage in 'create','restore') {
        $env:PHASE11B_APPROVAL = 'I_APPROVE_PHASE11B_' + $stage.ToUpperInvariant()
        & node backend/scripts/run-phase11b-local.js $stage
        if ($LASTEXITCODE -ne 0) { throw "Reference preparation failed: $stage" }
    }
    $stageApprovals = @(0..9 | ForEach-Object { "I_APPROVE_PHASE11B_REFERENCE_$_" })
    $fixtureApprovals = @('I_APPROVE_PHASE11B_REFERENCE_FIXTURE_6','I_APPROVE_PHASE11B_REFERENCE_FIXTURE_9')
    $evidence = Join-Path $EvidenceDir 'reference.json'
    & '.\backend\scripts\run-phase11b-reference.ps1' -StageApprovals $stageApprovals -FixtureApprovals $fixtureApprovals -EvidenceDirectory $EvidenceDir
    $draft = & node backend/scripts/phase11b-checkpoints.js $evidence
    if ($LASTEXITCODE -ne 0) { throw 'Reference evidence rejected' }
    $draft | Set-Content -LiteralPath (Join-Path $EvidenceDir 'successor.draft.json') -Encoding UTF8
} finally {
    Remove-Item Env:PHASE11B_LOCAL_PASSWORD,Env:PHASE11B_APPROVAL -ErrorAction SilentlyContinue
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    if ($null -ne $secret) { $secret.Dispose() }
}
```

At stage 5 the reference checks the two M9 NULL conflict counts. Stage 6 rechecks before hardening. The target runner rechecks at stage 6 in the same transaction before SQL. Reference stages 6 and 9 insert explicit-ID synthetic V2 and legacy Direct V3 series in a savepoint. Stage 9 also inserts TERMS_V2 Direct. Reused CHECK tests verify valid updates and the named constraint failures. Rollback to the savepoint and recompute the raw checkpoint before commit. The separately approved `check-series` stage on the target uses the same clean checkpoint from `stages[6].after` or `stages[9].after` and rolls back the whole transaction. No permanent fixture preparation is needed. The isolated Prisma application suite stays after stage 9 and needs its own approvals.

Review each reference diff against the exact SQL and approved business contract. Verify constraint validation, default/nullability, FK/index changes, exclusions and the exact `court_slot_locks` primary key. Verify aggregate data and historical checks as applicable. A failed stage stops the batch. Preserve the reference for diagnosis and do not regenerate expected hashes from the migration target. After independent review the operator may make an approved copy changing only `approved` to true, UTF-8 without BOM, then pin its exact bytes separately using `(Get-FileHash -LiteralPath $ApprovedManifest).Hash.ToLowerInvariant()`. The target runner requires `PHASE11B_REFERENCE_EVIDENCE`, `PHASE11B_MANIFEST` and `PHASE11B_MANIFEST_SHA256`. It revalidates the independent evidence hash, all ten paths and SQL pins, checkpoint continuity, original ledger and target RunId. Stop the reference and start the original cluster only with the separate corresponding approvals before attempting target execution. Keep feature gates off. Connection-loss recovery, older baseline runtime compatibility and ledger-aware deployment rehearsal remain open.

### Phase 11F.2.1 — Retry on a fresh reference

The first reference `b4247a03-fd30-49cd-bc0c-960121ab0e70` passed stages 0–5 in the wrapper, which retained the records in memory. Stage 6 failed at `facilities_owner_id_fkey`, before COMMIT. Its hardening SQL and fixtures share one outer transaction, so the expected result is full stage 6 rollback. The actual failed-cluster schema has not been queried. The replacement fixtures create the legacy approved request and OwnerProfile at stage 6, and an ADMIN-provisioned profile for an exclusive OWNER at stage 9. Stage 9 publishes synthetic Facility terms before inserting the corresponding TERMS_V2 series. Explicit IDs, savepoint rollback and the clean checkpoint comparison remain in force.

Keep the original M3 target stopped. After authorization to stop the failed reference, repeat the Phase 11F.1 command block with a new evidence directory and a new reference RunId. Replace `Invoke-Cluster Stop $targetRoot $targetId` with the following stop action. Keep both old cluster directories and their log files.

```powershell
$failedId = 'b4247a03-fd30-49cd-bc0c-960121ab0e70'
$failedRoot = Join-Path 'E:\BOOKING_REHEARSAL' ("phase11b-" + $failedId)
Invoke-Cluster Stop $failedRoot $failedId
```

The wrapper claims an empty evidence directory and writes `stage-00.json` through `stage-09.json` exclusively as each matching stage completes. It validates identity and checkpoint continuity before recording a stage. Native failures produce a separate stage failure file with the sanitized category, SQLSTATE if available and exit code. The accepted prefix survives later errors. Only a complete batch produces `reference.json`, which then feeds the unapproved draft generator. A failed or interrupted batch requires review before another run. Do not rerun committed stages on the failed reference or fabricate the missing records from its final state.

## Phase 11F.3 — Completed reference and target handoff

Reference `e211c6e1-cf2f-4a9f-ba0a-7e3f150debca` completed all ten stages. Offline review matched each stage file with `reference.json`, regenerated the same draft in memory, verified all SQL pins and checkpoint continuity, and confirmed the three original ledger rows and timestamps. Final raw checkpoint: `1f1e975671e10f29985ea6b0a0c658b67a948a39fed15dbf8a9fa6792d6ee82a`.

| Reviewed input | SHA-256 |
| --- | --- |
| `reference.json` | `2b573b8c034c6c16ea9ab31753c97cc4f61bb86453386d04d16506e583661806` |
| `successor.draft.json` | `3a451cd526b33a9293923339c7302322a6df0da938026de80bccc5f380c57ec6` |

All object identities and diff categories matched the pinned SQL inventory. The only row-count additions were two empty tables, `booking_reconciliation_events` and `image_assets`. The two M9 NULL-conflict counts were zero at stages 5 and 6. Stages 6 and 9 reported `PASS_ROLLED_BACK`, which the runner emits only after the synthetic CHECK tests and clean-checkpoint comparison pass. Stage 7 added Terms fields, contract checks and two immutability triggers, stage 8 widened the role CHECK to CUSTOMER/OWNER/ADMIN, and stage 9 added OwnerProfile provenance with FK, CHECK and trigger. The reviewed evidence shows no change to the CourtSlotLock primary key, its unique booking-slot index or the other slot-lock metadata. The M3 backup contains zero business rows, including bookings, payment proofs and refunds. This rehearsal verifies historical schema and the observed empty baseline. Preservation of populated historical records and application authorization require successor integration tests.

The draft is ready for separate operator approval. The following is the **target execution** workflow. Run it only after approving the manifest copy, stopping the completed reference, starting the original target, all ten target stage indices and both rollback-only fixture runs. Use Windows PowerShell 5.1 in the approved encrypted and restricted workspace. The wrapper pins both reviewed inputs, makes a separate approved copy and records its hash, verifies the original raw M3 checkpoint, and writes each successful target stage before calling the next stage or fixture. It stops on any error. Keep all recorded evidence and verify current state before deciding how to resume. Keep runtime gates off.

```powershell
Set-Location -LiteralPath 'C:\path\to\project'
$env:PHASE11B_ENCRYPTED_STORAGE_VERIFIED = 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE'
$stageApprovals = @(0..9 | ForEach-Object { "I_APPROVE_PHASE11B_MIGRATE_$_" })
$fixtureApprovals = @('I_APPROVE_PHASE11B_TARGET_FIXTURE_6','I_APPROVE_PHASE11B_TARGET_FIXTURE_9')
& '.\backend\scripts\run-phase11b-target.ps1' `
    -ManifestApproval 'I_APPROVE_PHASE11B_SUCCESSOR_MANIFEST_11F3' `
    -ReferenceStopApproval 'I_APPROVE_PHASE11B_STOP' `
    -TargetStartApproval 'I_APPROVE_PHASE11B_START' `
    -StageApprovals $stageApprovals -FixtureApprovals $fixtureApprovals
```

The wrapper prompts for the original target's local SCRAM password and clears it in `finally`. It leaves the reviewed source evidence and draft untouched. Target evidence is saved to the new `phase11b-target-evidence-<GUID>` under the restricted rehearsal parent. After stage 9 and its fixture pass, the separate isolated application workflow is the next gate. No hosted database or real migration ledger is involved.

## Phase 11G — Target closure and isolated application integration

The target `6f58d016-f790-4786-84b3-ba6147523e70` completed all ten independently reviewed stages. The approved manifest SHA-256 is `2d13ad59e05f0a36920be201e24d9820827ce773a69d0204aee4c981d3918743`. The evidence directory `phase11b-target-evidence-984bcb80-2744-4a7d-9161-530b2edb73a7` contains the initial M3 verification, ten matching stage records, and successful rollback-only fixtures at stages 6 and 9. The final raw checkpoint is `1f1e975671e10f29985ea6b0a0c658b67a948a39fed15dbf8a9fa6792d6ee82a`. Evidence was verified offline. The reference rehearsal and target migration do not need to run again.

`run-phase11b-app.js` pins this approval and target. It generates only into the isolated workspace and uses the reviewed final checkpoint before fixture writes. Regular fixture cleanup runs in the test's `finally` with the run approval. A recovery cleanup is separately authorized. Run the following in PowerShell 5.1 after authorizing PREPARE, RUN (including automatic scoped cleanup) and the read-only checkpoint check. Leave `$cleanupApproved` false unless recovery cleanup is also explicitly approved. An interrupted or failed suite must remain recorded as failed even if recovery produces a clean checkpoint.

```powershell
Set-Location -LiteralPath 'C:\path\to\project'
$ErrorActionPreference = 'Stop'
$cleanupApproved = $false
$env:PHASE11B_RUN_ID = '6f58d016-f790-4786-84b3-ba6147523e70'
$env:PHASE11B_CLUSTER_ROOT = 'E:\BOOKING_REHEARSAL\phase11b-6f58d016-f790-4786-84b3-ba6147523e70'
$env:PHASE11B_ENCRYPTED_STORAGE_VERIFIED = 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE'
$env:PHASE11B_BUNDLE_DIRECTORY = 'C:\path\to\local-backups\phase11b'
$env:PHASE11B_EVIDENCE_SHA256 = '256BE77EFE6FAD1AA356D4A0C6D2FA34142B492C17B95E96D1CE24E770160CAC'
$env:PHASE11B_METADATA_SHA256 = '5368FBCA9C8B08DE8B26036BD6FFEE19014D61720554C89968E8E44A88B3987C'
$env:PHASE11B_REFERENCE_EVIDENCE = 'E:\BOOKING_REHEARSAL\phase11b-evidence-49dfc610-e093-4fce-aea9-bb1c863580f1\reference.json'
$env:PHASE11B_MANIFEST = 'E:\BOOKING_REHEARSAL\phase11b-target-evidence-984bcb80-2744-4a7d-9161-530b2edb73a7\successor.approved.json'
$env:PHASE11B_MANIFEST_SHA256 = '2d13ad59e05f0a36920be201e24d9820827ce773a69d0204aee4c981d3918743'
$runEvidence = Join-Path 'E:\BOOKING_REHEARSAL' ('phase11b-app-evidence-' + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $runEvidence | Out-Null
Write-Host "Application evidence: $runEvidence"
function Invoke-AppStage([string]$Stage, [string]$Approval, [string]$Runner = 'run-phase11b-app.js') {
    $env:PHASE11B_APPROVAL = $Approval
    $stdout = & node (Join-Path 'backend/scripts' $Runner) $Stage 2>$null
    $resultCode = $LASTEXITCODE
    $report = $null
    try { $report = ($stdout -join "`n") | ConvertFrom-Json } catch { }
    $record = [ordered]@{stage=$Stage; exitCode=$resultCode; report=$report}
    ConvertTo-Json -InputObject $record -Depth 15 | Set-Content -LiteralPath (Join-Path $runEvidence "$Stage.json") -Encoding UTF8
    return $resultCode
}
$secret = $null
$ptr = [IntPtr]::Zero
try {
    if ((Invoke-AppStage prepare 'I_APPROVE_PHASE11B_APP_PREPARE') -ne 0) { throw 'Application prepare failed. Inspect saved evidence.' }
    $secret = Read-Host 'Password for original phase11b_local target' -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $env:PHASE11B_LOCAL_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $runCode = Invoke-AppStage run 'I_APPROVE_PHASE11B_APP_RUN'
    $cleanCode = Invoke-AppStage check-app-clean 'I_APPROVE_PHASE11B_CHECK_APP_CLEAN' 'run-phase11b-local.js'
    if ($cleanCode -ne 0 -and $cleanupApproved) {
        Move-Item -LiteralPath (Join-Path $runEvidence 'check-app-clean.json') -Destination (Join-Path $runEvidence 'check-before-recovery.json')
        if ((Invoke-AppStage cleanup 'I_APPROVE_PHASE11B_APP_CLEANUP') -ne 0) { throw 'Scoped fixture cleanup failed.' }
        $cleanCode = Invoke-AppStage check-app-clean 'I_APPROVE_PHASE11B_CHECK_APP_CLEAN' 'run-phase11b-local.js'
    }
    if ($cleanCode -ne 0) { throw 'Clean successor checkpoint was not verified. Retain evidence and stop.' }
    if ($runCode -ne 0) { throw 'Application integration failed. The clean state is verified; review run.json.' }
} finally {
    Remove-Item Env:PHASE11B_LOCAL_PASSWORD,Env:PHASE11B_APPROVAL -ErrorAction SilentlyContinue
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    if ($null -ne $secret) { $secret.Dispose() }
}
```

The reporter emits scenario names, outcomes and selected error codes. It does not print database exceptions, SQL, fixture rows or credentials. `check-app-clean` compares the authenticated target with the recorded final raw ledger, catalog, table inventory and row counts. The existing digest tracks sequence definitions. It does not track current sequence positions, which Prisma fixture allocation can advance. Scoped cleanup does not reset sequences. These are isolated service/Prisma tests with synthetic sessions. HTTP/browser acceptance, populated production history, COMMIT connection-loss recovery and ledger-aware deployment rehearsal remain separate evidence.

### Phase 11G.1 — Diagnose before retry

Keep `phase11b-app-evidence-4f14642b-ec1b-43ec-92c9-8085d07a3c83`. Its timestamps on 27 November 2026 were 12:10:03 +07 for prepare PASS, run FAIL and clean-check FAIL. Both failed reports were null. The target log shows a password-authentication failure at 12:11:35.839 +07. That later entry cannot be attributed to either original subprocess from the recorded evidence. A later native psql authentication and read-only transaction passed per operator evidence. Existing workspace schema/support files and test scripts matched the repository, and the generated client entry point was present when checked offline.

Use the following wrapper in place of the Phase 11G block for this retry. It writes a fresh evidence directory and records each subprocess even if it stops before the test reporter. The clean checkpoint JSON reports the failed phase, a fixed category, SQLSTATE or allowlisted Node code when available, and rollback outcome. The app precheck propagates that record. No secrets or raw child stderr are saved.

```powershell
Set-Location -LiteralPath 'C:\path\to\project'
$env:PHASE11B_ENCRYPTED_STORAGE_VERIFIED = 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE'
& '.\backend\scripts\run-phase11b-app-diagnostic.ps1' -Approval 'I_APPROVE_PHASE11B_CHECK_APP_CLEAN'
```

For a combined run with separately approved integration, add `-IntegrationApproval 'I_APPROVE_PHASE11B_APP_RUN'` to the same command. The wrapper prompts once for the existing local password, stops if the initial checkpoint or rollback cannot be confirmed, reuses the verified prepared workspace, saves the application result, and checks the clear checkpoint again. It runs no recovery cleanup. Ordinary fixture cleanup inside the integration test remains part of RUN approval. Keep the past failed evidence even after a successful retry.

The executable tests use real PostgreSQL transactions and Prisma queries for shared pending limits, contention for one court slot, CourtBlock conflicts, recurring atomic failure and cancellation, one-time Terms recovery and cancellation, historical V2/V3 constraint behavior, legacy proof/refund preservation, Admin/Owner association rules, Facility notification rollback and concurrent deduplication, and Terms-only/legacy-only/mixed analytics. A writer rollback is injected inside an actual interactive transaction before commit. Discarding a response and looking up the UUID exercises the recovery contract. It does not introduce actual network loss at commit.

This is a SQL rehearsal with the original M1?M3 ledger. It does not use the runtime entry point or migration commands. The isolated workspace includes no executable migrations or migration scripts. Application integration here covers the successor only; earlier baseline compatibility still needs distinct clients and the existing baseline-specific tests on separately verified disposable targets. Deployment requires a separate ledger-aware rehearsal from the verified actual deployment baseline and the exact deployable migration artifacts, with an as-applied ledger and matching checksums. Do not use migrate resolve to disguise the SQL rehearsal history.

Offline verification: JS and PowerShell syntax PASS; 47 targeted tests PASS; direct integration invocation without approval blocks before any connection; inventory hashes match. Isolated client generation and all PostgreSQL scenarios remain NOT RUN.

### Phase 11G.2 — Recurring Owner scenario correction

The saved Phase 11G.2 evidence has 10 passing scenarios out of 11 and a failed parent suite. Both clean checks matched the expected successor checkpoint and reported rollback PASS. The only server-log error during the failing scenario was the intentional recurring terms immutability probe. The old isolated workspace confirms the scenario read `first.id` and `second.id` from a response whose occurrence DTO supplies `booking_id`. The first lock-count helper called `BigInt(undefined)` before sending a Prisma query or invoking cancellation. The reporter omitted the TypeError and rejected three static names containing commas.

The corrected scenario reads the exact occurrence DTO IDs, asserts the confirmed states and lock counts, then checks the selected cancellation, unaffected sibling, notifications and absence of new financial records. The reporter emits registered scenario names, allowlisted failure step IDs and codes, and the integration test line number when available. The offline checks passed 74/74, including real Node test-runner reporting of the reproduced TypeError and a failed assertion, plus mocked service coverage for the confirm/cancel contract. PowerShell 5.1 parsing and invalid PREPARE approval rejection passed. The corrected PostgreSQL integration remains NOT RUN.

The new isolated workspace is `phase11b-app-11g2` under the existing verified cluster root. The old `phase11b-app` and the prior evidence remain available. After the operator authorizes the clean check, local workspace preparation and integration, use the combined command below. It prompts once, saves results per stage, requires the clean checkpoint before PREPARE and RUN, then checks it again following RUN. If a previous PREPARE succeeded in the new workspace, omit `-PrepareApproval` to reuse the hash-checked workspace. A failed run does not trigger recovery cleanup.

```powershell
Set-Location -LiteralPath 'C:\path\to\project'
$env:PHASE11B_ENCRYPTED_STORAGE_VERIFIED = 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\backend\scripts\run-phase11b-app-diagnostic.ps1' `
    -Approval 'I_APPROVE_PHASE11B_CHECK_APP_CLEAN' `
    -PrepareApproval 'I_APPROVE_PHASE11B_APP_PREPARE' `
    -IntegrationApproval 'I_APPROVE_PHASE11B_APP_RUN'
```

After the integration report and both clean checks pass, prepare a separate disposable loopback database with the reviewed successor schema and a separate application workspace. Verify its identity before loading synthetic Admin, Owner and Customer accounts and a bookable facility with a court, prices and published terms. Start a separate API and frontend against that database with matching local origins, isolated credentials and external providers disabled. Begin with read-only checks in [Phase 10 Live UAT](../uat/PHASE_10_LIVE_UAT.md). Use separately approved fixture writes for the single and recurring booking journeys. Keep the verified successor target out of interactive UAT.
