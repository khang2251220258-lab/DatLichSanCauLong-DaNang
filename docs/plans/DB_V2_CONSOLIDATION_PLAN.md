# DB-R02 — Kế hoạch hợp nhất Business Scope V2

## Phase 13.4 — Đích triển khai tại chỗ

### Phase 14 — Gói cleanup đề xuất

Operator xác nhận 58 booking, proof/refund liên quan và 18 cơ sở là dữ liệu thử. Manifest Phase 14 ghim 492 dòng theo evidence hiện có, gồm Facility 566. Phụ thuộc của 566 và toàn bộ tập khóa phải được tái kiểm tra trong cửa sổ dừng ghi. Không xóa tài khoản, OwnerProfile, bảng tham chiếu tiện ích hay ledger. Hai Admin 297 và 1074 được kiểm tra còn ACTIVE.

Bản rehearsal kết thúc ROLLBACK. Bản commit cần backup đã restore kiểm chứng, phê duyệt chính xác các ID, rehearsal thành công và phương án migration có ledger được duyệt. Nếu không phục hồi được SQL M2 gốc, cần review riêng đường nâng cấp forward-only có ledger riêng cho các stage mới, giữ nguyên ledger Prisma lịch sử và ghim checksum M2 hosted như bằng chứng quan sát. Rehearsal trên bản restore đúng đích trước khi xem xét phê duyệt; đường này chưa được triển khai hoặc duyệt.

CSV 50 cơ sở / 173 sân giữ nguyên. Import theo định danh nguồn ổn định và fixture provenance, sau review Owner, Terms, liên hệ, giá và quyền ảnh. Giữ PREVIEW_ONLY cho catalog mô phỏng; cơ chế booking cho graduation demo cần đặc tả và phê duyệt riêng. Chỉ bật API-only sau khi đối chiếu đủ 50/173 và từng ID detail đọc được. Runtime dùng role ứng dụng riêng qua TLS, chỉ đưa URL Express vào frontend.

### Điều chỉnh Phase 13 — Dọn dữ liệu trước nâng cấp

Operator thay chính sách giữ toàn bộ lịch sử bằng dọn các fixture đã xác minh trên sanCauLong. Bảo toàn Admin, dữ liệu thật, nghĩa vụ chưa giải quyết, dữ liệu tham chiếu và ledger. Khóa slot chỉ được đưa vào cùng đồ thị booking được duyệt. Thời điểm đã qua không chứng minh dữ liệu là fixture. Quy trình: phân loại chỉ đọc, backup đúng đích và kiểm chứng restore, phê duyệt manifest ID và dependency, dọn trong transaction, sau đó rehearsal migration có ledger và xét import/cutover riêng.

Operator chuyển ưu tiên sang nâng cấp tại chỗ sanCauLong (ref `bbjziuzimhvqqxzmsenq`). Điều này thay hướng chuẩn bị triển khai trước đó. Phê duyệt chạy SQL và import vẫn là bước riêng sau xác minh M2, tương thích baseline, backup và rehearsal có ledger. Kế hoạch bootstrap cô lập dưới đây là quyết định lịch sử.

Giữ các giao dịch và 75 khóa lịch sử theo bằng chứng operator. Không tạo Terms hồi tố, đổi tình trạng tài chính hoặc chuyển năm Customer có OwnerProfile theo nhóm. Phải xét từng liên kết phê duyệt, vai trò và lịch sử khách trước khi chốt eligibility. Các danh mục mô phỏng giữ provenance và PREVIEW_ONLY, đối chiếu khóa nguồn và các ứng viên trùng với dữ liệu hiện có trước phê duyệt import.

Quyết định đã duyệt: bootstrap DB V2 cô lập với 17 bảng, giữ sanCauLong và ledger đã apply, archive giao dịch mô phỏng, chuyển identity/catalog theo allowlist. Database mới có ledger mới. Tài liệu này là đặc tả, chưa cho phép thao tác database.

## Git checkpoint

Nhánh main, HEAD c89fb65e4ec2f90181d1ef50bce2a2418b5fe26c. Trước DB-R02 có 116 tracked modified, 151 file untracked và không thấy trạng thái staged trong porcelain. Tổng nhóm: backend 92, frontend 138, docs 36, README 1. HEAD là baseline Git có thể tái tạo; phần Business Scope V2 hiện hành cần checkpoint riêng vì gồm source và files untracked.

Sau phê duyệt riêng: ghi HEAD, trạng thái, hash và exact paths; lưu binary-capable tracked diff và bản copy chọn lọc của source untracked vào kho mã hóa có ACL; thử phục hồi trong checkout riêng rồi đối chiếu hash. Curation: giữ source, specs, test, SQL candidate và tooling có dependency; giữ M9 draft riêng như evidence, không nhập vào bootstrap. Loại khỏi checkpoint source thư mục frontend/phase-recurring-confirm-validation-20261122, dist, cache, dependency tree, dump/log, ảnh bằng chứng và runtime manifests. Review backend/.env.example theo tên biến; kiểm tra secrets redacted trong source candidate, loại env thật/credential/token/private certificate material. Không gom toàn bộ untracked hoặc chạy git add .; không stash/reset/clean.

## Legacy removal và API

| Phạm vi | Target và dependency phải đóng |
|---|---|
| OwnerRequest và dual capability | Archive owner_requests và approved_request_id; bỏ OwnerRequest UI/API, FK notification và relation delete guard. Giữ Owner provisioning Admin và profile. |
| Payment/Refund | Archive bank_accounts, payment_proofs, refunds, booking_reconciliation_events và snapshot bank/QR, transfer/payment issue, cọc/số dư. Bỏ mount và UI financial; tách Owner booking list/detail khỏi payments/owner-service.js trước. |
| Expiry và cancellation policy | Archive cancellation_policies, bỏ cutoff snapshot, expires_at, confirmation_expires_at, expired_at và expiry sweeps. Thay query availability/series bằng lifecycle Terms và khóa thật. |
| Deferred | Archive favorites, reviews, review_images, content_pages; bỏ FK review của notifications. Favorite/review vẫn deferred; CMS ngoài scope. |
| Booking classifiers | Bỏ booking_contract, booking_flow_version, booking_flow_variant khỏi persistence khi target chỉ có Terms và mọi query/service/trigger/partial index đã được chuyển. Đừng chỉ bỏ trong Prisma. |
| Browser/API cũ | Trong release chuyển tiếp, DTO V1-compatible có thể trả classifier cố định TERMS_V2, 3 và DIRECT_OWNER_CONTACT ở các endpoint đang đòi exact fields. Không lưu các cột chỉ để phục vụ response. Bỏ các trường khi API/validator tương thích hoặc đã chuyển sang API version mới và client cũ đã hết cửa sổ support. |

Customer-scoped UUID giữ hai namespace one-time/series tương ứng endpoint hiện có. Cùng UUID và canonical intent (court, thời gian/lịch, revision và consent) trả bản ghi gốc trước quota; UUID cùng namespace với intent khác trả conflict xác định. Recovery GET chỉ đọc và chỉ đúng Customer, trả 404 khi không tìm thấy trong phạm vi. Không tự POST lại khi kết quả chưa rõ. Cutover tránh chuyển traffic giữa hai database còn nhận write; request cũ đang mơ hồ phải được đối soát trên nguồn trước khi mở writer. Không import booking legacy để làm replay fixture.

Điểm kiểm code: backend/src/app.js (83–129), modules/bookings/{service,series-service,transaction,direct-pending-budget,dto}.js, courts/availability/{service,slots}.js, facilities/recurring/service.js, payments/owner-service.js, users/admin/service.js, notifications/service.js, analytics/{owner-service,occurrence-insights}.js; frontend/src/routes/AppRoutes.jsx, features/{bookings,recurring,owner,admin}, services/responseValidators.js. Giữ 2 requests/14 sessions, slot atomicity, no expiry và Terms invariants.

## Retained-data manifest

Manifest ngoài source phải pin snapshot ID/time, checksum, exact table/column allowlist, số dòng, ID/FK comparison, row rejection, source/target identity và sequence postflight. Lấy lại counts trước cutover.

| Dữ liệu | Kỳ vọng ban đầu |
|---|---|
| users | 23, sau mapping 2 ADMIN / 16 CUSTOMER / 5 OWNER. Giữ ID, hash, Google subject, lock metadata; kiểm tra Owner dùng được portal mật khẩu. |
| owner_profiles | 5. 298→15 Facility, 299→1, 639→0, 1071→1, 1072→1. Giữ profile/ownership, evidence per owner, không fake admin grant. |
| facilities / courts / facility_images / price_rules | 18 / 34 / 32 references / 16. Kiểm tra FK, hash theo canonical tuple, thứ tự ảnh và đọc storage. |
| amenities / facility_amenities | Tất cả quan hệ đã xác minh, pin counts từ snapshot thực. |
| image_assets | Không có table nguồn theo DB-R01. Chỉ thêm provenance có căn cứ; để FK NULL cho reference chưa có metadata. |
| bookings, booking_series, booking_slots, court_slot_locks, court_blocks, notifications, auth_sessions, password_reset_tokens | Trống ở go-live theo scope đã duyệt; nếu snapshot trước cutover khác, phân loại và xin quyết định trước khi bỏ. |

Thứ tự User → OwnerProfile → Facility → Amenities/Courts → PriceRule, FacilityAmenity, ImageAsset → FacilityImage. Với các sequence giữ ID, kiểm tra next value > max(id). Không import legacy payments, sessions/reset tokens, acceptance, nhãn synthetic, license hoặc Terms suy diễn. Giữ source status/metadata có bằng chứng. V2 chỉ cho booking nếu Facility/Owner/Court hợp lệ, eligibility đã xác minh, có current Terms revision và phone, có pricing/opening coverage và availability; atomic writer kiểm lại. Eligible for public visibility và booking-ready là hai điều kiện riêng.

## Bootstrap và deployment boundary

Dùng artifact/checkout riêng cho V2, schema riêng và prisma.config riêng trỏ migration directory V2 riêng. Commit lịch sử và tám pin giữ nguyên trong artifact legacy; tuyệt đối không đưa M1–M9 hoặc candidate vào ledger bootstrap. Chỉ một đường migration đã review cho database V2 mới. Config bắt buộc biến V2 riêng, target host/project, port/database/role/CA và fingerprint được pin độc lập. Không đọc DATABASE_URL/DIRECT_URL chung hoặc env legacy. Guard fail closed khi target thiếu, bằng sanCauLong, project sai, hoặc schema đích đã tồn tại ngoài ledger được duyệt. Dùng migrator riêng và runtime role DML tối thiểu, không DDL.

Lệnh tương lai, sau khi tạo config và manifest được duyệt, từ artifact V2: npm.cmd ci --ignore-scripts; npm.cmd exec -- prisma validate --config prisma-v2.config.ts; npm.cmd exec -- prisma generate --config prisma-v2.config.ts; chỉ runner guard đã xác minh target mới gọi npm.cmd exec -- prisma migrate deploy --config prisma-v2.config.ts. Kiểm tra ledger thật, checksum và catalog sau boot. Phase 11B giữ giá trị rehearsal tương thích, không phải ledger deployment của DB-R02.

## DB-R03 đến DB-R09

| Task | Kết quả cần giao và gate |
|---|---|
| DB-R03 | Review target DDL, tạo schema/config/bootstrap migration tách biệt và test guard offline; phê duyệt code/schema trước mọi kết nối. |
| DB-R04 | Chuyển backend sang schema V2, tách Owner booking, bỏ legacy dependencies, giữ auth/lock/notification và DTO bridge; offline regression. |
| DB-R05 | Đồng bộ frontend và validators, bỏ màn hình legacy, test Terms/role/recovery và build; xác nhận API compatibility. |
| DB-R06 | Phê duyệt backup production cụ thể, xác minh snapshot và archive/restore cô lập, inventory ảnh/avatar; dừng nếu checksum, counts hoặc ACL lệch. |
| DB-R07 | Thực thi bootstrap và retained import trên target cô lập sau phê duyệt; kiểm tra roles, provenance, sequence, FK, assets, empty tables. |
| DB-R08 | Rehearsal PostgreSQL thật về race, rollback quanh COMMIT, 2/14, slot invariant, Terms snapshots, auth ba role và backup/rollback; ledger-aware deploy thử. |
| DB-R09 | Phê duyệt cutover, freeze, đối soát delta, smoke và rollback; giữ source theo retention. Hủy dữ liệu/archive chỉ theo quyền riêng. |

Còn cần chốt reference provenance và đóng gói evidence, xác minh Owner login, retention và cửa sổ freeze, target identity/credentials/CA, khả năng export và restore grants/extensions, bằng chứng ảnh/avatar và thời điểm gỡ DTO bridge. Giữ ba việc mở: mất kết nối thật quanh COMMIT, runtime baseline cũ còn hỗ trợ và ledger-aware deployment rehearsal. READY_FOR_DEPLOYMENT: NO.
