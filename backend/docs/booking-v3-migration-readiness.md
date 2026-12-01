# Booking V3 migration readiness

Ngày rà soát: 2026-10-27. Tài liệu này là bằng chứng chuẩn bị; **không phải** bằng chứng migration đã được apply.

## Kết luận hiện tại

- Database chính đang ghi nhận đúng ba migration đã hoàn tất: `20260922000000_init`, `20261015000000_booking_v2_foundation`, `20261017000000_recurring_booking_foundation`.
- Hai migration V3 chỉ có trong source, theo đúng thứ tự reconciliation trước VietQR/notification, và chưa được database ghi nhận.
- Schema PostgreSQL hiện chưa có các cột V3 hoặc bảng `booking_reconciliation_events`; bảng `notifications` đã tồn tại từ initial migration nên migration V3 không tạo lại bảng này.
- Source hiện tham chiếu các cột V3 ngay cả khi flow runtime là V1. Vì vậy source mới và database cũ không phải một tổ hợp chạy an toàn; cần apply đủ cả hai migration trước khi khởi động source mới.
- Read-only snapshot: 58 Booking, tất cả `booking_flow_version = 1`; không có status ngoài ma trận V1/V2 và không có vi phạm confirmation deadline hiện hành.

## Baseline dữ liệu tổng hợp

| Nhóm | Kết quả read-only |
| --- | ---: |
| Booking | 58 |
| BookingSlot | 161 |
| CourtSlotLock | 75 |
| PaymentProof | 37 |
| Refund | 9 |
| BookingSeries | 0 |
| Notification | 0 |
| BankAccount | 15 |

Booking theo status: CANCELLED 10, COMPLETED 3, CONFIRMED 10, EXPIRED 12, PENDING_CONFIRMATION 10, PENDING_PAYMENT 8, REJECTED 5.

Các số liệu trên là snapshot tại thời điểm audit, không phải invariant lâu dài. Chạy lại file `booking-v3-migration-readonly-checks.sql` ngay trước cửa sổ bảo trì.

## Review migration `20261027000000_booking_v3_reconciliation`

- Additive, nullable: các timestamp/reason reconciliation và `facility_phone_snapshot` không buộc dữ liệu lịch sử phải backfill.
- Thay constraint flow `1,2` bằng `1,2,3`, giữ deadline V1/V2 và yêu cầu V3 không có `confirmation_expires_at`.
- Mở rộng status thêm `PAYMENT_ISSUE`; giữ nguyên toàn bộ status cũ.
- Constraint reconciliation buộc dữ liệu V1/V2 không mang metadata V3, và kiểm tra metadata cốt lõi cho V3.
- Tạo bảng audit append-only với FK `RESTRICT`, action allowlist, reason 1–500 ký tự nếu có và hai index phục vụ lịch sử.
- Không UPDATE/DELETE/TRUNCATE dữ liệu cũ.
- Đã bổ sung `BEGIN`/`COMMIT` để việc thay constraint và tạo bảng là nguyên tử trong từng file.

## Review migration `20261028000000_booking_v3_vietqr_notification`

- Thêm `bank_accounts.bank_bin`, `bookings.bank_bin_snapshot` và `bookings.transfer_reference_snapshot` dưới dạng nullable để tương thích dữ liệu cũ.
- BankAccount cũ có `bank_bin = NULL` vẫn hợp lệ; chỉ cấu hình dùng cho V3 mới cần BIN/account hợp lệ.
- Booking V1/V2 bắt buộc hai snapshot V3 là NULL; Booking V3 bắt buộc BIN, account snapshot và transfer reference đúng định dạng.
- Không sửa snapshot ngân hàng của booking lịch sử khi Owner cập nhật BankAccount.
- Không tạo lại `notifications`; schema notification hiện hữu đủ cho module V3.
- Đã bổ sung `BEGIN`/`COMMIT` để cột và constraint được apply nguyên tử trong file.

## Tương thích V1/V2/V3

- V1: sau khi apply đủ hai migration, các cột V3 nullable và constraint nhánh non-V3 giữ create/read hiện hành hợp lệ.
- V2: deadline và booking snapshots hiện hữu không đổi; reconciliation/VietQR snapshot phải NULL.
- V3: create phải từ chối trước khi giữ slot nếu Facility chưa có Bank BIN/account hợp lệ. V3 không được bật chỉ vì schema đã tồn tại.
- Refund: V1 tiếp tục dựa vào PaymentProof APPROVED; V2 dựa vào confirmation evidence hiện hành; V3 chỉ dựa vào owner confirmation/reconciliation evidence. Migration không backfill hay tự tạo Refund.
- Source mới không tương thích với database chưa migrate vì Prisma select/create có thể tham chiếu cột V3 ngay trong flow V1.

## Rủi ro lock và downtime

- `ALTER TABLE`, thay CHECK constraint và tạo bảng/index cần lock; `ADD CHECK` quét dữ liệu hiện hữu để validate.
- Với snapshot hiện tại chỉ 58 Booking và 15 BankAccount, thời gian quét dự kiến nhỏ, nhưng không được cam kết zero-downtime.
- `CREATE INDEX` của bảng reconciliation mới không phải quét dữ liệu lịch sử vì bảng vừa tạo rỗng.
- Hai migration là hai transaction riêng. Nếu migration đầu thành công và migration hai thất bại, schema ở trạng thái trung gian có flow 3 nhưng thiếu VietQR columns. Ứng dụng phải tiếp tục dừng ghi và không được khởi động source mới cho đến khi migration hai thành công hoặc restore/roll-forward được phê duyệt.
- Cần cửa sổ bảo trì ngắn, dừng toàn bộ writer và xác minh không còn transaction dài trước khi apply.

## Go/no-go hiện tại

**NO-GO để apply ngay.** SQL đã sẵn sàng cho bước phê duyệt kỹ thuật, nhưng còn các gate vận hành: backup có restore test, cửa sổ maintenance, preflight mới nhất, credential migration đúng target, và kế hoạch smoke/rollback được người dùng phê duyệt. Không bật `BOOKING_FLOW_VERSION=3` trong cùng bước migration.
