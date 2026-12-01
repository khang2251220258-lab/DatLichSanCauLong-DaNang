# Phase 14.6 — Release candidate và import rehearsal

**Hosted approval: false.** Cụm duy nhất đã ghi dữ liệu là PostgreSQL Phase 14 tại `E:\BOOKING_REHEARSAL\booking-phase14-f71ab79f71934082bd7d905475935911`, loopback `127.0.0.1:55434`. Dùng lại bằng chứng backup, restore, cleanup 493 dòng, Prisma 7.10.1, schema 27 model và integration 12/12 từ Phase 14.4–14.5.

## Inventory và M2

- M9 draft được chuyển nguyên byte sang `docs/plans/phase14-successor/20261124000000_recurring_booking_v3_direct/migration.sql`. SHA-256 giữ nguyên `7e9a101345ab2c3ca0c674a4015d53ade06cfa29a36e6451d12fc47b66717e1e`. Tên migration trong gói 13 bước giữ nguyên. Legacy runner tiếp tục đòi đúng tám thư mục SQL và tám checksum.
- Release candidate kiểm đúng 13 thư mục, chỉ một SQL mỗi thư mục, lockfile và checksum nguyên byte. Exception yêu cầu đúng project, direct host, database, xác minh TLS, snapshot repeatable read read-only, review catalog đã ghim hash độc lập, ledger hoàn tất tại mốc trước/sau và đúng hai checksum M2. Comparator chỉ trả `approvedForHosted: false`. Chưa có current hosted attestation đã duyệt. Giữ nguyên ledger lịch sử.
- Tái tạo đường dẫn và SHA-256 của 3 baseline và 10 successor bằng `node backend/scripts/inspect-phase11b-successor.js`. Gói đã rehearsal với Prisma 7.10.1 là thư mục `prisma-rehearsal-BqISMU` bên trong cụm Phase 14. Bằng chứng cleanup và hashes nằm trong [Phase 14.4](./PHASE_14_4_REHEARSAL_EVIDENCE.md).

## Tài khoản

Giữ kết quả chuyển User 298, 299 và 639. Giữ User 1071 và 1072 ở CUSTOMER với OwnerProfile và nguồn phê duyệt cũ. Forgot/reset yêu cầu hash hiện có; change password yêu cầu mật khẩu hiện có. Luồng đã duyệt không thêm mật khẩu cho tài khoản hiện chưa có hash. Exclusive roles cấp capability theo role, nên profile lịch sử không cấp Owner capability. Không tạo mật khẩu, gửi email hoặc thay đổi Admin 297 và 1074. Cohort tài khoản lịch sử vẫn là 18 CUSTOMER, 3 OWNER và 2 ADMIN.

## Import cô lập

`node backend/scripts/run-phase14-prisma-rehearsal.js dataset` kiểm đúng target và ledger, thực thi batch có advisory lock, xác nhận phạm vi rồi so sánh ID khi chạy lại. PostgreSQL PASS với 50 cơ sở, 173 sân, 50 price rules, 50 bộ Terms preview, zero booking và slot locks trong preflight, ledger giữ nguyên. Có hai danh tính synthetic riêng trong rehearsal cho provenance quản trị và Owner, không có mật khẩu, email dùng `example.invalid`. Không dùng Owner lịch sử cho dữ liệu mô phỏng.

Batch dùng khóa `DEMO-FAC-001` đến `DEMO-FAC-050`, giờ mở cửa và giá từ CSV; cơ sở DRAFT/PREVIEW_ONLY, sân INACTIVE. Placeholder điện thoại chỉ nằm trong draft cô lập. Bảy phường chưa xác minh dùng phường gán tạm, công khai ghi là dữ liệu rehearsal. Không gán tiện ích thiếu evidence. Không tạo FacilityImage, không upload 46 WebP chưa có mapping và quyền venue; tiếp tục dùng SVG dự án hoặc placeholder có nhãn minh họa. Truy vấn public service trên PostgreSQL trả 0 draft và 0 bookable. Public read dùng adapter pg trong bài kiểm tra để SQL fragment được dựng bằng cùng runtime Prisma với service.

## Trình tự xem xét production

1. Ghim đúng project ref, xác minh lại backup mới và restore kiểm chứng, đo lại toàn bộ tập ID/FK 493 trong cửa sổ ngừng ghi. Chốt catalog attestation trước/sau và phê duyệt ngoại lệ M2.
2. Sau phê duyệt riêng, chạy transactional cleanup đã ghim rồi deploy 10 successor bằng package 13 bước. Giữ nguyên 3 dòng ledger lịch sử và kiểm checksum của 10 dòng mới. Xác nhận phương án chuyển đúng ba Owner và thu hồi session trước khi bật phân quyền độc quyền.
3. Hosted dataset cần một Owner demo được duyệt, đối chiếu bảy phường, dữ liệu liên hệ không định danh thật và kiểm duyệt ảnh/tiện ích. CHECK M8 yêu cầu cơ sở mang phân loại synthetic giữ PREVIEW_ONLY. Runtime không được vượt ràng buộc này để mở booking.
4. Express chỉ nhận `DATABASE_URL` từ secret store backend với runtime role quyền tối thiểu, tách migrator/auditor. Ghim CA bằng `DATABASE_CA_PATH`; chỉ dùng `DIRECT_URL` với CLI khi cần. Xác minh TLS verify-full và giới hạn localhost cho smoke. Frontend chỉ nhận `VITE_API_BASE_URL`, giữ preview catalog cho đến khi chính sách hiển thị và import được xác minh rồi mới chuyển `VITE_PUBLIC_CATALOG_MODE=api-only`.
5. Sau schema và access smoke, bật lần lượt `EXCLUSIVE_ROLES_SCHEMA_VERIFIED`, `BOOKING_TERMS_V2_SCHEMA_VERIFIED`, `BOOKING_TERMS_V2_ENABLED` và cuối cùng `RECURRING_V3_DIRECT_ENABLED` sau recurring smoke. Chưa chạy smoke trên hosted và chưa phê duyệt lệnh ghi.

Nếu preflight không khớp, dừng trước COMMIT. Nếu lỗi sau commit, dừng ghi và phục hồi archive đã ghim vào đích riêng, so sánh schema, ledger và dữ liệu trước khi phê duyệt recovery cutover.

## SHA-256 bổ sung

| Artifact | SHA-256 |
|---|---|
| `phase14-release-review.js` | `6de28e77c58de6b964b4da24f7d42ef219166a1c58e7083227ca36b562ccaf8a` |
| `phase14-dataset-rehearsal.js` | `99471dee4192726eae6888923516ba8fcd17945de2327b42b25a1eaf546359e1` |
| `run-phase14-prisma-rehearsal.js` | `dab27d07e41f5c1dc39a769a2fb01f057f56463b4c23a567d9aebb1c1872401c` |
| `demo-facility-images.manifest.json` | `25c11dd27533fcd44026a046c1fb5ca34fff15f32e47ddc37bc5c9581450b678` |

Backend `npm.cmd test`: 773/773 PASS, 0 skipped. Frontend 735/735 PASS là bằng chứng Phase 14.5 được dùng lại vì Phase 14.6 không đổi frontend.
