# Phase 14.3 — Rehearsal sanCauLong

- Bản restore schema `public` đã ghim được dùng lại tại `E:\BOOKING_REHEARSAL\booking-phase14-f71ab79f71934082bd7d905475935911`. Rehearsal tiếp tục bằng PostgreSQL single-user trên cụm đã dừng, không mở listener. Không restore lại. Schema do Supabase quản lý nằm ngoài phạm vi.
- Ảnh 386 và 387 đều thuộc Facility 566. Catalog có 0 FK trỏ vào `facility_images`. Hai SQL ghim thêm cả ID lẫn Facility. Manifest 492 giữ `approved: false`.
- Cleanup thật trên cụm cô lập dừng trước DELETE với `SCOPE_DRIFT_cancellation_policies`. Bản restore có 16 policy; 15 thuộc manifest, policy thừa có khóa `facility_id=566`. Snapshot các bảng có phạm vi xóa, users, OwnerProfiles, amenities và ledger trước/sau khớp. Chưa chạy rollback sau DELETE hay isolated commit. Hai Admin tiếp tục ACTIVE.
- Ghép 151 constraint theo schema/table/name với bản M1–M3 tham chiếu. Có 138 khớp chính xác và 13 tương đương về biểu thức. Chỉ phép chuyển cast mảng varchar sang text thành cast text trên mỗi phần tử tạo khớp chính xác cả định nghĩa. Đã đối chiếu cột, validation, deferrability, locality, inheritance, parent và collation override; locale nguồn hosted chưa được ghi nhận. Không sửa comparator dùng chung.
- Checksum M2 lịch sử vẫn lệch. Ưu tiên khôi phục chính xác SQL triển khai M2 từ source artifact đáng tin và kiểm chứng SHA-256 hosted trước khi dựng gói Prisma. Nếu thiếu artifact, đưa quyết định migration tracking ra review kiến trúc. Giữ nguyên ba dòng ledger, các checksum và guards. Không tạo ledger thứ hai.
- Inventory mười successor có thể tái tạo bằng `node backend/scripts/inspect-phase11b-successor.js`. Rehearsal successor trên đích Phase 14 chờ scope cleanup được chốt.

## SHA-256 của artifact cleanup đã cập nhật

| Artifact | SHA-256 |
|---|---|
| `phase13-cleanup.draft.json` | `c3ec186c7c31c5bbd14e1a35e51a15bafa6eb2c068ec2fef48b3738a54f3d327` |
| `phase13-seed-cleanup.transaction.sql` | `6dff8f6489f0ab7dbf011c027f0b7dfbdfb98ebf9d5cda332d25c945ca215331` |
| `phase14-cleanup.commit.sql` | `cb2176c168bbde7fc79b12e9a2b5ed75a6b67df349937c92b13a37b5939b3d41` |

Sau khi có phạm vi cleanup chính xác, rehearsal phải qua rollback sau DELETE, isolated commit và rehearsal migration. Trong cửa sổ bảo trì hosted, chạy preflight chỉ đọc lại trên đúng ref và đối chiếu chính xác các dependency, ID và hash với manifest đã duyệt. Dừng trước COMMIT nếu có sai lệch. Sau COMMIT, recovery là restore archive đã ghim sang đích riêng để xác minh trước khi chuyển ứng dụng hoặc phục hồi có phê duyệt.
