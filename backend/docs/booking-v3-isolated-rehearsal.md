# Booking V3 isolated PostgreSQL rehearsal checklist

Trạng thái 2026-10-27: **BLOCKED — chưa có credential process-scoped và chưa xác minh live target**. Tài liệu này không cấp quyền chạy migration hoặc fixture.

## Target bắt buộc

- PostgreSQL local/VM/container hoàn toàn cô lập, không phải `sanCauLong` và không phải Supabase staging cũ.
- Tên khuyến nghị: `badminton_v3_rehearsal`; tên thực tế phải do owner xác nhận trước khi dùng.
- Dedicated role chỉ có quyền trên database rehearsal; không dùng credential development/demo.
- TLS verify-full với CA và hostname khớp; không dùng `rejectUnauthorized=false` hoặc `sslmode=disable`.
- Database được owner xác nhận disposable, không có dữ liệu cần bảo toàn và không chứa dữ liệu sao chép từ người dùng/booking thật.

## Process-scoped configuration cần có

Không lưu các giá trị sau trong `.env` hoặc repository:

- `BOOKING_V3_REHEARSAL_DATABASE_URL`
- `BOOKING_V3_REHEARSAL_CA_PATH`
- `BOOKING_V3_REHEARSAL_EXPECTED_HOST`
- `BOOKING_V3_REHEARSAL_EXPECTED_DATABASE`
- `BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID`
- `BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT`
- `BOOKING_V3_REHEARSAL_CONFIRM=I_APPROVE_BOOKING_V3_REHEARSAL_WRITES`

Guard rehearsal phải đọc duy nhất namespace trên, từ chối `DATABASE_URL`/`DIRECT_URL` fallback và từ chối mọi target không khớp host/database/fingerprint được phê duyệt. Chỉ đặt confirmation sau khi preflight read-only PASS và người dùng phê duyệt target fingerprint cụ thể.

## Windows PowerShell procedure

Các lệnh dưới đây chỉ là hướng dẫn. Việc tạo database và chạy migration cần phê duyệt riêng.

```powershell
# 1. Kiểm tra service/port (read-only)
Get-Service postgresql-x64-17
Test-NetConnection localhost -Port 5432

# 2. Sau khi được phê duyệt, operator tự tạo role/database riêng bằng psql.
# Không dùng sanCauLong, postgres, template0 hoặc template1 làm target.

# 3. Nhập password cục bộ; không gửi qua chat và không ghi vào file.
$secure = Read-Host 'Rehearsal password' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
$encoded = [Uri]::EscapeDataString($plain)
$env:NODE_ENV = 'development'
$env:BOOKING_V3_REHEARSAL_DATABASE_URL = "postgresql://booking_v3_runner:<LOCAL_DEMO_PASSWORD>@127.0.0.1:5432/booking_v3_rehearsal"
$env:BOOKING_V3_REHEARSAL_EXPECTED_HOST = '127.0.0.1'
$env:BOOKING_V3_REHEARSAL_EXPECTED_DATABASE = 'booking_v3_rehearsal'
$env:BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID = '16949'

# 4. Tính fingerprint không in URL/password.
$env:BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT = node --input-type=module -e "import {rehearsalTargetFingerprint} from './scripts/booking-v3-rehearsal-safety.js'; console.log(rehearsalTargetFingerprint(process.env.BOOKING_V3_REHEARSAL_DATABASE_URL))"

# 5. Preflight live chỉ đọc.
npm.cmd run check:booking-v3:rehearsal

# 6. Chỉ sau phê duyệt migration/fixture cho fingerprint trên:
$env:BOOKING_V3_REHEARSAL_CONFIRM = 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES'
# Apply ba migration baseline, tạo fixture baseline theo manifest được review,
# rồi apply hai migration V3. Mỗi lệnh recheck identity ngay trước migrate deploy.
powershell -NoProfile -File scripts/booking-v3-rehearsal.ps1 -Mode ApplyBaseline -ConfirmApply I_APPROVE_BOOKING_V3_REHEARSAL_WRITES
# Sau khi fixture V1/V2 baseline đã được tạo bởi suite/fixture tooling được phê duyệt:
powershell -NoProfile -File scripts/booking-v3-rehearsal.ps1 -Mode ApplyV3 -ConfirmApply I_APPROVE_BOOKING_V3_REHEARSAL_WRITES
npm.cmd run test:booking-v3:rehearsal

# 7. Cleanup credential trong process.
Remove-Item Env:BOOKING_V3_REHEARSAL_CONFIRM -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_REHEARSAL_EXPECTED_DATABASE -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_REHEARSAL_EXPECTED_HOST -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_REHEARSAL_DATABASE_URL -ErrorAction SilentlyContinue
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
$plain = $null; $encoded = $null; $secure = $null
```

Với remote test database, đặt thêm `BOOKING_V3_REHEARSAL_CA_PATH`; tooling bắt buộc certificate hợp lệ, `rejectUnauthorized=true` và SNI đúng hostname.

## Preflight chỉ đọc

1. Xác minh host, port, database, user, PostgreSQL version, TLS encryption/protocol/SNI và `current_database()`.
2. Xác minh fingerprint đúng giá trị được owner duyệt.
3. Transaction `REPEATABLE READ READ ONLY` kiểm tra public schema trống và `_prisma_migrations` chưa có hoặc ở trạng thái do rehearsal tạo.
4. Xác minh role có quyền DDL/DML chỉ trong database rehearsal.
5. Fail closed nếu có table/row ngoài manifest rehearsal.

## Trình tự migration rehearsal

Không dùng migration directory chính để chạy một lần vì `migrate deploy` sẽ apply cả 5 migration. Dùng temporary working copy ngoài repository:

1. Copy Prisma schema/config và chỉ ba migration baseline vào temporary workspace.
2. `prisma migrate deploy` vào target đã guard.
3. Xác minh đúng 3 migration, schema baseline và không có V3 column/table.
4. Tạo fixture tổng hợp tối thiểu V1/V2, không chứa dữ liệu thật; lưu manifest ID/prefix.
5. Copy hai migration V3 theo đúng thứ tự vào temporary workspace.
6. Recheck target identity ngay trước mutation rồi chạy `prisma migrate deploy` lần hai.
7. Xác minh 5 migration finished, không rolled back; kiểm tra columns, CHECK, FK và indexes.
8. So sánh fixture V1/V2 trước/sau theo ID, status, amount, slots, locks và snapshot.

Không chỉnh hoặc đánh dấu migration bằng `migrate resolve`, không `db push`, reset, seed hoặc truncate.

## V3 integration matrix cần triển khai

Suite V2 hiện hữu không đủ cho rehearsal V3. Suite V3 riêng phải dùng prefix/UUID, manifest và `finally` cleanup; test ít nhất:

1. V3 create + atomic lock và same-slot concurrency (một 201, một 409).
2. PENDING_PAYMENT expiry 15 phút nhả lock.
3. Transfer claim trước deadline chuyển PENDING_CONFIRMATION và giữ lock vô thời hạn nghiệp vụ.
4. Owner confirm; owner report PAYMENT_ISSUE; Customer recheck; Owner close với reason rồi REJECTED/nhả lock.
5. Ownership/capability, Origin/CSRF, duplicate/idempotent request và event count.
6. VietQR snapshot không đổi sau cập nhật BankAccount fixture.
7. Cancellation/refund evidence tách biệt V1/V2/V3.
8. Notification recipient isolation và mark-read ownership.
9. V1 create, V2 read/action, PaymentProof, Refund và BookingSeries regression sau migration.

## Cleanup

- Cleanup theo manifest theo thứ tự FK, chỉ xóa prefix/ID do suite tạo.
- Kiểm tra zero residual fixtures ngay cả khi test fail.
- Nếu có record ngoài manifest hoặc cleanup không chứng minh được: dừng, không truncate/reset.
- Sau evidence, owner quyết định giữ hoặc drop toàn bộ database disposable; thao tác drop cần phê duyệt riêng.

## Điều kiện để bắt đầu lượt ghi

- Owner cung cấp process-scoped credential ngoài chat.
- Read-only identity/TLS/empty-target preflight PASS.
- Guard V3 local đã có unit tests và không còn hard-code staging cũ.
- V3 integration suite/cleanup đã được review tĩnh.
- Có explicit approval cho migration và fixture trên fingerprint cụ thể.
