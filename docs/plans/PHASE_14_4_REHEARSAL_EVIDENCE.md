# Phase 14.4 — Kết quả rehearsal cleanup và Prisma

## Đích và dữ liệu

Cụm Phase 14 đã restore: `E:\BOOKING_REHEARSAL\booking-phase14-f71ab79f71934082bd7d905475935911`, PostgreSQL 17.11. Kết nối Prisma chỉ dùng `127.0.0.1:55434`. Archive/TOC đã kiểm chứng ở Phase 14.2. Phạm vi restore là schema public của ứng dụng, không gồm schema Supabase quản lý.

- Read-only comparison: 18 bảng, 0 ID thừa, 0 ID thiếu. Catalog: 35 FK liên quan, 0 FK chưa validate, 0 FK inbound từ bảng ngoài phạm vi, 0 hành vi xóa ngoài NO ACTION/RESTRICT.
- Cleanup 493 dòng: PostgreSQL đã chạy DELETE với bộ ID và số dòng theo bảng, xác minh rollback bằng snapshot, rồi commit riêng trên bản restore cô lập. Users, OwnerProfiles, amenities và ledger trùng snapshot. Admin 297 và 1074 ACTIVE. Không xóa object lưu trữ.
- Các chênh lệch scope đã xử lý: ảnh 386 và 387 thuộc Facility 566, cùng chính sách hủy khóa 566. Hosted manifest giữ `approved: false`.

## Prisma và kiểm thử

- CLI/Client 7.10.1. Package cô lập: `prisma-rehearsal-BqISMU` dưới cụm Phase 14. `inventory.json` ghi đường dẫn, tên migration và SHA-256 của M1–M3 và cả 10 successor. Inventory nguồn có thể tái tạo bằng `node backend/scripts/inspect-phase11b-successor.js`.
- Stock `migrate deploy`: exit 0, không thấy cảnh báo sửa migration, 10 successor được ghi với đúng checksum và trạng thái hoàn tất, tổng 13 dòng ledger. Nội dung đầy đủ ba dòng M1–M3 giữ nguyên.
- 27 bảng ứng dụng, 27 model, `prisma validate` exit 0. Generate ban đầu exit 1 trong workspace thiếu @prisma/client. Copy dependency 7.10.1 vào workspace cô lập, tắt autoinstall rồi generate lại exit 0.
- DB smoke rollback-only: giá trị role sai bị CHECK từ chối, 6 CHECK successor đã validate, 3 trigger liên quan được bật, PK court_slot_locks và unique booking_slot_id giữ nguyên, 0 lock cũ. Kiểm tra chuyển đổi vai trò chưa đạt: 5 legacy OwnerProfile vẫn gắn với CUSTOMER. SQL exclusive roles chỉ giới hạn tập giá trị role. Chuyển role cần review riêng.
- Regression offline 30/30 với pending budget, pricing, Terms recurring writer và tooling. Chưa chạy DB integration toàn luồng cho shared pending limits, snapshot acceptance và atomic booking.

## Gói triển khai cần review

Dùng duy nhất `_prisma_migrations`. Hiệu ứng M2 đã đối chiếu với 138 constraint khớp chính xác và 13 tương đương. M2 hosted lưu SHA-256 `0974f5b169a465c8aaeff71eaade9aa196feb2079fbb834265333bddb21e0425`; artifact repository là `e6bcd2b52e4fc65968df28d3370d4707665e03e052ec538cba61e051a42c9016`. Đề xuất review ngoại lệ giới hạn đúng project ref `bbjziuzimhvqqxzmsenq`, đúng migration M2 và đúng hai giá trị checksum, sau khi xác thực schema và ledger tại maintenance window. Giữ nguyên guard inventory và mọi kiểm tra khác. Ngoại lệ chưa được triển khai hoặc phê duyệt.

| Artifact | SHA-256 |
|---|---|
| `phase13-cleanup.draft.json` | `91489a66ff4a268c88ddf766a9199fded15b161e0b48ba40d051289b1f28dca1` |
| `phase13-seed-cleanup.transaction.sql` | `5b300fc7cf3fb4e1db98843184e19c20de2263999051e586a4ed421e3fbc7a34` |
| `phase14-cleanup.commit.sql` | `4108870699c4780334856a9d0dcfb5f583d81450c07f6e57ed88bf1de3fd3845` |

Trước mọi thao tác hosted, ghim đúng project, xác minh lại tập ID/FK và freshness của backup trong cửa sổ dừng ghi. Giữ transaction rollback khi scope sai. Nếu đã commit và cần recovery, dùng backup trước thay đổi trên một đích riêng, xác minh rồi mới trình duyệt chuyển đích hoặc phục hồi. Chưa có lệnh ghi hosted được phê duyệt.
