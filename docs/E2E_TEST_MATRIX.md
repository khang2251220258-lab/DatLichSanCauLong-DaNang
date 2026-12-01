# E2E Test Matrix — Booking V3 Direct Owner Contact

Ngày cập nhật: 2026-11-02

## Quy ước bằng chứng

- `AUTOMATED TEST PASS`: unit/component/API-contract test đã chạy.
- `MOCK E2E PASS`: Playwright đi qua UI thật nhưng API được mô phỏng trong trình duyệt.
- `REAL DATABASE INTEGRATION PASS`: PostgreSQL rehearsal riêng; chỉ dùng bằng chứng từ lượt đã được phê duyệt trước đó.
- `MANUAL BROWSER E2E PASS`: thao tác Chrome thật trên rehearsal riêng; chỉ dùng bằng chứng đã ghi nhận trước đó.
- `SOURCE IMPLEMENTED` không đồng nghĩa `PASS`.
- `NOT RUN` và `BLOCKED` không được quy đổi thành `PASS`.

## Ma trận

| ID | Vai trò | Điều kiện ban đầu | Các bước chính | Kết quả mong đợi | Kết quả thực tế | Loại test | Bằng chứng | Trạng thái | Defect | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|---|
| OWN-01 | Guest/Admin | Email chưa tồn tại | Đăng ký, gửi Owner Request, Admin duyệt | User giữ CUSTOMER và có thêm OWNER | Source và test module hiện có; chưa chạy xuyên UI trong lượt này | Offline regression | `backend/test/owner-request.test.js`, frontend owner/admin tests | NOT RUN | — | P0 |
| OWN-02 | Owner/Admin | Owner hợp lệ | Tạo Facility, submit, Admin approve | ACTIVE có lifecycle metadata hợp lệ | Source implemented; chưa chạy full browser lifecycle | Source implemented | Facility routes/services/spec | NOT RUN | — | P0 |
| OWN-03 | Owner | Facility thuộc Owner khác | Mở/sửa Facility | Bị từ chối ownership | Được bao phủ ở backend regression, chưa browser live | Automated | backend facility tests | PASS | — | P0 |
| OWN-04 | Owner | Facility editable | Cấu hình Court, PriceRule, policy, contact | Dữ liệu hợp lệ và thuộc đúng Facility | Các module/source và test riêng có; chưa full E2E | Automated | backend/frontend configuration tests | PASS | — | P0 |
| OWN-05 | Guest | Facility chưa ACTIVE | Tìm kiếm/public detail | Không xuất hiện như cơ sở nhận booking | Backend visibility predicate có test; chưa live browser lượt này | Automated | public-facility tests | PASS | — | P0 |
| PUB-01 | Guest | Có Facility ACTIVE | Mở Home và danh sách | Trang tải, chỉ dữ liệu public | Component regression hiện có | Automated | `frontend/test/home.test.jsx`, facilities tests | PASS | — | P0 |
| PUB-02 | Guest | Có nhiều Facility | Tìm theo tên/khu vực hỗ trợ | Kết quả và empty state đúng | Existing UI tests; chưa mock full-flow mới | Automated | frontend facilities/search tests | PASS | — | P0 |
| PUB-03 | Guest/Customer | Facility 8 mock hợp lệ | Mở detail, xem Court/giá/policy | Hiển thị đúng contract | UI thật, mock API | Mock E2E | `frontend/e2e/booking-v3-business-mock.spec.js` test 1 | PASS | — | P0 |
| PUB-04 | Customer | Slot tương lai AVAILABLE | Chọn 2 slot liên tiếp | CTA bật, summary đúng | UI thật, mock API | Mock E2E | same test | PASS | — | P0 |
| PUB-05 | Guest | Chưa đăng nhập | Chọn slot và tiếp tục | Điều hướng login, giữ draft hợp lệ | Có component tests; chưa browser trong suite mới | Automated | frontend facility/auth tests | PASS | — | P1 |
| PUB-06 | Guest | URL/filter không kết quả/API lỗi | Search/refresh | Empty/error/retry rõ ràng | Có component contract tests | Automated | frontend facilities tests | PASS | — | P1 |
| BKG-01 | Customer | Direct Contact, 2 slot hợp lệ | Confirm booking | POST một lần, PENDING_CONFIRMATION | UI thật với strict response mock | Mock E2E | mock test 1 | PASS | — | P0 |
| BKG-02 | Customer | Booking vừa tạo | Mở detail | Có code, phone/Zalo, cọc 30%, còn lại 70% | 24.000đ/56.000đ trên tổng 80.000đ | Mock E2E | mock test 1 | PASS | — | P0 |
| BKG-03 | Customer | Direct Contact | Mở booking/payment UI | Không VietQR/PaymentProof/upload | Không xuất hiện | Mock E2E | mock test 1 | PASS | — | P0 |
| BKG-04 | Hai Customer | Cùng Court/time | Gửi đồng thời | Một winner, không orphan lock | Đã PASS PostgreSQL rehearsal ở Task 10I-D.4; không chạy lại | DB integration | `backend/test/booking-v3-direct.integration.js` | PASS | — | P0 |
| BKG-05 | Customer | Cùng create_request_id | Gửi đồng thời/recovery | Không duplicate, recovery authoritative | Đã PASS PostgreSQL rehearsal; không chạy lại | DB integration | same integration suite | PASS | — | P0 |
| BKG-06 | Customer | 2 Direct pending | Tạo booking thứ ba | Bị chặn pending limit | Đã PASS PostgreSQL rehearsal; không chạy lại | DB integration | same integration suite | PASS | — | P0 |
| BKG-07 | Customer | Pending Direct | Chờ qua timeout cũ | Không auto-expire/release | Source và integration Direct đã xác minh | DB integration | direct integration suite | PASS | — | P0 |
| BKG-08 | Customer | URL `/bookings?utm_source=...` | Mở history | UTM không chuyển sang API | API call mock có query rỗng | Mock E2E | mock test 1 | PASS | — | P1 |
| BKG-09 | Customer | Double click/network unknown | Tạo booking | Mutation lock; recovery bằng create_request_id, không auto retry | Unit/contract tests có; chưa browser fault injection mới | Automated | direct customer tests | PASS | — | P0 |
| CNF-01 | Owner | Direct pending thuộc mình | Mở list/detail, confirm một lần | CONFIRMED, action biến mất | UI thật với mock API | Mock E2E | mock test 2 | PASS | — | P0 |
| CNF-02 | Owner/Customer | Confirm và cancel đồng thời | Hai transaction cạnh tranh | Một trạng thái cuối hợp lệ, lock đúng | Đã PASS PostgreSQL rehearsal | DB integration | direct integration suite | PASS | — | P0 |
| CNF-03 | Owner khác | Booking ngoài Facility | Confirm | 403/404, không mutation | Backend integration/authorization tests có | Automated/DB integration | direct tests | PASS | — | P0 |
| CNF-04 | Customer/Admin | Booking Direct | Tìm action owner confirm | Không có quyền xác nhận tiền thay Owner | Route guard mock + Admin UI message | Mock E2E | mock tests 2–3 | PASS | — | P0 |
| CNF-05 | Owner | Booking CANCELLED | Confirm lại | Bị chặn, không chiếm lại slot | Backend state-machine tests | Automated | direct transition tests | PASS | — | P0 |
| CAN-01 | Customer | Direct pending của mình | Nhập lý do, cancel | CANCELLED, exact mutation một lần | UI thật mock; reason và transfer status được assert | Mock E2E | mock test 1 | PASS | — | P0 |
| CAN-02 | Customer | Sau CAN-01 | Quay lại availability | Slot AVAILABLE | Mock state chuyển đúng; chưa phải bằng chứng DB | Mock E2E | mock test 1 | PASS | — | P0 |
| CAN-03 | Owner | Direct pending thuộc mình | Cancel có lý do | CANCELLED, không Refund giả, slot hiển thị AVAILABLE | UI thật mock; strict Direct cancellation response được xác minh | Mock E2E | mock test 3 + `booking-v3-direct-contract.test.js` | PASS | — | P0 |
| CAN-04 | Customer khác/Owner khác | Booking không sở hữu | Cancel | Bị từ chối | Backend ownership tests | Automated | direct transition tests | PASS | — | P0 |
| CAN-05 | Customer/Owner | Booking CONFIRMED | Hủy theo policy/cutoff | Chỉ cho phép theo contract; không suy diễn refund | Unit regression V1/V2/V3 có; chưa manual Direct | Automated | booking/refund tests | PASS | — | P0 |
| NOT-01 | Customer | Owner vừa confirm | Mở Notification Center | Thấy event đúng recipient | UI thật mock | Mock E2E | mock test 2 | PASS | — | P1 |
| NOT-02 | Customer | Notification chưa đọc | Đánh dấu đã đọc | PUT đúng ID, trạng thái read | UI thật mock | Mock E2E | mock test 2 | PASS | — | P1 |
| NOT-03 | User khác | Notification của Customer | Đọc/list | Không lộ chéo tài khoản | Backend notification tests | Automated | `backend/test/notifications.test.js` | PASS | — | P0 |
| ADM-01 | Admin | Có booking Direct | Mở list/detail | Thấy CONFIRMED và audit event | UI thật mock | Mock E2E | mock test 2 | PASS | — | P0 |
| ADM-02 | Admin | Booking Direct | Thử xác nhận cọc | Không có action Owner | UI thật mock | Mock E2E | mock test 2 | PASS | — | P0 |
| ADM-03 | Customer/Owner | Mở route Admin | Route guard từ chối | Điều hướng về trang phù hợp | UI thật mock | Mock E2E | mock test 3 | PASS | — | P0 |
| ADM-04 | Admin | Owner Request/Facility pending | Approve/reject | State machine và metadata đúng | Source/tests có; chưa full browser lifecycle | Automated | admin/owner/facility tests | PASS | — | P0 |
| AUTH-01 | Guest | Không session | Mở protected routes | Chuyển login | Existing component tests; role routes mock | Automated/Mock E2E | auth tests, mock test 3 | PASS | — | P0 |
| AUTH-02 | Customer/Owner/Admin | Credential demo riêng | Login/logout/session expiry | Cookie/session đúng, 401 không treo loading | Source/tests có; full live multi-role chưa chạy trong lượt này | Automated | auth/session tests | PASS | — | P1 |
| UI-01 | Customer/Owner/Admin | Viewport 390×844 | Mở core protected screens | Không horizontal overflow | 3 role pages được đo bằng DOM | Mock E2E | mock test 3 | PASS | — | P1 |
| UI-02 | Guest/Customer | Desktop | Facility/booking pages | CTA không bị che, không undefined/null | Mock suite và component tests | Mock E2E | mock tests 1–2 | PASS | — | P1 |
| UI-03 | Các vai trò | API loading/empty/error | Điều hướng/refresh | State rõ, không unhandled rejection | Component regression; chưa fault-injection xuyên toàn website | Automated | frontend tests | PASS | — | P1 |
| MAN-01 | Customer→Owner→Admin | Local rehearsal cũ, booking #47 | Create→confirm→observe→history | CONFIRMED xuyên ba vai trò | Đã được người dùng xác nhận trước Task 10I-E.12; không chạy lại | Manual browser | Task 10I-E.6C–8A evidence | PASS | — | P0 |
| MAN-02 | Customer/Owner | Demo DB mới `booking_v3_demo` | Customer cancel và Owner cancel | Slot release thật, notification/audit đúng | Chưa có DB demo/phê duyệt mutation | Manual browser | Runbook dưới đây | BLOCKED | — | P0 |
| MAN-03 | Owner/Admin | Demo DB mới | Owner onboarding→Facility ACTIVE→public | Full business lifecycle | Chưa có DB demo/data/phê duyệt | Manual browser | Runbook dưới đây | BLOCKED | — | P0 |

## Phạm vi chưa được tuyên bố PASS

- Full Owner onboarding xuyên Chrome và PostgreSQL trên database `booking_v3_demo`.
- Customer/Owner cancellation xuyên Chrome với slot release thật.
- Toàn bộ auth branches (register, reset/change password, expiry) trong một lượt manual duy nhất.
- 3 Facility, 6–9 Court và ảnh có quyền sử dụng trên database demo riêng.
- CourtBlock, Favorite, Review và dashboard tổng hợp: ngoài phạm vi nếu source/contract hiện hành không triển khai.
