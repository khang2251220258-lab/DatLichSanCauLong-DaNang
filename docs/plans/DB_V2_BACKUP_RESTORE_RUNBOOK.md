# DB-R02 — Runbook backup và restore cô lập

Tất cả lệnh bên dưới là mẫu cho operator sau phê duyệt riêng. Xác minh lại engine/tool compatibility và source identity trước khi chạy. Artifact staging tám pin chỉ phục vụ staging; production cần backup actor và phạm vi được duyệt riêng. Dừng nếu actor có RLS-filtered reads hoặc không thể chứng minh coverage. Không cấp BYPASSRLS hoặc thay quyền để chạy qua gate trong task này.

## Định danh, bảo mật, scope

Pin project ref/host/port, database, actor, fingerprint, CA và TLS verify-full. Xác minh database là nguồn đã phê duyệt, dùng actor backup chuyên dụng có quyền đọc đủ tables/sequences/ledger; ghi rõ RLS, grant LO/extension/global coverage và giới hạn Supabase. Không dùng generic DATABASE_URL. Vault mã hóa at rest, ACL riêng, đường dẫn mới không overwrite. Credentials nhập qua prompt hoặc secret manager cục bộ, không nằm trong args/blob báo cáo. Đặt retention/expiry, ACL, người chịu trách nhiệm và vị trí hash độc lập trước khi chạy; ghi nhận việc lưu password hashes và các token/session lịch sử trong archive.

## Lệnh mẫu PowerShell

Dùng client native tương thích. Chạy qua runner đã review để pin snapshot giữa ledger/catalog/counts và dump. Lệnh sau thể hiện các tham số được phép; không dùng lệnh độc lập để tuyên bố cùng snapshot. Ở nguồn, phiên auditor/backup mở REPEATABLE READ READ ONLY, đối chiếu identity, export snapshot, giữ mở tới khi dump xong và ROLLBACK. Tạo catalog/role-grant/extension manifest bằng truy vấn chỉ đọc đủ phạm vi trong phiên này, lưu cùng ledger và row counts.

    $Pg = '<approved-pg-bin>'
    $Vault = '<new-encrypted-vault>'
    $env:PGSSLMODE = 'verify-full'
    $env:PGSSLROOTCERT = '<approved-source-ca-file>'
    $env:PGCONNECT_TIMEOUT = '8'
    & "$Pg\pg_dump.exe" --host '<source-host>' --port '<port>' --dbname '<source-db>' --username '<backup-role>' -W --format=custom --snapshot '<exported-snapshot-id>' --file "$Vault\source.dump"
    if ($LASTEXITCODE -ne 0) { throw 'Dump failed' }
    & "$Pg\pg_restore.exe" --list "$Vault\source.dump" | Set-Content -LiteralPath "$Vault\source.toc" -Encoding UTF8
    if ($LASTEXITCODE -ne 0) { throw 'TOC failed' }
    Get-FileHash -Algorithm SHA256 -LiteralPath "$Vault\source.dump","$Vault\source.toc","$Vault\ledger.json","$Vault\catalog.json","$Vault\acl-extensions.json"

Chỉ chọn schema/tables khi phạm vi archive đã được chốt và TOC chứng minh đủ dependency. PostgreSQL dump theo DB giữ schema/data/ledger và ACL trong phạm vi hỗ trợ; các global roles/grants, extension availability, provider-managed objects cần manifest hoặc export riêng được nhà cung cấp hỗ trợ. Không tự động restore roles/ACL managed lên target. Nếu archive hoặc evidence có mục thiếu, ghi CLEAR COVERAGE GAP và dừng trước cutover tới khi có quyết định. Kiểm tra SHA-256 từ kênh độc lập trước restore, chỉ restore vào database thử nghiệm khác nguồn, đã định danh và trống.

    $env:PGSSLROOTCERT = '<approved-restore-ca-file>'
    & "$Pg\pg_restore.exe" --host '<isolated-restore-host>' --port '<restore-port>' --dbname '<isolated-empty-db>' --username '<restore-role>' -W --exit-on-error --single-transaction --no-owner --no-privileges "$Vault\source.dump"
    if ($LASTEXITCODE -ne 0) { throw 'Restore failed' }
    Remove-Item Env:PGSSLMODE,Env:PGSSLROOTCERT,Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue

Restore với ownership/ACL local đã duyệt là phương án rehearsal; so phần khác nhau trong report và kiểm tra khả năng phục hồi quyền theo manifest. Đối chiếu ledger, table/column, PK/FK/unique/partial indexes, CHECK, triggers, sequences/values, function signatures, row counts và thử đọc dữ liệu bảo vệ bằng role phù hợp. Mọi hash phải đối chiếu; dump/TOC đọc được chưa chứng minh restore thành công.

## Storage assets và cutover

Manifest FacilityImage (32 reference theo DB-R01) và tất cả avatar hiện có: entity/ID, column, provider, scope hoặc namespace, object reference nội bộ, revision/digest nếu hỗ trợ, quyền delivery, trạng thái tồn tại, license/disclosure có chứng cứ, bảo toàn location/copy và test sau restore. Kiểm kê object duy nhất và references riêng. Không công khai private identifier hoặc URL ký. Bảo toàn origin và quyền truy cập để cả source lẫn target có thể hiển thị trong cửa sổ rollback. Dùng tài khoản storage tách biệt nếu rehearsal cần đọc, chặn thao tác destroy/upload vào provider thật.

Quay lui trước khi mở writer có thể chuyển traffic về source đã bảo toàn sau kiểm tra. Sau khi có booking V2, freeze writer và đối soát/backup dữ liệu mới trước khi quyết định chuyển ngược; rollback app không đảo dữ liệu. Giữ nguồn và archive theo retention, chỉ dọn bằng phê duyệt riêng.

Gates: production read/backup authorization → encrypted archive → isolated verified restore → retained import rehearsal → deployment rehearsal → cutover approval. READY_FOR_DEPLOYMENT: NO.
