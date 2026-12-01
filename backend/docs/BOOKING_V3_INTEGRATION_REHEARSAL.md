# Booking V3 integration rehearsal

> Runtime note 2026-10-27: controlled integration exposed that the baseline
> notification CHECK constraint did not include Booking V3 event types. Migration
> `20261029000000_booking_v3_notification_events` must be applied to the isolated
> rehearsal database before another live integration run. The runner now treats
> a Node test failure as a non-zero process result even when cleanup and the
> post-verifier pass.

Tài liệu này mô tả suite rehearsal có ghi dữ liệu **chỉ** trên PostgreSQL local đã được xác minh là `booking_v3_rehearsal`. Việc chuẩn bị tài liệu hoặc chạy unit test không cấp quyền chạy suite live.

## API thực tế

### Customer / guest

- `GET /api/v1/courts/:id/availability?date=YYYY-MM-DD`: lịch trống công khai, chỉ đọc.
- `POST /api/v1/bookings`: tạo booking theo `BOOKING_FLOW_VERSION` của backend.
- `GET /api/v1/bookings` và `GET /api/v1/bookings/:id`: danh sách/chi tiết của Customer.
- `POST /api/v1/bookings/:id/transfer-claim`: Customer khai báo đã chuyển khoản cho V3.
- `POST /api/v1/bookings/:id/payment-recheck`: Customer yêu cầu kiểm tra lại khi booking ở `PAYMENT_ISSUE`.
- `POST /api/v1/bookings/:id/cancel`: hủy theo rule hiện hành.

### Owner

- `GET /api/v1/owner/bookings` và `GET /api/v1/owner/bookings/:booking_id`.
- `POST /api/v1/owner/bookings/:booking_id/payment-confirm`.
- `POST /api/v1/owner/bookings/:booking_id/payment-not-received`.
- `POST /api/v1/owner/bookings/:booking_id/payment-issue-close`.
- Các route V1/V2 `confirm`, `reject`, `cancel`, `complete` vẫn độc lập theo version/state.

Tất cả mutation xác thực đều giữ authentication, Origin và CSRF của application. Suite service-level không được dùng làm bằng chứng rằng HTTP middleware đã được chạy.

## Coverage hiện có

`test/booking-v3.integration.js` dùng service thật, Prisma adapter thật và PostgreSQL rehearsal thật để kiểm tra:

- V1/V2 vẫn tạo và xử lý sau migration V3.
- V3 tạo `PENDING_PAYMENT`, snapshot VietQR/ngân hàng và khóa slot nguyên tử.
- Hai request đồng thời cùng slot chỉ có một request thành công.
- Booking chưa claim hết hạn và nhả lock.
- Claim idempotent tạo đúng một reconciliation event, giữ lock; Owner đúng quyền xác nhận.
- Owner khác bị từ chối và notification không lộ sang tài khoản khác.
- `PAYMENT_ISSUE`, Customer recheck, Owner close có lý do; lock được giữ/nhả đúng state.
- Cancellation sau bằng chứng đối soát tạo Refund theo contract V3.
- Cleanup chỉ dùng ID được suite ghi nhận và xác minh prefix test đã biến mất.

Chưa có bằng chứng live trong lượt chuẩn bị này cho toàn bộ middleware HTTP, cookie/CSRF, status code và response DTO. Đây là gap cần một suite HTTP rehearsal riêng hoặc mở rộng suite hiện hành sau khi được phê duyệt; không được ghi nhận là PASS từ coverage service-level.

## Guard và trình tự chạy

Runner `scripts/run-booking-v3-integration.ps1` fail-closed theo thứ tự:

1. Yêu cầu confirmation ghi rehearsal hiện hành.
2. Yêu cầu confirmation live-test thứ hai qua tham số bắt buộc.
3. Xóa `DATABASE_URL` và `DIRECT_URL` khỏi process con.
4. Node coordinator pin local database `booking_v3_rehearsal`, user `booking_v3_runner`, OID `16949`, port `5432`; expected env và fingerprint chỉ là lớp kiểm tra bổ sung.
5. Coordinator lấy `pg_try_advisory_lock` bằng một `pg.Client` riêng và giữ nguyên connection tới sau cleanup/post-verification. Heartbeat mất lock sẽ terminate child và fail-closed.
6. Chạy verifier read-only cho fixture V1/V2 gốc.
7. Chạy integration suite.
8. Luôn chạy lại verifier fixture sau suite, kể cả suite thất bại.
9. Giải phóng advisory lock trong `finally`, rồi xóa confirmation live-test và URL generic khỏi process runner.

Suite dùng prefix `TEST_V3_<UUID>` và danh sách ID được tạo trong process. Cleanup không truncate/reset/seed và không được xóa ba booking fixture baseline.

Mỗi run tạo journal tại `backend/.booking-v3-rehearsal/<run-id>.json`. File được ghi qua temporary file + atomic rename, không chứa credential/token, và được gitignore. Journal ghi pending operation trước insert, ID sau insert, cùng trạng thái preflight/test/cleanup/post-verify. File chỉ bị xóa khi cleanup và post-verifier đều PASS; nếu thất bại, giữ file để điều tra và cleanup thủ công theo exact IDs.

## Lệnh live (chỉ sau phê duyệt riêng)

Trong PowerShell đã cấu hình đầy đủ `BOOKING_V3_REHEARSAL_*`, bao gồm confirmation ghi rehearsal:

```powershell
Set-Location 'C:\path\to\project\backend'
& '.\scripts\run-booking-v3-integration.ps1' -ConfirmRun 'I_APPROVE_BOOKING_V3_LIVE_TEST_WRITES'
```

Không chạy lệnh này nếu target không phải local `booking_v3_rehearsal`, OID đã xác minh không khớp, hoặc fixture verifier preflight không PASS.
