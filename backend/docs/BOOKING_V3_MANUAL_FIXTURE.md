# Booking V3 manual demo fixture (local rehearsal only)

Tooling này chỉ dành cho PostgreSQL local đã pin cứng:

- host `127.0.0.1`, port `5432`;
- database `booking_v3_rehearsal`, user `booking_v3_runner`, OID `16949`;
- đúng target fingerprint và đủ 7 migration, gồm migration Direct Contact;
- không đọc `DATABASE_URL`, `DIRECT_URL`, `backend/.env` hoặc credential Supabase.

## Dữ liệu được chuẩn bị

Setup tạo thêm ba User ACTIVE có local password (Customer, Owner và Admin), một OwnerProfile đã duyệt, một Facility/Court ACTIVE, PriceRule `06:00–23:00` giá 80.000đ/giờ và CancellationPolicy cutoff 0. Admin fixture chỉ phục vụ đăng nhập màn hình quản trị và phê duyệt quan hệ fixture; không được xác nhận tiền thay Owner. Facility có số điện thoại/Zalo giả lập hợp lệ và mang cảnh báo `KHÔNG CHUYỂN TIỀN THẬT`. Direct Contact không tạo hoặc yêu cầu BankAccount/BIN.

Email đăng nhập cố định, không nhạy cảm:

- Customer: `booking-v3-manual-customer@example.invalid`
- Owner: `booking-v3-manual-owner@example.invalid`
- Admin: `booking-v3-manual-admin@example.invalid`

Fixture V1/V2 hiện hữu không bị sửa. Trước setup, công cụ chụp fingerprint có phạm vi của graph baseline; verifier và cleanup bắt buộc fingerprint này không đổi.

## Credential demo

Không ghi password trong source, manifest hay lịch sử lệnh. Nhập trong PowerShell bằng prompt ẩn, đưa vào process environment chỉ trong terminal hiện tại:

```powershell
$customerSecure = Read-Host 'Demo Customer password' -AsSecureString
$ownerSecure = Read-Host 'Demo Owner password' -AsSecureString
$adminSecure = Read-Host 'Demo Admin password' -AsSecureString
$env:BOOKING_V3_MANUAL_CUSTOMER_PASSWORD = [System.Net.NetworkCredential]::new('', $customerSecure).Password
$env:BOOKING_V3_MANUAL_OWNER_PASSWORD = [System.Net.NetworkCredential]::new('', $ownerSecure).Password
$env:BOOKING_V3_MANUAL_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $adminSecure).Password
```

Ba password phải khác nhau, dài 8–128 ký tự và có ít nhất một chữ cùng một số. Setup xóa ba biến khỏi process Node ngay sau khi hash Argon2id. Sau khi lệnh kết thúc, người dùng vẫn phải cleanup biến ở PowerShell:

```powershell
Remove-Item Env:BOOKING_V3_MANUAL_CUSTOMER_PASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_MANUAL_OWNER_PASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_MANUAL_ADMIN_PASSWORD -ErrorAction SilentlyContinue
$customerSecure = $null
$ownerSecure = $null
$adminSecure = $null
```

## Setup có kiểm soát (chưa được chạy trong Task 09)

Các biến `BOOKING_V3_REHEARSAL_*` phải được cấu hình theo runbook rehearsal hiện hành. Sau khi người dùng phê duyệt ghi riêng:

```powershell
$env:BOOKING_V3_REHEARSAL_CONFIRM = 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES'
$env:BOOKING_V3_MANUAL_FIXTURE_CONFIRM = 'I_APPROVE_BOOKING_V3_MANUAL_FIXTURE_SETUP'
npm.cmd run fixture:booking-v3:manual:setup
```

Setup giữ advisory lock dùng chung với integration/manual launcher, recheck identity và migration ngay trước transaction, sau đó ghi atomic manifest mode 0600 tại `.booking-v3-rehearsal/manual_fixture_<uuid>.json`. Manifest chỉ chứa database identity không nhạy cảm, baseline fingerprint, exact IDs và trạng thái; không chứa URL, password, hash, cookie hoặc token.

## Read-only verification

Truyền **basename** manifest, không truyền arbitrary path:

```powershell
npm.cmd run fixture:booking-v3:manual:verify -- --manifest=manual_fixture_<uuid>.json
```

Verifier dùng transaction `REPEATABLE READ READ ONLY`, exact IDs và advisory lock. Nó kiểm tra local password chỉ bằng boolean `IS NOT NULL`, đúng role Customer/Owner/Admin, OwnerProfile và reviewer fixture, ACTIVE Facility/Court, phone/Zalo đúng contract, PriceRule, policy, không có BankAccount trong manifest Direct, cảnh báo không chuyển tiền thật, một slot 30 phút trong tương lai và baseline fingerprint.

Booking demo không được seed sẵn. Customer tạo booking qua UI để audit trail, notification và slot lock đi qua đúng application contract. Các scenario Admin “pending quá giờ bắt đầu” chỉ kiểm thử khi có booking do manual session tạo và phải được xử lý/recovery theo exact booking ID; fixture setup không làm sai thời gian hệ thống để tạo trước trạng thái này.

Sau Chrome demo, dừng manual launcher trước. Dùng session manifest `manual_<uuid>.json` để chạy inspector read-only và cleanup session theo `BOOKING_V3_MANUAL_REHEARSAL.md`. Chỉ cleanup fixture sau khi session cleanup và baseline verifier PASS. Không dùng fixture cleanup để xóa booking Chrome; nó cố ý dừng nếu còn booking liên quan.

Launcher manual yêu cầu thêm:

```powershell
$env:BOOKING_V3_MANUAL_FIXTURE_MANIFEST = 'manual_fixture_<uuid>.json'
```

## Cleanup (phải được phê duyệt riêng)

Cleanup không tự chạy. Nó recheck identity/lock/readiness, chỉ DELETE theo exact ID và kiểm tra `rowCount = 1`. Nếu có bất kỳ Booking liên quan demo users/court, cleanup dừng với `BOOKING_V3_MANUAL_FIXTURE_BOOKINGS_REQUIRE_SEPARATE_RECOVERY`; cần một kế hoạch recovery exact-ID cho booking graph trước.

```powershell
$env:BOOKING_V3_REHEARSAL_CONFIRM = 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES'
$env:BOOKING_V3_MANUAL_FIXTURE_CLEANUP_CONFIRM = 'I_APPROVE_BOOKING_V3_MANUAL_FIXTURE_CLEANUP'
npm.cmd run fixture:booking-v3:manual:cleanup -- --manifest=manual_fixture_<uuid>.json
```

Manifest được giữ làm bằng chứng cả khi cleanup PASS. Sau cleanup, verifier baseline V1/V2 phải PASS; nếu cleanup hoặc post-verification lỗi, lệnh trả exit code khác 0 và giữ manifest.

## Giới hạn

- Không chuyển khoản thật hoặc quét QR bằng ứng dụng ngân hàng.
- Không chạy đồng thời setup, cleanup, integration hoặc manual launcher.
- Không sửa/xóa fixture V1/V2.
- Không dùng tooling này với Supabase hoặc database chính.
- Task 09 chỉ tạo tooling và test offline; chưa tạo fixture thật.
