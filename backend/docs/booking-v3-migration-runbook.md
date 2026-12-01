# Runbook migration Booking V3

Runbook này chuẩn bị cho lượt được phê duyệt riêng. Không chạy các bước mutation chỉ vì tài liệu này tồn tại.

## 1. Điều kiện bắt buộc trước khi apply

1. Xác minh chính xác target database chính và environment; fail closed nếu khác target được người dùng phê duyệt.
2. Git commit chứa schema, hai migration và source tương ứng đã được review; worktree triển khai sạch.
3. Chạy read-only checks và xác nhận không có migration failed/rolled-back/dang dở, constraint name khớp, dữ liệu cũ không vi phạm.
4. Tạo backup PostgreSQL/Supabase nhất quán bằng cơ chế được owner phê duyệt. Không lưu dump trong repository.
5. Restore backup vào database cô lập và kiểm tra schema, migration history, row counts cùng các read smoke quan trọng. Backup chưa restore-test không được coi là recovery evidence.
6. Chốt cửa sổ bảo trì và dừng mọi writer: backend, worker, CLI, integration test, seed/importer và thao tác admin.
7. Giữ `BOOKING_FLOW_VERSION` hiện hành; không bật V3 trong bước schema migration.

## 2. Backup và recovery

- Ưu tiên Supabase managed backup/PITR nếu plan hỗ trợ; nếu dùng `pg_dump`, dùng credential/CA được phê duyệt, output mã hóa vào nơi lưu trữ riêng ngoài Git.
- Backup phải gồm schema, data và `_prisma_migrations`; ghi nhận thời điểm, target fingerprint và checksum file mà không ghi secret.
- Recovery chuẩn là restore bản backup đã kiểm chứng sang target phù hợp hoặc roll-forward bằng SQL đã review. Không tự viết down migration trên database có Booking V3 vì drop column/table sẽ mất lịch sử reconciliation.
- Quyền restore database chính cần phê duyệt riêng. Không tự restore trên incident chưa phân loại.

## 3. Preflight trong maintenance

1. Xác nhận writer đã dừng và không còn transaction dài/lock blocker.
2. Chạy `booking-v3-migration-readonly-checks.sql` với statement/lock timeout.
3. Xác nhận migration source theo thứ tự:
   - `20261027000000_booking_v3_reconciliation`
   - `20261028000000_booking_v3_vietqr_notification`
4. Xác nhận database chỉ có ba migration baseline đã hoàn tất và không có V3 object.
5. Xác nhận các constraint nguồn `m15_bookings_flow_version_check`, `m15_bookings_confirmation_deadline_check`, `m02_bookings_status_check` tồn tại đúng tên.

## 4. Apply (chỉ trong lượt được phê duyệt)

1. Cấu hình Prisma CLI bằng process-scoped credential và CA đúng target; không sửa `.env` hoặc in URL.
2. Chạy đúng repository-supported `prisma migrate status` để xác nhận pending set.
3. Recheck target identity ngay trước mutation.
4. Chạy **chỉ** `prisma migrate deploy`.
5. Nếu migration đầu thành công nhưng migration hai thất bại: giữ maintenance, không khởi động ứng dụng, thu thập safe error, và ưu tiên sửa/roll-forward migration hai. Chỉ restore khi owner phê duyệt và restore plan đã kiểm chứng.

## 5. Post-migration verification

1. `_prisma_migrations` có đủ 5 migration, tất cả finished, không rolled back.
2. Kiểm tra các cột V3, bảng reconciliation, FK/CHECK/index và notification table hiện hữu.
3. Chạy `prisma validate` và kết nối Prisma read-only.
4. Khởi động backend với flow hiện hành (không tự bật V3), kiểm tra health/readiness.
5. Smoke Booking V1 bằng test cô lập được phê duyệt; kiểm tra đọc Booking V1/V2 lịch sử, PaymentProof và Refund.
6. Trên database test cô lập: cấu hình Bank BIN cho Facility fixture, kiểm tra V3 create, atomic slot lock, expiry, claim, owner reconciliation, dispute, notification và refund.
7. Chỉ sau khi toàn bộ evidence đạt và có quyết định cutover riêng mới thay `BOOKING_FLOW_VERSION=3`.

## 6. Phân tách môi trường kiểm thử

- Database chính: chỉ migration đã phê duyệt, read verification và smoke tối thiểu có fixture/cleanup được phê duyệt riêng.
- Database test cô lập: concurrency, failure injection, rollback, đầy đủ V3 lifecycle và cleanup.
- Không chạy seed/reset/truncate hoặc integration suite ghi dữ liệu trên database chính.

## 7. Tiêu chí abort

Abort/giữ maintenance nếu target mismatch, backup chưa restore-test, migration history bất thường, constraint source thiếu, preflight có vi phạm, lock timeout, migration fail, schema post-check thiếu object, hoặc read smoke V1/V2 lỗi. Không bật ứng dụng để “thử tiếp” trên schema trung gian.
