# Phase 12.4 — Sổ theo dõi lỗi

| ID | Mức | Triệu chứng | Căn nguyên từ source | Trạng thái và cách đóng |
|---|---|---|---|---|
| UAT-001 | P0 | `/bookings` báo không tải được | Projection bỏ discriminator và snapshot TERMS_V2. Validator list chỉ chấp nhận DTO Direct legacy có đủ giá trị cọc và Zalo | Sửa source và hồi quy. Cần backend UAT nạp bản sửa với database hiện có, rồi xác minh HTTP 200 và thẻ booking bằng Customer thật |
| UAT-002 | P0 | `/bookings/2` trắng | TERMS_V2 đi qua `BookingInfo` dùng nhánh tài chính legacy gọi `.replace()` trên Zalo nullable | Sửa source và hồi quy. Xác minh ID 2 thuộc Customer, màn hình hiển thị điều khoản và CTA đủ điều kiện |
| UAT-003 | P0 evidence | Giới hạn hai yêu cầu đang chờ, chưa đối chiếu cùng actor | Guard nghiệp vụ hiện có tính booking lẻ và series pending, rồi tính riêng occurrences | Giữ nguyên quy tắc. Đối chiếu aggregate actor, trạng thái và CourtSlotLock trong READ ONLY trước khi xác nhận |

Giữ nguyên các booking và khóa hiện có. Tình trạng code đã sửa và tình trạng nghiệm thu runtime được đóng bằng bằng chứng riêng.

## Cập nhật Phase 12.4.1

- **UAT-001 — SOURCE_FIXED / DEPLOY_BLOCKED.** Workspace đang chạy còn hash cũ. Launcher chờ tiến trình con đầu tiên thoát, sau đó dừng tiến trình còn lại và PostgreSQL. Không có cách restart riêng backend qua launcher hiện tại. Không sao chép file vào workspace hoặc dừng tiến trình.
- **UAT-002 — SOURCE_FIXED / REAL_SESSION_BLOCKED.** HTTP frontend trả 200 và bằng chứng Chromium mô phỏng ở Phase 12.4 vẫn hợp lệ. Phiên Chrome thật chưa truy cập được trong lượt này. Chưa xác nhận ID 2 thuộc Customer hay thao tác hủy đủ điều kiện.
- **UAT-003 — LIVE_DATA_BLOCKED.** Listener và đường dẫn cụm khớp bằng chứng hệ điều hành. Chưa xác thực PostgreSQL từ tiến trình kiểm tra. Số pending, occurrence và khóa vẫn chưa xác minh.

## Persistent UAT — 27/11/2026

- **UAT-001:** hash booking service trong workspace persistent khớp bản sửa trong repo. Giữ trạng thái chưa đóng cho đến khi GET và trang lịch đặt sân chạy qua phiên Customer thật.
- **UAT-002/UAT-003:** chưa lấy được phiên Chrome thật hoặc credential PostgreSQL từ nguồn được duyệt. Chưa kiểm chứng ownership #2, pending hoặc slot locks.
- **REG-001:** Backend offline 723/736 PASS. 13 ca kiểm tra migration inventory, provenance và backup/staging thất bại trên checkout hiện tại. Giữ nguyên guard và migration.

### REG-001 — Chạy lại từng ca
Cả 13 ca tái hiện độc lập với PRODUCTION_AUDIT_MIGRATION_DIVERGED trước khi kiểm tra mục tiêu riêng. Inventory checkout có M9 draft ngoài tám migration đã ghim. Giữ nguyên guard; cần chạy các ca phụ thuộc inventory trên artifact tám pin đã được duyệt.

| Ca | Phân loại và kết quả |
|---|---|
| Migration provenance | Inventory tám pin, FAIL |
| Canonical unreviewed manifest | Provenance bị chặn bởi inventory, FAIL |
| Manifest drift | Provenance bị chặn bởi inventory, FAIL |
| Independent approval pins | Provenance bị chặn bởi inventory, FAIL |
| Partial V3 canonical hash | Provenance bị chặn bởi inventory, FAIL |
| Production exact inventory | Guard từ chối checkout có M9, FAIL |
| Migration state seven/eight | Guard inventory chặn trước kiểm tra state, FAIL |
| Read-only production audit | Guard inventory chặn trước kiểm tra transaction, FAIL |
| Missing/failed/diverged migration | Guard inventory chặn trước fixture, FAIL |
| Identity/privilege/schema/index drift | Guard inventory chặn trước fixture, FAIL |
| Inherited/admin roles and sensitive schemas | Guard inventory chặn trước fixture, FAIL |
| Staging 3-to-7 tooling | Guard inventory chặn khi nạp suite, FAIL |
| Staging backup/restore tooling | Guard inventory chặn khi nạp suite, FAIL |
