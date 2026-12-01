# Phase 16 — Hosted runtime và dữ liệu cơ sở

## Quyết định hiện hành — bộ dữ liệu chính

50 cơ sở và 173 sân trở thành dữ liệu vận hành chính. Nội dung preview-only và cơ sở demo riêng bên dưới lưu lịch sử quyết định cũ. Theo hợp đồng Facility Phase 16, chuẩn bị successor M14 chỉ đổi CHECK metadata, sau đó import chính xác 50 mã ở DRAFT, với BOOKABLE và disclosure mô phỏng. Cần approval hiện hành trước khi công khai và kiểm tra booking. Giữ nguyên 13 migration đã deploy và checkpoint Phase 15.

## Bằng chứng hậu triển khai

Phase 15 deploy thành công theo các stage do operator cung cấp. Runner đã báo cleanup COMMITTED, migration deploy PASS, Owner conversion PASS và yêu cầu giữ dừng ghi, tắt feature gates. Không chạy lại cleanup hoặc migration. [Phiếu thực thi Phase 15](./PHASE_15_FINAL_RELEASE_PACKAGE.md).

[SQL hậu triển khai](./phase16-hosted-schema.read-only.sql) dùng `production_auditor` qua TLS verify-full từ psql. Trong giao dịch repeatable read chỉ đọc, kiểm đủ 13 checksum và trạng thái ledger, 27 bảng khớp model mapping, CHECK, trigger, PK/unique/FK của court_slot_locks, nền rỗng sau cleanup và vai trò của các tài khoản đã ghim. Kiểm tra 18 CUSTOMER, 3 OWNER, 2 ADMIN, hai Admin 297/1074 ACTIVE và thu hồi session của Owner 298/299/639. User 1071/1072 vẫn CUSTOMER. Không xuất credential hoặc dữ liệu người dùng. SQL kết thúc ROLLBACK. Có thể truyền thêm biến psql `runtime_role` để kiểm kê quyền hiệu lực của role runtime đề xuất. Đối chiếu báo cáo đó với quyền cần cho từng module đã được phép bật và xác minh TLS bằng chính actor runtime trước khi báo PASS.

Offline: 13 pin ledger đối chiếu chính xác với inventory successor và M2 hosted, truy vấn catalog/ACL chạy chỉ đọc được trên PostgreSQL cục bộ. Guard hosted vẫn có hiệu lực trong SQL lưu trong repo. Codex chưa kết nối hosted để chạy bản SQL này.

## Runtime

- Backend dùng Prisma adapter pg (CLI và package Client 7.10.1). `getPostgresConfig` yêu cầu CA và bật `rejectUnauthorized: true`. Cấu hình cục bộ đã kiểm tra không khớp direct endpoint sanCauLong và chưa khai báo đường dẫn CA riêng trong env. Không sao chép URL audit, migrate hoặc dotenv cũ vào runtime.
- Prisma Client 7.10.1 trong workspace đã được sinh lại từ `backend/prisma/schema.prisma`. Artifact lúc chạy cần dùng Client được sinh từ cùng schema và lockfile, có đủ 27 model, `accepted_terms_revision` và `provisioning_source`.
- Xác nhận một role runtime riêng với quyền cần cho các module mở, cấp quyền chỉ khi duyệt riêng. Xác minh không có quyền tạo schema/database, sở hữu bảng, grant option, membership leo quyền hoặc bypass RLS. Runtime cần schema USAGE và quyền ứng dụng phù hợp, bao gồm quyền cấp ID cho sequence khi thực sự bật writer. Cấu hình `DATABASE_URL` và `DATABASE_CA_PATH` từ backend secret/config store, không dùng `postgres` hoặc `production_auditor`. Xác minh TLS và danh tính thực tế sau khi kết nối.
- Kiểm tra `GET /api/v1/health` và `GET /api/v1/ready` trên runtime đã ghim đích. Health kiểm tra tiến trình. Readiness hiện chỉ chạy SELECT 1. Cả hai điều kiện cần thêm kiểm tra Client, quyền runtime và định tuyến Customer/Owner/Admin trước khi bật gate.
- Giữ writers paused và các cờ tắt. Sau xác minh schema và quyền mới xét `EXCLUSIVE_ROLES_SCHEMA_VERIFIED`, `BOOKING_TERMS_V2_SCHEMA_VERIFIED`, `BOOKING_TERMS_V2_ENABLED`, rồi `RECURRING_V3_DIRECT_ENABLED` sau smoke recurring được phê duyệt. Không có runtime hosted đã được xác minh trong lượt này.

## Lịch sử — phương án chỉ xem trước đã được thay thế

Phạm vi đề xuất: đúng **50 facilities** (`DEMO-FAC-001` đến `DEMO-FAC-050`), **173 courts** (key ổn định theo facility và ordinal), **50 price rules** theo giờ mở/đóng và giá CSV, **50 Terms preview** theo bản rehearsal. Nguồn CSV SHA-256 `2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08`. Tái tạo danh sách chính xác bằng `node backend/scripts/prepare-facility-integration.js`. Reuse rehearsal Phase 14.6 đã xác minh idempotency và số lượng, không dùng role giả, phường gán tạm hay số điện thoại placeholder của rehearsal trên hosted.

Đầu vào cần operator duyệt:

1. ID Owner demo chuyên dụng có role OWNER/ACTIVE và OwnerProfile provenance hợp lệ, cùng phép gán cho đủ 50 external key. Dùng flow Admin tạo Owner/gán cơ sở hiện có sau phê duyệt, không mặc định dùng Owner lịch sử.
2. Bằng chứng phường hiện hành cho bảy ID chưa đủ căn cứ trong manifest: 006, 019, 020, 036, 044, 046, 048. Giữ nguyên các địa chỉ gốc và phân loại mô phỏng.
3. Số điện thoại demo do operator kiểm soát, Zalo tùy chọn nếu được duyệt, và nội dung Terms preview có revision rõ. Nội dung preview nêu rằng cơ sở là mô phỏng, chỉ để xem trước và không nhận đặt sân.
4. Duyệt đúng giao dịch import theo exact key. Trước ghi kiểm tra trùng external key hoặc tên/địa chỉ chuẩn hóa. Nếu chỉ khớp một phần, dừng. Nếu toàn bộ đã tồn tại, so sánh từng quan hệ và ID trước khi kết luận idempotent. Phạm vi không gồm booking, locks, payment, bảng tiện ích chưa có chứng cứ hoặc FacilityImage.

Branch này dùng bốn SVG dự án đã có hoặc placeholder có nhãn minh họa. Giữ 46 WebP ngoài import đến khi quyền sử dụng và mapping được xác nhận. Ảnh không chặn import preview.

Record mới dự kiến DRAFT/PREVIEW_ONLY, data_classification SYNTHETIC_GRADUATION_DEMO, sân INACTIVE. DB CHECK giữ record synthetic ở PREVIEW_ONLY. Công khai từng cơ sở, nếu được duyệt, phải đi qua Owner submit và Admin approve theo flow hiện hành. Không dùng việc duyệt hiển thị để mở booking. Giữ hybrid catalog đến khi từng external key và ID tương ứng được xác minh bằng API public list/detail. Dùng mapping cutover v2 đã có để ẩn đúng preview trùng và giữ preview chưa xuất hiện. Chỉ bật API-only khi đủ 50 mapping được xác minh. Chưa có import hosted hoặc ACL mutation.

## Runtime integration — cập nhật sau xác minh hosted

Operator đã chạy audit hậu triển khai và nhận PASS cho ledger, bảng, cleanup state, vai trò, thu hồi session, CHECK, trigger và khóa sân, kết thúc ROLLBACK. Không chạy lại migration, cleanup hoặc audit schema. Prisma Client cục bộ đã generate với CLI 7.10.1 và config chỉ chứa đường dẫn schema, không có datasource. Đã kiểm tra DMMF có đủ 27 model, `Booking.accepted_terms_revision`, `BookingSeries.accepted_terms_revision` và `OwnerProfile.provisioning_source`. Không chỉnh schema, lockfile hoặc `.env`.

Wrapper `backend/scripts/run-phase16-runtime-probe.ps1` nhận tên và mật khẩu role runtime hiện hữu, chỉ truyền credential vào tiến trình chạy và xóa sau khi thoát. Runner dùng đúng direct host, port 5432, db postgres và CA đã chỉ định, xác minh TLS, phiên và ACL bằng chính actor runtime. Tạo Express listener loopback ngắn hạn chỉ có health/readiness, dùng Prisma adapter thật với mặc định giao dịch chỉ đọc, kiểm tra trực tiếp projection các cột mới. Probe không chạy login vì login tạo session. Chưa xác minh credential hoặc sự tồn tại của role runtime trên hosted. Role `production_catalog_reader` dành cho chế độ catalog-only; không dùng cho full runtime.

Kiểm chứng cục bộ: PowerShell 5.1 `-OfflineCheck`, `node --check` và `git diff --check` PASS. Năm file test về chuẩn bị dữ liệu, dry-run import, production gates và phạm vi catalog PASS 28/28. Probe hosted chưa chạy.

Chạy từ PowerShell bằng role runtime chuyên dụng đã có sẵn:

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File 'C:\path\to\project\backend\scripts\run-phase16-runtime-probe.ps1'
```

Danh mục quyền ứng viên cho lõi Business Scope V2 nằm trong `runtimeTableRequirements` và `runtimeIdTables` của runner (61 cặp bảng/quyền và 14 sequence cấp ID). Dùng danh mục này để đối chiếu trước khi xin duyệt quyền:

- SELECT trên bảng hồ sơ, session, quản lý sân, availability, booking/series, notification và các bảng mà Admin kiểm tra phụ thuộc. Payment proofs, refunds và reconciliation history thuộc phần đọc lịch sử; chưa xin quyền ghi financial legacy.
- INSERT/UPDATE giới hạn theo bảng được writer hiện hành dùng. DELETE cho tác vụ xóa tài khoản đủ điều kiện, thay bộ tiện ích/giá, xóa ảnh, gỡ block và nhả đúng slot lock. UPDATE trên bảng tham gia row locking là quyền cần xem xét cùng truy vấn FOR UPDATE.
- USAGE public và USAGE trên 14 sequence gắn ID được INSERT. Runner đối chiếu mapping bằng `pg_get_serial_sequence` và chặn SELECT, UPDATE hoặc quyền cấp lại trên sequence.
- Chỉ dùng routine chuẩn PostgreSQL ở runtime. Hai trigger Terms snapshot và OwnerProfile provenance chạy theo quyền invoker và cần quyền bảng tương ứng. Không yêu cầu grant EXECUTE trực tiếp vào trigger functions hay routine SECURITY DEFINER. Runner chặn executable SECURITY DEFINER trong public, quyền sở hữu relation, CREATE, role membership, grant option trên bảng/cột/sequence và quyền public dư so với danh mục. Một lần probe PASS không thay thế smoke hành vi writer sau phê duyệt.

## Lịch sử phương án preview và nguồn đối chiếu phường

Phạm vi CSV: 50 facilities, 173 courts, 50 price rules, 50 Terms phiên bản preview. Ghim 50 external key hiện có, giữ tên sân, giờ hoạt động và giá từ CSV. Cần operator duyệt đồng thời: Owner demo ACTIVE và ID gán, số điện thoại do operator kiểm soát (Zalo tùy chọn), nội dung Terms và phường, dùng SVG dự án/placeholder, cùng thứ tự Owner submit → Admin approve → xác minh API list/detail → selective cutover. Các dòng vẫn có thể công khai để xem trước sau khi đủ điều kiện hiển thị.

Đề nghị Terms preview: “Đây là cơ sở mô phỏng dùng để minh họa tìm sân. Giờ và giá hiển thị là dữ liệu demo. Cơ sở này chỉ để xem trước và không tiếp nhận yêu cầu đặt sân. Không chuyển tiền theo nội dung minh họa.” Không đưa placeholder điện thoại từ rehearsal lên hosted.

| Key | Phường đề xuất / trạng thái |
|---|---|
| 006 | An Hải, suy luận theo khu An Đồn. Cần xác nhận đúng Đường số 6 trong KCN trước import. |
| 019 | Thanh Khê là ứng viên theo địa chỉ 107 Trường Chinh được ghi là Thanh Khê Đông, nhưng CSV ghi Hòa Khê. Chờ xác nhận mâu thuẫn. |
| 020 | Hòa Cường, có hồ sơ của phường ghi đúng 275 Nguyễn Tri Phương. Vì CSV ghi Hòa Thuận Đông, đề nghị duyệt sửa nhãn phường trong manifest, giữ CSV. |
| 036 | Ngũ Hành Sơn, tài liệu thành phố đặt đoạn đến Phạm Hữu Nhật trong phường này. Xác nhận vị trí cuối đường theo địa chỉ mô phỏng. |
| 044 | Đề xuất **Phường Sơn Trà**. CSV ghi “25 Hồ Hán Trương, Sơn Trà, Đà Nẵng”. Đơn vị tổ chức sự kiện ghi số 25 đường **Hồ Hán Thương** tại Nại Hiên Đông cũ và nguồn thành phố xác nhận tuyến đường ở Nại Hiên Đông. Nghị quyết 1659 nhập Nại Hiên Đông vào phường Sơn Trà. Giữ nguyên chuỗi CSV và provenance mô phỏng. [Địa điểm do đơn vị tổ chức công bố](https://luma.com/udu75sbr) · [Cổng thông tin Đà Nẵng](https://cttdt.danangportal.gov.vn/vi/web/dng/w/thong-tin-bao-chi-ngay-267-i) · [Nghị quyết 1659, Điều 1 khoản 6](https://congbao.chinhphu.vn/tai-ve-van-ban-so-1659-nq-ubtvqh15-45113-56826?format=pdf) |
| 046 | Hòa Khánh là ứng viên theo tài liệu công trình quanh Tô Hiệu – Bàu Năng 11. Cần kiểm tra số 17 do hồ sơ địa chỉ cũ có dùng Hòa Minh trên cùng đường. |
| 048 | Ngũ Hành Sơn là ứng viên theo hồ sơ mặt bằng Trần Văn Đán của đơn vị sự nghiệp phường. Cần xác nhận đúng số 01B. |

Tham chiếu: [Nghị quyết 1659](https://chinhphu.vn/?classid=2&docid=213991&pageid=27160), [An Đồn – UBND phường An Hải](https://anhai.danang.gov.vn/chi-tiet-tin/group/112/nid/2279/cu-tri-phuong-an-hai-kien-nghi-giai-quyet-tot-cac-van-de-ve-moi-truong-trat-tu-do-thi-va-dau-tu-xay-dung-nha-sinh-hoat-cong-dong-dap-ung-quy-mo-to-dan-pho-moi), [275 Nguyễn Tri Phương](https://hoacuong.danang.gov.vn/documents/1167655/4319939/4073.TCS2.NVDTPC.20.07.2026.signed.signed%281%29.pdf/70db5f17-3e67-4ea7-f2a0-33c922e5d701), [Phạm Hữu Nhật](https://cttdt.danangportal.gov.vn/documents/37638/3140291/336%2Bqd.signed.pdf/ee485c25-b0c9-415a-0604-1b7750b5c14d).

**Booking thật ở buổi bảo vệ:** dữ liệu mang phân loại `SYNTHETIC_GRADUATION_DEMO` bị CHECK M8 và booking service chặn kể cả khi Facility ACTIVE. Dùng ít nhất một cơ sở thật đã xác minh và được phép nhận booking, được Admin gán đúng Owner. Owner cấu hình contact, Terms V2, sân ACTIVE và giá trước khi submit. Admin approve và xác minh eligibility qua API, rồi mới thực hiện smoke booking có phê duyệt. Nếu chỉ có dữ liệu synthetic, chạy thao tác đặt sân trên UAT đã có. Bộ 50 preview giữ provenance và không được chuyển sang bookable bằng cách xóa nhãn.

## Thực hiện runtime từ PowerShell

1. Nếu operator có credential của role ứng dụng chuyên dụng hiện hữu, chạy wrapper ở chế độ mặc định và nhập tên role đó. Chỉ tái sử dụng khi probe trả `PASS`. Nếu role thiếu hoặc dư quyền, giữ nguyên ACL và xem kết quả trước khi chọn role khác.
2. Khi xác nhận không có role phù hợp, xuất và duyệt kế hoạch cục bộ dưới đây. Kế hoạch được sinh từ cùng danh mục 61 quyền bảng và 14 sequence mà probe kiểm tra. Các lệnh ghi nằm sau bước phê duyệt riêng về tạo `booking_runtime` và toàn bộ GRANT trong kế hoạch.

```powershell
$wrapper = 'C:\path\to\project\backend\scripts\run-phase16-runtime-probe.ps1'
$planPath = Join-Path $env:TEMP ('booking-runtime-' + [Guid]::NewGuid().ToString('N') + '.psql')
$sql = & powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File $wrapper -PrintProvisioningPlan
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_PLAN_GENERATION_FAILED' }
[IO.File]::WriteAllText($planPath, ($sql -join [char]10), [Text.UTF8Encoding]::new($false))
Get-FileHash -LiteralPath $planPath -Algorithm SHA256
Get-Content -LiteralPath $planPath
```

3. Sau khi phê duyệt nội dung và hash, chạy từ cùng cửa sổ PowerShell, trên console tương tác. Đối chiếu lại hash trước khi chạy. `psql -W` hỏi mật khẩu admin. `\password` hỏi mật khẩu mới hai lần và gửi verifier SCRAM cho PostgreSQL. Lưu credential vào kho secret của operator. Không đặt mật khẩu trong lệnh hay file kế hoạch.

```powershell
$expectedHash = Read-Host 'SHA256 cua ke hoach da duyet'
if ((Get-FileHash -LiteralPath $planPath -Algorithm SHA256).Hash -ne $expectedHash) {
    throw 'PHASE16_APPROVED_PLAN_HASH_MISMATCH'
}
$psql = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$target = "host=db.bbjziuzimhvqqxzmsenq.supabase.co port=5432 dbname=postgres user=postgres sslmode=verify-full sslrootcert='C:\path\to\project/prod-ca-2021 (2).crt' connect_timeout=12"
& $psql -X -W -v ON_ERROR_STOP=1 -d $target -f $planPath
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_PROVISIONING_STOP_REVIEW_REQUIRED' }
& powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File $wrapper
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_RUNTIME_PROBE_BLOCKED' }
```

Kế hoạch tạo role với NOLOGIN trước, kiểm tra quyền của grantor và tên sequence gắn với từng cột ID, rồi cấp CONNECT, USAGE schema và danh sách quyền đã duyệt. Bật LOGIN sau khi thiết lập mật khẩu và commit cùng giao dịch. Role có sẵn làm kế hoạch dừng. Nếu mất kết nối gần COMMIT hoặc probe hậu kiểm bị BLOCKED, kiểm tra role và quyền thực tế trước khi quyết định tiếp, không chạy lại lệnh tạo role.

Kiểm chứng offline trên PowerShell 5.1: kế hoạch có đúng 61 GRANT bảng và 14 GRANT sequence khác nhau, thêm hai quyền cơ sở CONNECT và USAGE. Thứ tự đặt mật khẩu, bật LOGIN và COMMIT khớp kế hoạch. Chế độ offline của probe, kiểm tra cú pháp JS và `git diff --check` PASS. Chưa thực thi kế hoạch SQL hoặc probe trên hosted.

Chỉ đưa credential runtime đã qua probe vào secret store của backend. Ánh xạ secret vào `DATABASE_URL` trỏ direct host và biến cấu hình `DATABASE_CA_PATH` trỏ CA đã dùng trong probe. Cấu hình backend đầy đủ theo `env.js` cần HTTPS origin, `PUBLIC_CATALOG_ONLY=0`, `BOOKING_FLOW_VERSION=3` và `BOOKING_V3_FLOW_VARIANT=DIRECT_OWNER_CONTACT`. Giữ writer dừng và các gate tắt cho đến khi operator xác nhận runtime readiness. Probe chạy listener riêng chỉ có health/readiness, đọc ba cột mới qua Prisma thật và dọn credential khi kết thúc.

## Gói thực thi theo quyết định hiện hành

Kiểm chứng: backend 40/40, frontend 73/73, build vào thư mục tạm, inventory ứng viên 14/14 và kiểm tra offline runtime PASS. Operator đã chạy M14 trên PostgreSQL M13 cô lập ngoài sandbox và nhận `ISOLATED_PASS`. Hosted probe, deploy M14, import và đối chiếu 50 API mapping vẫn chờ thực hiện.

1. Chạy probe runtime hoặc xuất kế hoạch nếu chưa có role phù hợp. SHA-256 kế hoạch quyền UTF-8 LF, không có newline cuối là `ac879dd840c809c9808530a6fafdca8b6f4245980cc861aa13fafd43ab551dad`. Danh mục vẫn là 61 quyền bảng, 14 sequence USAGE và 2 quyền kết nối/sử dụng schema. Booking dùng cùng code path, dữ liệu metadata vẫn ở `facilities`, cách import dùng riêng actor triển khai. Giữ credential triển khai ngoài backend.
2. Chuẩn bị gói Prisma ứng viên từ repository root. M14 `20261128000013_primary_graduation_dataset` có SHA-256 `7864de201ae30e42accbf578e4c820f84ceac760b5b4f1f32da9404fe9a7a279`. Gói sinh 14 thư mục migration, giữ byte của 13 artifact cũ, xuất inventory và giữ `approvedForHosted:false`. Runner Phase 15 thuộc đợt cleanup cũ. Trước triển khai M14 cần phê duyệt đường chạy riêng có kiểm tra exact target, 13 ledger entries hiện tại và inventory 14 pin, dùng Prisma 7.10.1 giữ M2 pair. Không dùng `psql` để áp file candidate ngoài ledger Prisma.

```powershell
Set-Location 'C:\path\to\project'
$migrationDir = Join-Path $env:TEMP ('booking-phase16-migrations-' + [Guid]::NewGuid().ToString('N'))
node backend/scripts/prepare-phase16-primary-import.js --migration-package $migrationDir
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_MIGRATION_PACKAGE_BLOCKED' }
```

3. Duyệt JSON Terms và phường, nhập contact của ba Owner tại console và tạo gói có 50 cover theo mục **Import và kích hoạt có ảnh bìa** bên dưới.

4. Sau M14 và phê duyệt hash import, dùng cùng `$psql` và `$target` TLS trong quy trình runtime SQL ở trên để chạy `& $psql -X -W -v ON_ERROR_STOP=1 -d $target -f $importSql`. Dừng nếu exit code khác 0. SQL kiểm tra 14 ledger pins, trạng thái Owner, key và trùng tên/địa chỉ. Cả lô tạo mới phải có 50 cơ sở DRAFT với Terms, 173 sân ACTIVE và 50 quy tắc giá. Lỗi làm rollback cả lô. Nếu có bản ghi thuộc lô, script dừng để đối soát, kể cả lần chạy lại sau mất kết nối. Chỉ tiến tới approval sau khi xác minh trạng thái lô qua truy vấn đọc.
5. Owner gửi duyệt và Admin duyệt từng cơ sở qua ứng dụng sau khi operator cho phép ghi. Trong phiên hosted chỉ đọc đã xác minh đích, xuất toàn bộ mapping bằng truy vấn sau. Chỉ lưu kết quả mảng 50 phần tử vào JSON. Kết quả trống hoặc `NULL` yêu cầu dừng. Dùng URL API backend đã xác minh sanCauLong, phân trang list và đối chiếu từng detail. Verifier selective-cutover cũ chỉ áp dụng cho local demo.

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
WITH expected AS (
  SELECT 'DEMO-FAC-' || lpad(i::text, 3, '0') AS demo_id
  FROM generate_series(1, 50) AS s(i)
), ready AS (
  SELECT e.demo_id, f.id::text AS facility_id, f.owner_id,
    (SELECT count(*) FROM public.courts c WHERE c.facility_id = f.id AND c.status = 'ACTIVE') AS active_courts
  FROM expected e
  JOIN public.facilities f ON f.external_key = e.demo_id
  JOIN public.owner_profiles o ON o.user_id = f.owner_id
  JOIN public.users u ON u.id = o.user_id
  WHERE f.status = 'ACTIVE' AND f.booking_eligibility = 'BOOKABLE'
    AND f.data_classification = 'SYNTHETIC_GRADUATION_DEMO'
    AND f.booking_terms_revision IS NOT NULL AND f.booking_terms_updated_at IS NOT NULL
    AND NULLIF(btrim(f.booking_terms_text), '') IS NOT NULL
    AND NULLIF(btrim(f.phone), '') IS NOT NULL AND f.opening_time < f.closing_time
    AND u.role = 'OWNER' AND u.status = 'ACTIVE'
    AND f.owner_id = CASE WHEN e.demo_id <= 'DEMO-FAC-017' THEN 298
      WHEN e.demo_id <= 'DEMO-FAC-034' THEN 299 ELSE 639 END
    AND EXISTS (SELECT FROM public.courts c WHERE c.facility_id = f.id AND c.status = 'ACTIVE')
    AND (SELECT count(*) FROM public.courts c WHERE c.facility_id = f.id) =
        (SELECT count(*) FROM public.courts c WHERE c.facility_id = f.id AND c.status = 'ACTIVE')
    AND (SELECT count(*) FROM public.price_rules p WHERE p.facility_id = f.id) = 1
    AND EXISTS (SELECT FROM public.price_rules p WHERE p.facility_id = f.id
      AND p.start_time = f.opening_time AND p.end_time = f.closing_time AND p.hourly_rate > 0)
    AND (SELECT count(*) FROM public.facility_images fi WHERE fi.facility_id = f.id
      AND fi.derivative_variant = 'COVER') = 1
    AND EXISTS (SELECT FROM public.facility_images fi JOIN public.image_assets a ON a.id = fi.image_asset_id
      WHERE fi.facility_id = f.id AND fi.derivative_variant = 'COVER' AND fi.sort_order = 0
        AND fi.is_illustrative AND NULLIF(btrim(fi.disclosure), '') IS NOT NULL
        AND a.permission_status = 'USER_ATTESTED_PERMISSION'
        AND a.external_key LIKE 'PHASE16-COVER-' || e.demo_id || '-%')
)
SELECT CASE WHEN count(*) = 50 AND count(DISTINCT demo_id) = 50
  AND sum(active_courts) FILTER (WHERE owner_id = 298) = 58
  AND sum(active_courts) FILTER (WHERE owner_id = 299) = 59
  AND sum(active_courts) FILTER (WHERE owner_id = 639) = 56
  THEN jsonb_agg(to_jsonb(ready) ORDER BY demo_id) END
FROM ready;
ROLLBACK;
```

```powershell
$mapping = @(Get-Content -LiteralPath (Read-Host 'JSON mapping hosted da xac minh') -Raw | ConvertFrom-Json)
$api = (Read-Host 'API origin cua backend da xac minh').TrimEnd('/')
$keys = @(1..50 | ForEach-Object { 'DEMO-FAC-{0:000}' -f $_ })
if ($mapping.Count -ne 50 -or @($mapping.facility_id | Sort-Object -Unique).Count -ne 50 -or
    (Compare-Object ($keys | Sort-Object) ($mapping.demo_id | Sort-Object))) { throw 'PHASE16_MAPPING_SCOPE' }
$listed = @()
for ($page = 1; $page -le 100; $page++) {
    $result = Invoke-RestMethod -Uri "$api/api/v1/facilities?page=$page&page_size=50" -TimeoutSec 15
    $listed += $result.data
    if ($listed.Count -ge $result.meta.total) { break }
}
foreach ($row in $mapping) {
    if ($row.facility_id -notmatch '^[1-9][0-9]*$') { throw 'PHASE16_MAPPING_ID' }
    $matches = @($listed | Where-Object { $_.external_key -ceq $row.demo_id })
    $detail = (Invoke-RestMethod -Uri "$api/api/v1/facilities/$($row.facility_id)" -TimeoutSec 15).data
    if ($matches.Count -ne 1 -or $matches[0].id -cne $row.facility_id -or
        $detail.id -cne $row.facility_id -or $detail.external_key -cne $row.demo_id -or
        $matches[0].booking_eligibility -cne 'BOOKABLE' -or $detail.booking_eligibility -cne 'BOOKABLE' -or
        $detail.data_classification -cne 'SYNTHETIC_GRADUATION_DEMO' -or !$detail.terms_available -or
        @($detail.gallery).Count -lt 1 -or !$matches[0].cover_image_url -or
        $matches[0].cover_image_url -cne $detail.gallery[0].url -or
        !$detail.gallery[0].asset_external_key -or $detail.gallery[0].is_illustrative -ne $true) {
        throw 'PHASE16_PUBLIC_MAPPING_MISMATCH'
    }
}
'PHASE16_CATALOG_MAPPING_PASS: 50/50'
```

6. Chỉ sau PASS mapping và smoke Customer/Owner/Admin với booking một lần, recurring và slot conflict, build frontend với `VITE_PUBLIC_CATALOG_MODE=api-only`, giữ cờ giới hạn chỉ catalog tắt để auth/booking vẫn có. Xác minh giao diện gắn nhãn mô phỏng và chỉ có một card cho mỗi mã.

### M14 trên M13 cô lập, rồi hosted

Chạy lệnh sau trong PowerShell thông thường ngoài sandbox, tại máy có cluster Phase 14 M13 cô lập. Cluster phải đang dừng, port 55434 trống và operator đồng ý cập nhật đúng cluster cô lập này. Runner Phase 14 xác minh identity/data directory, Prisma 7.10.1 và ledger M13, khởi động chỉ trên loopback, áp dụng đúng M14 bằng Prisma, rồi dừng cluster. File bằng chứng phải là file chưa tồn tại. Nếu runner báo lỗi sau lúc deploy, kiểm tra ledger trước khi thử lại.

```powershell
Set-Location 'C:\path\to\project'
$m14Evidence = Join-Path $PWD.Path 'phase16-m14-isolated.evidence.json'
node backend/scripts/run-phase14-prisma-rehearsal.js m14 $m14Evidence
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_M14_ISOLATED_BLOCKED' }
Get-FileHash -LiteralPath $m14Evidence -Algorithm SHA256
```

Runner so sánh nguyên vẹn 13 hàng ledger, CHECK, index và trigger liên quan booking trước/sau. Fixture chỉ chạy cô lập, cho phép đúng 50 mã BOOKABLE, bắt sáu lỗi metadata bằng CHECK thực tế từ PostgreSQL và kiểm tra PREVIEW_ONLY bị lớp eligibility từ chối. Fixture kết thúc bằng rollback.

Sau `ISOLATED_PASS`, operator duyệt **chỉ M14** theo hash file evidence đã soát, đúng project `bbjziuzimhvqqxzmsenq` và khi writers vẫn dừng. Credential này dành riêng cho migration. Lệnh kiểm tra TLS, 13 ledger pin gồm checksum hosted của M2, quyền và target trước deploy, rồi kiểm tra 14 ledger pin và bất biến sau deploy.

```powershell
$reviewedEvidenceSha256 = Read-Host 'SHA256 artifact ISOLATED_PASS da duyet'
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-hosted-m14.ps1 `
  -IsolatedEvidence $m14Evidence -IsolatedEvidenceSha256 $reviewedEvidenceSha256 `
  -Approval APPLY_M14_ONLY_SANCAULONG_WRITERS_PAUSED
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_M14_HOSTED_BLOCKED_INSPECT_LEDGER' }
```

### Gói duyệt Owner và quyền runtime

Chạy runtime probe đã ghim đích để kiểm tra TLS, quyền hiệu lực, Prisma, health/readiness và trạng thái ba Owner. Trường `owners` chỉ xuất ID, điều kiện OWNER/ACTIVE/OwnerProfile và cờ có mật khẩu local. Cần ba giá trị `eligible:true` trước khi duyệt lô dữ liệu. Xác minh ba phiên Owner thực tế trước khi gửi duyệt cơ sở. Nếu có Owner mất điều kiện, dừng lô và xem lại allocation. SQL import kiểm tra lại và khóa ba User/OwnerProfile theo ID trong giao dịch.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-runtime-probe.ps1
```

| Owner | Mã cơ sở | Cơ sở | Sân |
|---|---|---:|---:|
| 298 | 001–017 | 17 | 58 |
| 299 | 018–034 | 17 | 59 |
| 639 | 035–050 | 16 | 56 |

Chốt phân bổ, bảy phường, Terms ở bước 3, ảnh minh họa và contact riêng của ba Owner trong một lượt duyệt. Sau khi chạy import đã duyệt, mỗi Owner đăng nhập và gửi duyệt các cơ sở thuộc phạm vi mình. Admin xác minh cấu hình rồi duyệt theo API hiện hành. Đối chiếu trạng thái 50 cơ sở và đủ 173 sân với lô đã import trước khi chạy đối chiếu API ở bước 5.

### Receipt M14 và lệnh hosted đã ghim

Đã đọc lại `phase16-m14-isolated.evidence.json`. SHA-256 file là `78e1f3b88dc4fc89ded93c566d874a03ff0fa3d5108bc4863031bb6d5f86dfd7`. Inventory SHA-256 `25bffc2eb6bb7b5df3c1120aeedd6e561ecb5e66be04d323112e50baf6dbf751` được runner chấp nhận khi tái tạo package từ repository. Receipt xác nhận ledger 14/14, 13 hàng lịch sử và bất biến được bảo toàn, 50 BOOKABLE hợp lệ, sáu metadata bị từ chối và PREVIEW_ONLY bị lớp booking từ chối. Kiểm tra offline đã đi qua gate evidence và dừng trước kết nối tại `PHASE16_M14_CREDENTIAL_REQUIRED`.

Biên bản Phase 15 và audit hậu triển khai xác nhận M13 tại thời điểm kiểm tra. Bản backup Phase 15 đã restore-verified thuộc **M3 trước cleanup và migration**. Bản đó chưa chứng minh khả năng khôi phục nguyên trạng M13. Trước lệnh ghi, operator giữ writers dừng, ghi nhận điểm khôi phục dùng được cho **M13 hiện tại** và chạy kiểm tra chỉ đọc sau. Nếu có điểm khôi phục M13 đã xác minh, dùng lại bằng chứng đó. Nếu xuất hiện drift, dừng để đối chiếu.

```powershell
Set-Location 'C:\path\to\project'
$psql = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$readTarget = "host=db.bbjziuzimhvqqxzmsenq.supabase.co port=5432 dbname=postgres user=production_auditor sslmode=verify-full sslrootcert='C:\path\to\project/prod-ca-2021 (2).crt' connect_timeout=12"
$m13Json = & $psql -X -W -qAt -v ON_ERROR_STOP=1 -d $readTarget -f 'docs/plans/phase16-hosted-schema.read-only.sql'
if ($LASTEXITCODE -ne 0 -or ($m13Json | ConvertFrom-Json).status -ne 'PASS') {
    throw 'PHASE16_CURRENT_M13_PREFLIGHT_BLOCKED'
}
$m13Json
```

Phê duyệt lệnh sau chỉ cho một lần `prisma migrate deploy` M14 trên sanCauLong, từ đúng 13 ledger pin. Phạm vi ghi là thay CHECK metadata của `public.facilities` bằng migration candidate và ghi nhận M14 trong Prisma ledger. Approval này dành riêng cho migration M14. ACL runtime, import và mở writers được quyết định ở các bước riêng.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File 'C:\path\to\project\backend\scripts\run-phase16-hosted-m14.ps1' `
  -IsolatedEvidence 'C:\path\to\project\phase16-m14-isolated.evidence.json' `
  -IsolatedEvidenceSha256 '78e1f3b88dc4fc89ded93c566d874a03ff0fa3d5108bc4863031bb6d5f86dfd7' `
  -Approval APPLY_M14_ONLY_SANCAULONG_WRITERS_PAUSED
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_M14_STOP_INSPECT_LEDGER_BEFORE_RETRY' }
```

Chỉ tiếp tục khi nhận `HOSTED_PASS` với 14 ledger pin và lịch sử/bất biến bảo toàn. Nếu deploy trả lỗi, timeout hoặc mất kết nối, giữ writers dừng. Kiểm tra ledger và CHECK trực tiếp ở phiên chỉ đọc trước khi quyết định bước tiếp theo. SQL M14 thay CHECK trong giao dịch; trạng thái ledger Prisma cần được kiểm tra riêng khi COMMIT không rõ. Nếu M14 đã commit và cần khôi phục, giữ evidence, xác minh điểm khôi phục M13 trên đích cô lập trước khi duyệt cutover khôi phục. Các migration lịch sử và ledger do Prisma quản lý.

### Thứ tự hoàn tất website

1. Chốt điểm khôi phục M13, chạy preflight M13 và deploy M14 đã duyệt. Có thể chạy runtime probe chỉ đọc và duyệt đầu vào cùng lúc với chuẩn bị recovery.
2. Dùng role runtime chuyên dụng có `PASS`, hoặc tạo `booking_runtime` sau khi duyệt SQL có hash `ac879dd840c809c9808530a6fafdca8b6f4245980cc861aa13fafd43ab551dad`. Lệnh ở mục Thực hiện runtime. Probe cần xác nhận cả ba Owner đủ điều kiện trước khi chạy import.
3. Duyệt một bộ đầu vào cho các mã 001–017 (Owner 298), 018–034 (299) và 035–050 (639). Cung cấp điện thoại do operator kiểm soát cho mỗi Owner, Zalo nếu dùng, chốt bảy phường và Terms, duyệt SVG/placeholder. Sinh SQL mới trong thư mục hạn chế truy cập và duyệt SHA-256 trước khi chạy. Giữ cơ sở ở DRAFT, BOOKABLE và mang provenance mô phỏng.
4. Khi runtime đã xác minh và operator cho phép luồng ghi cần thiết, ba Owner gửi duyệt lô của mình, Admin duyệt 50 cơ sở theo luồng hiện hành. Đối chiếu đủ 173 sân, 50 mapping DB ↔ API list/detail và chạy smoke Customer/Owner/Admin. Sau đó mới build frontend với `VITE_PUBLIC_CATALOG_MODE=api-only`.

### Checkpoint khôi phục M13

Repo chỉ có receipt khôi phục M3 trước Phase 15. Phiên sandbox không đọc được vault để kết luận về artifact ngoài repo. Kiểm tra trong PowerShell ngoài sandbox, dùng cùng phiên ghi nhận writers đã dừng. Vault và thư mục restore phải nằm trên vùng mã hóa đã kiểm chứng, giữ feature gates tắt.

```powershell
Set-Location 'C:\path\to\project'
Get-ChildItem -LiteralPath 'C:\path\to\local-backups\phase14-sancaulong' -Filter 'sancaulong-phase16-m13-*.checkpoint.json' |
    Select-Object -ExpandProperty FullName
$pause = [DateTimeOffset](Read-Host 'UTC write-pause timestamp (ISO 8601)')
$checkpointRunner = 'backend/scripts/run-phase16-m13-checkpoint.ps1'
$vaultAttestation = 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE'
```

Chạy preflight M13 chỉ đọc ở phần receipt. Nếu có receipt checkpoint M13 đã restore, dùng chế độ xác minh hiện trạng. Bộ kiểm tra đọc lại hash archive và đối chiếu toàn bộ fingerprint với hosted, trong phạm vi write pause. Có thể tái sử dụng điểm khôi phục M13 tương đương đã xác minh riêng nếu bằng chứng đáp ứng cùng phạm vi.

```powershell
& $checkpointRunner -WritesPausedAt $pause -VaultVerification $vaultAttestation `
  -CheckpointPath (Read-Host 'Verified M13 checkpoint JSON path')
```

Nếu thiếu checkpoint, lệnh sau tái sử dụng native backup với TLS verify-full, đối chiếu SHA-256 archive và TOC, restore trên PostgreSQL 17 cô lập loopback port 55436 rồi dừng cluster. Dùng preflight cấu trúc và ledger giống hosted, đối chiếu SHA-256 từng bảng public gồm dữ liệu tài khoản, OwnerProfile, Owner assignment và toàn bộ 13 hàng ledger. Kiểm tra cả trạng thái sequence. Toàn bộ dữ liệu trả qua terminal là trạng thái và hash. Phạm vi archive là schema `public` và dữ liệu ứng dụng. ACL/ownership managed thuộc phạm vi khôi phục riêng. Lệnh chỉ xuất `M13_CHECKPOINT_VERIFIED` sau khi dữ liệu restore khớp hosted. Sau đó chạy lệnh M14 đã ghim khi operator phê duyệt.

```powershell
& $checkpointRunner -WritesPausedAt $pause -VaultVerification $vaultAttestation `
  -Approval I_APPROVE_ONE_PRODUCTION_NATIVE_BACKUP
```

Kiểm chứng offline: cú pháp PowerShell 5.1 của bốn wrapper, 13 pin trong truy vấn preflight dùng lại, import tests 2/2 và git diff check PASS. Backup, restore và đối chiếu với hosted chưa chạy trong phiên Codex.

### Nhập liên hệ cục bộ

File JSON được duyệt chỉ gồm `terms` và `districts`; dùng phân bổ Owner đã ghim. Địa chỉ CSV của `DEMO-FAC-044` là **25 Hồ Hán Trương, Sơn Trà, Đà Nẵng**. Sơn Trà trong chuỗi gốc chưa xác định phường hiện hành. Đối chiếu `019` giữa Hòa Khê trong CSV và bằng chứng Thanh Khê Đông, `046` giữa Hòa Khánh trong CSV và tham chiếu cũ Hòa Minh.

Lệnh có evidence ảnh và SHA-256 nằm ở mục **Import và kích hoạt có ảnh bìa**.

Wrapper hỏi điện thoại và Zalo từng Owner bằng prompt che ký tự. Chỉ đẩy JSON qua stdin tới bộ sinh SQL và in path cùng SHA-256. File SQL trong vault chứa contact có thể giải mã, nên giữ ACL đã kiểm chứng và không đẩy lên Git. Sau khi duyệt hash SQL, dùng lệnh import ở bước 4, Owner submit, Admin approve và đối chiếu API ở bước 5.

### Kết quả runtime sau M14

Operator xác nhận M14 hosted đã PASS. Probe với `booking_runtime` trả TLS verify-full, health và readiness 200, không báo quyền thiếu hoặc dư. Owner **298, 299 và 639** đều đủ điều kiện và có local login. Projection Prisma vẫn FAIL trong lần chạy đó. Health/readiness 200 xác nhận endpoint và truy vấn `SELECT 1`, còn tiêu chí runtime yêu cầu thêm projection PASS.

Probe hiện xuất `prismaProjectionFailure` với bước BEGIN, SET_READ_ONLY, SELECT hoặc COMMIT. Bước SELECT chỉ định model và trường cố định. Kết quả chỉ có mã Prisma và SQLSTATE đã lọc, không in exception message, query parameters hoặc record. `Booking.accepted_terms_revision`, `BookingSeries.accepted_terms_revision` và `OwnerProfile.provisioning_source` đều có trong client 7.10.1 đang sinh. Regression chạy client/adapter thật trước kết nối pg mô phỏng và xác minh SQL đi qua đúng ba bảng public. Nguyên nhân hosted và bước lỗi cụ thể chờ kết quả probe mới. Writers và feature gates tiếp tục tắt.

Probe hosted trước đó báo `BEGIN / P2028 / SQLSTATE null`, readiness 503. Lần đo tiếp theo xác nhận `TRANSACTION_ACQUISITION_TIMEOUT` với pool ban đầu rỗng, kết nối trực tiếp 5388 ms, pool giao connection ở 1980 ms và BEGIN thất bại ở 2082 ms. Health và readiness đều 200, TLS và quyền runtime PASS. Đã nâng `maxWait` dùng chung từ 2000 lên 8000 ms để bao gồm acquire và BEGIN. `timeout=5000 ms` áp dụng sau khi transaction bắt đầu, `connectionTimeoutMillis=12000 ms`, pool tối đa 5 và deadline readiness 3000 ms. Probe dùng chính Prisma singleton của ứng dụng và chạy đủ ba projection trong transaction READ ONLY. Chờ probe hosted xác minh cấu hình mới.

Đọc `prismaProjectionFailure.category`, `readinessFailure`, `timings` và `limits` trong lần xác minh. `directConnectMs` bao gồm kết nối, TLS và đăng nhập pg. `poolEvents` dùng mốc từ lúc gắn observer, ghi thời điểm pool nhận kết nối mới và giao connection. Các số `total/idle/waiting` phân biệt pool đang chờ hoặc đã đầy ở từng mốc. HTTP 503 có thể đến từ deadline readiness hoặc lỗi truy vấn; probe phân biệt hai loại và giữ nguyên response 503. Chỉ đánh dấu runtime PASS khi cả readiness và projection đạt.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File 'C:\path\to\project\backend\scripts\run-phase16-runtime-probe.ps1'
```

### Kết quả hosted PASS và bước kích hoạt

Operator xác nhận M1–M14 và hosted probe PASS với actor `booking_runtime`, TLS VERIFY_FULL, health/readiness 200, cả ba Prisma projection PASS và `transactionMaxWaitMs=8000`. Các danh sách quyền thiếu/dư đều rỗng, `publicDefiner=false`. Ba Owner 298, 299, 639 đủ điều kiện và có local login. Giữ cấu hình runtime hiện tại cho tới khi duyệt kích hoạt website.

Từ repository root, chạy setup một lần. Mật khẩu chỉ nhập tại console. DPAPI bảo vệ file trong vault theo tài khoản Windows và máy đang chạy. Dùng cùng tài khoản để khởi động lần sau.

```powershell
Set-Location 'C:\path\to\project'
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-website.ps1 -SaveCredential
```

Duyệt một lần phân bổ 17/17/16 cơ sở cho Owner 298/299/639 với 58/59/56 sân, bảy phường và Terms trong [JSON đề xuất](./phase16-primary-import.inputs.proposed.json), điện thoại operator kiểm soát cho từng Owner, Zalo nếu dùng và SVG minh họa hoặc placeholder. Sau khi duyệt, chạy lệnh “Nhập liên hệ cục bộ” với JSON đã duyệt. Lưu lại path và SHA-256 do generator trả. Hash cuối phụ thuộc nội dung liên hệ nhập trên máy.

Sau phê duyệt riêng cho giao dịch import, chạy một lệnh. Wrapper ghim direct host và TLS verify-full, kiểm tra hash và chặn sửa file trong khi psql đọc. SQL kiểm tra 14 ledger pin, ba Owner, xung đột dữ liệu và số bản ghi. Nếu mất kết nối hoặc lỗi, giữ writers dừng và kiểm tra dữ liệu trước khi thử lại.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-primary-import.ps1 `
  -ImportPath (Read-Host 'Approved SQL path in vault') -ApprovedSha256 (Read-Host 'Approved SQL SHA256') `
  -Approval I_APPROVE_PHASE16_PRIMARY_IMPORT_50_FACILITIES_173_COURTS
```

Sau `IMPORT_COMMITTED`, duyệt riêng việc bật gates cho smoke có kiểm soát. Dùng HTTPS gateway chỉ cho nhóm kiểm thử, phục vụ SPA và forward `/api/v1/*` tới `127.0.0.1:3300`. Chạy backend trên cùng máy gateway. Kiểm tra cấu hình provider và các biến bổ sung hiện có trước khi bật. Chạy lệnh sau trong PowerShell riêng, rồi xác nhận health và readiness qua origin đó đều 200.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-website.ps1 `
  -FrontendOrigin (Read-Host 'Restricted HTTPS website origin') `
  -Approval I_APPROVE_PHASE16_RESTRICTED_WEBSITE_ACTIVATION
```

Build frontend vào thư mục mới, đặt `VITE_API_BASE_URL=/api/v1`, `VITE_PUBLIC_CATALOG_ONLY=0`, `VITE_EXCLUSIVE_ROLES=1` và `VITE_PUBLIC_CATALOG_MODE=hybrid-demo` trước khi chạy `npm.cmd run build` trong frontend. Dùng build đó trên HTTPS gateway có SPA fallback.

1. Đăng nhập từng Owner ở portal riêng, vào `/owner/facilities?status=DRAFT`. Soát đủ 17/17/16 cơ sở mô phỏng và dùng **Gửi duyệt** từng cơ sở. Backend đi qua session, ownership và CSRF, chuyển `DRAFT → PENDING`.
2. Admin vào `/admin/facilities?status=PENDING`, đối chiếu 50 cơ sở thuộc lô rồi dùng **Phê duyệt** từng bản ghi. Backend chuyển `PENDING → ACTIVE` theo luồng đã có.
3. Chạy đối chiếu DB và API ở bước 5 phía trên. Dùng các phiên độc lập Guest, Customer, Owner và Admin để kiểm tra catalog và quyền chéo. Với diễn tập booking đã được duyệt, Customer tạo một booking một lần và một chuỗi hợp lệ, xác nhận snapshot Terms, kiểm tra trùng slot bị từ chối, Owner xử lý booking của mình. Admin kiểm tra duyệt cơ sở và giới hạn dữ liệu booking. Quan sát khóa qua kiểm tra chỉ đọc và hủy booking thử qua luồng nghiệp vụ nếu nằm trong scope smoke.
4. Chỉ khi đủ `PHASE16_CATALOG_MAPPING_PASS: 50/50` và smoke đạt mới build lại với `VITE_PUBLIC_CATALOG_MODE=api-only`, kiểm tra lại 50 cơ sở và 173 sân. Giữ các phiên ghi ngoài nhóm smoke dừng cho đến khi operator duyệt mở truy cập.

Kiểm chứng offline: parse 3 script PowerShell PASS, generator với JSON đề xuất và contact fixture trả đúng 50 cơ sở, 173 sân và giữ chuỗi địa chỉ gốc của mã 044. Regression import 2/2 và `git diff --check` PASS. Chờ operator duyệt đầu vào, tạo SQL thật và cấp phép import/kích hoạt riêng. Chưa test DPAPI bằng credential thật hoặc khởi động website restricted.

### Import và kích hoạt có ảnh bìa

Kế hoạch [50 cover](../data-import/phase16-primary-cover-plan.json) kiểm kê 46 WebP nguồn có SHA-256 khác nhau, cả 46 giải mã WebP một frame đạt giới hạn upload. Năm SVG do dự án tạo đã chuyển thử sang WebP 1280×720. Manifest Wikimedia có bốn nguồn minh họa tham chiếu và `approved_for_upload:false`. Chưa có mapping được phê duyệt nối hash của bất kỳ WebP đánh số nào với nguồn, tác giả, giấy phép và cơ sở. Phương án hoàn chỉnh hiện dùng năm SVG cho 50 mã, mỗi mã một cover riêng có nhãn minh họa. Các bản gốc được giữ nguyên.

1. Duyệt manifest cover và JSON Terms/phường, phân bổ Owner, contact của operator và Cloudinary cloud chính thức dùng cùng backend. Kế hoạch mặc định có SHA-256 `0b61381076bd88862ea867424f82b3250ca7b6757e77d48e1898936727f0f88b`. Mỗi bản raster ghi đúng mã cơ sở trên ảnh. Nếu có WebP được phép dùng, chuẩn bị JSON override với khóa là đúng mã cơ sở. Mỗi giá trị gồm `file`, `sha256`, `sourceUrl`, `licenseUrl`, `author`, `attribution`, `permissionStatus:"USER_ATTESTED_PERMISSION"`. Trong attribution ghi rõ sửa đổi nếu có và đáp ứng ShareAlike khi giấy phép yêu cầu. Sinh plan mới bằng `node backend/scripts/phase16-primary-images.js --plan <new-plan.json> <approved-overrides.json>` rồi duyệt hash mới. Các mã còn lại vẫn dùng SVG.
2. Sau khi duyệt upload riêng, chạy lệnh dưới đây. Dùng Cloudinary key/secret đã có cho đúng cloud production của backend và storage `image/upload`. Cần đọc metadata qua Admin API, signed upload tạo mới trong namespace `facility-images/phase16-primary` và đọc delivery HTTPS công khai. Owner tiếp tục cần quyền upload và destroy ở luồng quản lý thông thường. Chuẩn bị credential trong cấu hình backend đã bảo vệ hoặc inject vào environment của tiến trình. CLI ghim cloud và plan đã duyệt. Chỉ upload nếu Admin API báo asset vắng mặt, dùng public ID tất định và `overwrite:false`. Xác minh metadata và tải WebP theo version trả về từ Admin API để so SHA-256. Dừng khi metadata, delivery hoặc nội dung lệch. Các asset đã khớp được sử dụng lại.

Kết quả chỉ đọc sau lỗi `PHASE16_IMAGE_DELIVERY_MISMATCH`: namespace có **1/50** cover, đúng mã **DEMO-FAC-001**, WebP 1280×720 và 21.148 byte. URL cũ và URL theo version đều HTTP 200 và đúng SHA-256. Lỗi cũ gộp CDN 404 sau upload và hash khác vào cùng mã. CDN 404 bị cache là giải thích phù hợp nhất vì code cũ GET cùng URL trước khi upload, nhưng lần lỗi chưa ghi trạng thái HTTP. Code mới phân biệt metadata mismatch, CDN 404 và SHA-256 mismatch, đồng thời bỏ lượt GET trước khi asset tồn tại. Chưa chạy upload tiếp.

```powershell
Set-Location 'C:\path\to\project'
$vault = 'C:\path\to\local-backups\phase14-sancaulong'
$plan = 'docs/data-import/phase16-primary-cover-plan.json'
$planSha = '0b61381076bd88862ea867424f82b3250ca7b6757e77d48e1898936727f0f88b'
$delivery = Join-Path $vault ('phase16-cover-delivery-' + [guid]::NewGuid().ToString('N') + '.json')
node --env-file=backend/.env backend/scripts/phase16-primary-images.js --upload $delivery $plan $planSha `
  I_APPROVE_PHASE16_CLOUDINARY_COVERS (Read-Host 'Approved backend Cloudinary cloud name')
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_COVER_DELIVERY_BLOCKED' }
Get-FileHash -LiteralPath $delivery -Algorithm SHA256
```

Nếu credentials đã được inject vào process, bỏ `--env-file=backend/.env`. Nếu đã duyệt plan override, thay `$plan` và `$planSha` bằng path/hash vừa duyệt. Chỉ chuyển sang SQL sau `DELIVERY_VERIFIED` đủ 50. Xác nhận cloud tương ứng với cloud mà backend dùng khi khởi động.

3. Duyệt evidence delivery rồi sinh SQL nhập 50 cơ sở, 173 sân, 50 quy tắc giá, 50 `ImageAsset` và 50 `FacilityImage` cover trong cùng giao dịch. Asset/provenance và cover gắn bằng external key; public ID riêng cho từng cơ sở để thao tác xóa ảnh của một Owner không ảnh hưởng cơ sở khác. SQL dừng nếu đã có lô trùng hoặc số lượng lệch. Wrapper import kiểm tra hash và phiên bản gói có ảnh, nên SQL lần trước thiếu cover cần sinh lại.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/prepare-phase16-primary-import.ps1 `
  -ApprovedInputs 'docs/plans/phase16-primary-import.inputs.proposed.json' `
  -ImageEvidence $delivery -ImageEvidenceSha256 (Read-Host 'Approved delivery evidence SHA256')
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_SQL_PREPARE_BLOCKED' }
```

4. Duyệt SHA-256 SQL và chạy `run-phase16-primary-import.ps1` với token `I_APPROVE_PHASE16_PRIMARY_IMPORT_50_FACILITIES_173_COURTS` như trên. Giữ writers dừng qua import. Sau approval kích hoạt, ba Owner kiểm tra cover ở phần quản lý ảnh rồi gửi duyệt 17/17/16 cơ sở. Admin xem ảnh trong trang duyệt và dùng nút phê duyệt hiện hành. Trang chủ và danh sách dùng cover công khai từ API; trang chi tiết dùng gallery và provenance. Trước chuyển API-only, đối chiếu cả 50 list/detail có cùng URL cover và `ImageAsset` minh họa. Khởi động website và chạy smoke sau phê duyệt riêng. Chưa chạy Cloudinary, SQL hosted hoặc kích hoạt trong phiên chuẩn bị.

## Vận hành sau import

Operator báo `IMPORT_COMMITTED` trên sanCauLong (`bbjziuzimhvqqxzmsenq`), SHA-256 SQL `0cef30ca8abc6b5f1071713cbfa28e154f5bf6b0365400f4c7015a0ea2b153e7`. M1–M14 và runtime đã PASS. Credential `booking_runtime` đã lưu bằng DPAPI. Delivery 50/50 cover đã VERIFIED. Lô đang ở DRAFT, gồm 50 cơ sở, 173 sân, 50 quy tắc giá và 50 cover.

| Owner | Phạm vi | Cơ sở | Sân |
| --- | --- | ---: | ---: |
| 298 | DEMO-FAC-001–017 | 17 | 58 |
| 299 | DEMO-FAC-018–034 | 17 | 59 |
| 639 | DEMO-FAC-035–050 | 16 | 56 |

### Khởi động website restricted

Sau khi operator duyệt mở writer và bật exclusive roles, TERMS_V2, recurring direct cho đợt smoke trên sanCauLong, mở hai cửa sổ PowerShell trên máy đã lưu DPAPI. Chỉ dùng nhóm kiểm thử được phép. Chạy backend bằng cùng tài khoản Windows đã lưu credential. Cloudinary giữ cấu hình backend đã được duyệt cho 50 cover. Cả hai listener chỉ bind loopback.

Wrapper chạy với `NODE_ENV=production`. Với HTTPS origin có host `localhost`, wrapper đặt `GOOGLE_OAUTH_REDIRECT_URI` theo cùng origin để callback qua gateway. Trong Google Auth Platform → Clients, mở OAuth Web client hiện tại và thêm `https://localhost:5183/api/v1/auth/google/callback` vào **Authorized redirect URIs** nếu chưa có. Giữ các callback hiện hành phục vụ môi trường khác. Wrapper giữ các credential OAuth hiện có và chỉ ghi đè URL callback trong tiến trình chạy website.

**Backend**

```powershell
Set-Location 'C:\path\to\project'
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File backend/scripts/run-phase16-website.ps1 `
  -FrontendOrigin 'https://localhost:5183' `
  -Approval I_APPROVE_PHASE16_RESTRICTED_WEBSITE_ACTIVATION
```

**Frontend**

Dùng chứng thư HTTPS dành cho `localhost` được trình duyệt tin cậy và private key PEM tương ứng. Nhập đường dẫn trên máy, giữ key ngoài repo. Với máy đã có HTTPS gateway restricted, có thể dùng gateway đã duyệt với cùng origin cho SPA và proxy `/api/v1`; thay origin trong lệnh backend tương ứng.

```powershell
Set-Location 'C:\path\to\project\frontend'
$env:PHASE16_LOCAL_HTTPS_CERT = Read-Host 'Trusted localhost certificate PEM path'
$env:PHASE16_LOCAL_HTTPS_KEY = Read-Host 'Restricted localhost private key PEM path'
$env:PHASE16_LOCAL_DIST = Join-Path ([IO.Path]::GetTempPath()) ('phase16-web-' + [guid]::NewGuid().ToString('N'))
$env:VITE_API_BASE_URL = '/api/v1'
$env:VITE_EXCLUSIVE_ROLES = '1'
$env:VITE_PUBLIC_CATALOG_ONLY = '0'
$env:VITE_BOOKING_V3_FLOW_VARIANT = 'DIRECT_OWNER_CONTACT'
$env:VITE_PUBLIC_CATALOG_MODE = 'hybrid-demo'
npm.cmd run build -- --outDir $env:PHASE16_LOCAL_DIST
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_FRONTEND_BUILD_FAILED' }
@'
import { readFileSync } from 'node:fs';
import { preview } from 'vite';
const server = await preview({
  configFile: false,
  build: { outDir: process.env.PHASE16_LOCAL_DIST },
  preview: {
    host: '127.0.0.1',
    port: 5183,
    strictPort: true,
    https: {
      cert: readFileSync(process.env.PHASE16_LOCAL_HTTPS_CERT),
      key: readFileSync(process.env.PHASE16_LOCAL_HTTPS_KEY),
    },
    proxy: { '/api/v1': 'http://127.0.0.1:3300' },
  },
});
server.printUrls();
'@ | node --input-type=module -
if ($LASTEXITCODE -ne 0) { throw 'PHASE16_FRONTEND_START_FAILED' }
```

Mở `https://localhost:5183/`, `/facilities`, `/customer/login`, `/owner/login` và `/admin/login`. Từ PowerShell khác, kiểm tra `https://localhost:5183/api/v1/health` và `https://localhost:5183/api/v1/ready` bằng `Invoke-RestMethod`. Hai response phải có `success: true`. Backend trực tiếp chỉ phục vụ tại `http://127.0.0.1:3300`. Portal dùng HTTPS frontend để gửi cookie và kiểm tra Origin. Dùng Ctrl+C ở hai cửa sổ để dừng cả phiên.

### Duyệt cơ sở và xác minh

1. Dùng phiên riêng cho mỗi Owner. Tại `/owner/facilities`, kiểm tra đúng 17/17/16 cơ sở mình sở hữu. Đối chiếu sân ACTIVE, giờ, giá, số liên hệ được phép dùng, Terms đã công bố và cover có nhãn minh họa. Chọn **Gửi duyệt** tại từng cơ sở DRAFT, xác nhận chuyển PENDING. Ghi nhận từng kết quả trước khi chuyển sang cơ sở tiếp theo.
2. Admin vào `/admin/facilities`, lọc PENDING, mở từng hồ sơ trong lô và dùng **Phê duyệt**. Xác nhận ACTIVE và thông báo in-app cho Owner. Nếu hồ sơ bị lỗi hoặc cần chỉnh sửa, giữ luồng sửa/gửi duyệt của Owner và kiểm tra lại hồ sơ qua UI.
3. Chạy truy vấn chỉ đọc ở bước 5 của mục import để xuất mapping 50 mã–ID. Dùng dữ liệu mapping, CSV gốc và evidence delivery đã duyệt để đối chiếu API public list theo trang và detail của từng ID. Kiểm đúng số sân từng mã, giờ, giá, `BOOKABLE`, disclosure mô phỏng, cover list trùng gallery, `asset_external_key` trùng hash cover đã duyệt và ảnh tải được. Terms revision và nội dung hiện hành được kiểm qua truy vấn đọc và trang Terms của Owner. Nếu mapping rỗng, thiếu mã, trùng ID hoặc có khác biệt giá/ảnh, giữ hybrid và sửa qua workflow hiện có.

Chạy đối soát sau khi cả 50 cơ sở đã ACTIVE. Dùng JSON mapping nguyên mảng từ truy vấn trên và evidence delivery đã dùng để sinh import. Block chỉ gửi GET tới API qua frontend, không gọi upload.

```powershell
Set-Location 'C:\path\to\project'
$ErrorActionPreference = 'Stop'
$mapping = @((Get-Content -LiteralPath (Read-Host 'Read-only facility mapping JSON path') -Encoding UTF8 -Raw |
  ConvertFrom-Json) | ForEach-Object { $_ })
$deliveryPath = Read-Host 'Approved delivery evidence JSON path'
$deliverySha = Read-Host 'Pinned delivery evidence SHA256'
if ((Get-FileHash -LiteralPath $deliveryPath -Algorithm SHA256).Hash -ne $deliverySha) { throw 'PHASE16_DELIVERY_PIN_MISMATCH' }
$delivery = Get-Content -LiteralPath $deliveryPath -Encoding UTF8 -Raw | ConvertFrom-Json
$csv = @(Import-Csv -LiteralPath 'data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv' -Encoding UTF8)
$api = 'https://localhost:5183/api/v1'
$listed = @(
  (Invoke-RestMethod "$api/facilities?page=1&page_size=25" -TimeoutSec 20)
  (Invoke-RestMethod "$api/facilities?page=2&page_size=25" -TimeoutSec 20)
)
$items = @($listed | ForEach-Object { $_.data })
if ($mapping.Count -ne 50 -or @($mapping.facility_id | Sort-Object -Unique).Count -ne 50 -or
    $csv.Count -ne 50 -or $delivery.status -cne 'DELIVERY_VERIFIED' -or $delivery.covers.Count -ne 50 -or
    $items.Count -ne 50 -or @($listed | Where-Object { $_.meta.total -ne 50 }).Count) {
  throw 'PHASE16_CATALOG_COUNTS_MISMATCH'
}
$courts = 0
foreach ($row in $csv) {
  $key = $row.demo_id
  $mapped = @($mapping | Where-Object demo_id -CEQ $key)
  $listedItem = @($items | Where-Object external_key -CEQ $key)
  $cover = @($delivery.covers | Where-Object key -CEQ $key)
  if ($mapped.Count -ne 1 -or $listedItem.Count -ne 1 -or $cover.Count -ne 1 -or
      $mapped[0].facility_id -cnotmatch '^[1-9][0-9]*$' -or $mapped[0].facility_id -cne $listedItem[0].id) {
    throw "PHASE16_MAPPING_MISMATCH $key"
  }
  $detail = (Invoke-RestMethod "$api/facilities/$($mapped[0].facility_id)" -TimeoutSec 20).data
  $rate = @($detail.price_rules)
  $gallery = @($detail.gallery | Where-Object role -CEQ 'COVER')
  if ($detail.id -cne $mapped[0].facility_id -or $detail.external_key -cne $key -or
      $detail.data_classification -cne 'SYNTHETIC_GRADUATION_DEMO' -or $detail.booking_eligibility -cne 'BOOKABLE' -or
      !$detail.demo_disclosure -or $detail.courts.Count -ne [int]$row.court_count_demo -or
      $mapped[0].active_courts -ne $detail.courts.Count -or $rate.Count -ne 1 -or
      $detail.opening_time -cne $row.open_time_demo -or $detail.closing_time -cne $row.close_time_demo -or
      $rate[0].start_time -cne $detail.opening_time -or $rate[0].end_time -cne $detail.closing_time -or
      [decimal]$rate[0].hourly_rate -ne [decimal]$row.hourly_price_vnd_demo) {
    throw "PHASE16_FACILITY_DETAIL_MISMATCH $key"
  }
  if ($gallery.Count -ne 1 -or $gallery[0].is_illustrative -ne $true -or !$gallery[0].disclosure -or
      $gallery[0].asset_external_key -cne "PHASE16-COVER-$key-$($cover[0].sha256)" -or
      !$gallery[0].url -or $gallery[0].url -cne $listedItem[0].cover_image_url) {
    throw "PHASE16_COVER_MAPPING_MISMATCH $key"
  }
  $imageUri = [uri]$gallery[0].url
  $cloud = [regex]::Escape($delivery.cloudName)
  $publicId = [regex]::Escape($cover[0].publicId)
  if ($imageUri.Scheme -cne 'https' -or $imageUri.Host -cne 'res.cloudinary.com' -or
      $imageUri.AbsolutePath -cnotmatch "^/$cloud/image/upload/(?:v[0-9]+/)?$publicId(?:\.webp)?$") {
    throw "PHASE16_COVER_DELIVERY_PATH_MISMATCH $key"
  }
  $courts += $detail.courts.Count
}
if ($courts -ne 173) { throw 'PHASE16_COURT_TOTAL_MISMATCH' }
'PHASE16_API_MAPPING_PASS facilities=50 courts=173 priceRules=50 covers=50'
```

### Smoke chức năng và cutover

| Vai trò | Kiểm tra |
| --- | --- |
| Guest | Mở list/detail, kiểm tra ảnh, nội dung mô phỏng, giờ và giá. Tìm theo slot tương lai. Kiểm tra điều hướng đăng nhập trước thao tác đặt sân. |
| Customer | Dùng tài khoản kiểm thử được phép. Đặt một lịch lẻ và một chuỗi trên sân/giờ dành riêng cho smoke. Kiểm tra quote, Terms revision, snapshot, tổng giá, trạng thái chờ và xác nhận của Owner qua detail. Dùng Customer thứ hai gửi yêu cầu cho slot đang giữ, kiểm tra xung đột. Hủy một lịch đủ điều kiện với lý do, rồi kiểm tra slot đó khả dụng lại và các occurrence khác còn giữ. |
| Owner | Kiểm tra quyền với cơ sở mình sở hữu và lỗi từ chối khi mở hồ sơ của Owner khác. Kiểm tra danh sách booking, xác nhận lịch, thao tác occurrence theo quyền, thông báo; mở quản lý ảnh và xác minh đủ cover/quyền truy cập. Dùng cover đã nhập cho smoke. |
| Admin | Kiểm tra hàng đợi duyệt, xem cover và dữ liệu cơ sở, duyệt đúng lô, kiểm tra trạng thái và thông báo. Kiểm tra portal role và quyền truy cập của Admin theo Business Scope V2. |

Chỉ sau khi đủ 50/50 mapping, 173 sân, 50 giá, 50 Terms, 50 cover và smoke PASS, dừng frontend bằng Ctrl+C. Chạy lại block frontend với `$env:VITE_PUBLIC_CATALOG_MODE = 'api-only'`, giữ các cấu hình còn lại. Kiểm tra lại `/facilities`, 50 detail và luồng booking sau cutover. Nếu lỗi ở phần cutover, build lại frontend với `hybrid-demo` và giữ kết quả đối soát để xử lý. Trạng thái hiện tại: chờ operator phê duyệt bật writer/gates. Website, workflow Owner/Admin, smoke và cutover chưa chạy trong phiên cập nhật này.

Kiểm chứng offline: build `hybrid-demo` và `api-only` PASS. Windows PowerShell 5.1 parse ba khối lệnh PASS. Đối soát với API giả lập đủ 50 mapping PASS, và kiểm thử giá lệch bị chặn. Những kết quả này không xác nhận dữ liệu hoặc thao tác live.
