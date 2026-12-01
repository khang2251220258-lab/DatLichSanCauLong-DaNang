# Manual UAT Checklist — Website Đặt Sân Cầu Lông

## 1. Phạm vi và baseline

- Release baseline: `c89fb65e4ec2f90181d1ef50bce2a2418b5fe26c`.
- Nguồn kiểm kê: frontend routes/pages/components, backend routes/services/validators và tests hiện hành.
- Luồng booking chính: Booking V3 `DIRECT_OWNER_CONTACT`.
- Không coi automated test là live UAT. Evidence từ test chỉ hỗ trợ chọn phạm vi và expected result.
- Không thay đổi Booking #5. Không sử dụng production `sanCauLong`.
- Mọi ca `MUTATION` phải dùng fixture riêng, Guarded Demo đã xác minh và phê duyệt riêng trước khi chạy.
- Các luồng V1/V2/V3 VietQR, proof và refund được giữ để kiểm tra compatibility lịch sử; không giới thiệu là phương thức booking Direct mới.

### Trạng thái

| Trạng thái | Ý nghĩa |
|---|---|
| `PASS` | Đã chạy trong phiên UAT hiện hành và có evidence. |
| `FAIL` | Đã chạy, kết quả khác expected. |
| `BLOCKED` | Chưa được phép mutation, thiếu fixture/session/cấu hình ngoài hoặc blocker môi trường. |
| `NOT_TESTED` | Có thể kiểm thử nhưng chưa thực hiện. |
| `PASS_FROM_PREVIOUS_EVIDENCE` | Người vận hành đã xác nhận live trước release; không chạy lại nếu source liên quan không đổi. |

Evidence tối thiểu: ảnh có URL/viewport/role/timestamp, HTTP status và method đã redacted, console summary, ID fixture và cleanup result. Không lưu cookie, token, password, auth header, raw HAR hoặc PII.

## 2. Thứ tự thực hiện

1. Safety/system preflight và public read-only.
2. Customer read-only, rồi Customer mutation đã phê duyệt.
3. Owner read-only, rồi Owner mutation trên cùng fixture.
4. Admin read-only, rồi moderation/support mutation đã phê duyệt.
5. Cross-role/security/concurrency.
6. Responsive, keyboard, error/loading/empty states.
7. Reconcile fixture và chứng minh cleanup; không cleanup Booking #5.

## 3. System, runtime và security

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| SYS-01 | READ | Guest | Release/runtime identity | Guarded Demo đang chạy | Đối chiếu HEAD, manifest, listener, heartbeat, DB identity | Đúng release và `booking_v3_demo`; lock/heartbeat hợp lệ | PASS | 2026-11-20: HEAD đúng; PID 35544; manifest `demo_manual_54af…`; preflight/lock RUNNING PASS; heartbeat tiến triển; identity/OID/fingerprint khớp | P0 |
| SYS-02 | READ | Guest | `/api/v1/health` | SYS-01 PASS | GET health | HTTP 200; không lộ DB detail | PASS | 2026-11-20: GET `/api/v1/health` HTTP 200, JSON, 111 ms; body không được lưu | P0 |
| SYS-03 | READ | Guest | `/api/v1/ready` | SYS-01 PASS | GET ready | HTTP 200 khi DB ready; generic 503 khi lỗi | PASS | 2026-11-20: GET `/api/v1/ready` HTTP 200, JSON, 63 ms; body không được lưu | P0 |
| SYS-04 | READ | Guest | `/` và SPA fallback | Frontend listener | Mở home và refresh URL sâu | Render đúng; refresh không 404 hosting | NOT_TESTED | Screenshot + network | P1 |
| SYS-05 | READ | Guest | Unknown route | Frontend listener | Mở route không tồn tại | Not Found; không crash | NOT_TESTED | Screenshot | P2 |
| SYS-06 | READ | Guest | Protected route | Không đăng nhập | Mở `/bookings`, `/owner`, `/admin` | Chuyển login; return path an toàn | NOT_TESTED | PARTIAL 2026-11-20, operator Chrome Incognito: cả ba route chuyển về login, không lộ protected data; return path sau đăng nhập chưa được xác minh | P0 |
| SYS-07 | READ | Customer | Sai quyền Owner/Admin | Customer session | Mở `/owner`, `/admin` | Bị chặn; không lộ protected shell | PASS | 2026-11-20, operator manual Chrome: cả hai route hiển thị "Không có quyền truy cập", không lộ dữ liệu Owner/Admin | P0 |
| SYS-08 | READ | Owner | Sai quyền Admin | Owner session | Mở `/admin` | Bị chặn; Owner vẫn giữ Customer capability | NOT_TESTED | Role/route evidence | P0 |
| SYS-09 | READ | Admin | Capability boundaries | Admin session | Mở Customer/Owner route | Chỉ capability thật được phép | NOT_TESTED | Role/route matrix | P0 |
| SYS-10 | MUTATION | All | CORS/CSRF/cookie | Fixture + approval | Quan sát một mutation được duyệt | Exact Origin; cookie an toàn; CSRF bắt buộc | BLOCKED | Chờ approval | P0 |
| SYS-11 | MUTATION | All | Validation/API errors | Fixture an toàn | Gửi input sai qua UI | 4xx rõ; không stack/secret; không partial write | BLOCKED | Chờ approval | P1 |
| SYS-12 | READ | All | Timeout/5xx recovery | Fault env riêng | Mô phỏng network fail | Không duplicate mutation; read retry rõ | BLOCKED | Cần fault env | P0 |

## 4. Authentication và account

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| AUTH-01 | MUTATION | Guest | Đăng ký `/register` | Email fixture chưa dùng | Nhập hợp lệ, submit một lần | Tạo Customer, không auto-login | PASS_FROM_PREVIOUS_EVIDENCE | User-confirmed live | P0 |
| AUTH-02 | MUTATION | Customer | Đăng nhập `/login` | Tài khoản active | Đăng nhập đúng | Session tạo; về return path/home | PASS_FROM_PREVIOUS_EVIDENCE | User-confirmed live | P0 |
| AUTH-03 | MUTATION | Guest | Đăng ký validation | Fixture riêng | Thiếu/sai email, mật khẩu yếu, confirm lệch | Lỗi đúng field, không tạo user | BLOCKED | Chờ approval | P1 |
| AUTH-04 | MUTATION | Guest | Email trùng | Fixture riêng | Đăng ký email đã tồn tại | Conflict an toàn, không lộ hash | BLOCKED | Chờ approval | P1 |
| AUTH-05 | MUTATION | Guest | Login sai/rate limit | Tài khoản fixture | Nhập sai có kiểm soát | Generic error; rate limit hoạt động | BLOCKED | Chờ approval | P0 |
| AUTH-06 | MUTATION | Customer | Đăng xuất | Customer session | Chọn đăng xuất | Session thu hồi; protected route về login | BLOCKED | Chờ approval | P0 |
| AUTH-07 | MUTATION | Guest | Quên mật khẩu | Resend staging | Gửi một lần | HTTP 202 generic; không lộ email tồn tại | BLOCKED | Email approval | P1 |
| AUTH-08 | MUTATION | Guest | Reset password | Token fixture | Đặt mật khẩu mới | Token một lần; session cũ bị thu hồi | BLOCKED | Token/approval | P0 |
| AUTH-09 | READ | Guest | Reset token invalid | Không mutation | Mở URL thiếu/sai/hết hạn | Báo invalid; không lưu token storage/log | NOT_TESTED | Screenshot/storage | P1 |
| AUTH-10 | MUTATION | Guest | Google Login | OAuth staging đủ bộ | Start/cancel/success | State chống replay; callback/collision đúng | BLOCKED | OAuth chưa cấu hình | P1 |
| AUTH-11 | READ | Authenticated | Session restore | Session hợp lệ | Reload trang | Khôi phục role/capabilities; không flash shell sai | NOT_TESTED | Video/network | P0 |
| AUTH-12 | READ | Authenticated | Guest-only guard | Đã login | Mở login/register | Không hiện form guest sai ngữ cảnh | NOT_TESTED | Screenshot | P2 |
| AUTH-13 | GAP | Customer | Change Password | Backend có endpoint | Kiểm tra UI/routes | Chưa có page/route frontend; không tuyên bố support | BLOCKED | Source gap | P1 |

## 5. Public facility discovery

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| PUB-01 | READ | Guest | Home `/` | Frontend ready | Mở home | Search CTA, disclosure, navigation đúng | NOT_TESTED | Screenshot | P1 |
| PUB-02 | READ | Guest | `/facilities` | Backend ready | Mở trang | API data; loading/error/empty phân biệt | NOT_TESTED | GET API 200, 2 records (ID 1,6); browser loading/error/empty chưa kiểm tra | P0 |
| PUB-03 | READ | Guest | Filter khu vực | Facility data | Chọn khu vực | Query đúng contract; kết quả phù hợp | NOT_TESTED | URL/response | P1 |
| PUB-04 | READ | Customer | Tìm kiếm sân | Customer session | Nhập từ khóa và tìm | Danh sách tải đúng | PASS_FROM_PREVIOUS_EVIDENCE | User-confirmed live | P0 |
| PUB-05 | READ | Guest | Pagination | Có >1 trang | Trước/Sau | Meta đúng; giữ filter | NOT_TESTED | Screenshots | P2 |
| PUB-06 | READ | Customer | `/facilities/6` | Facility #6 tồn tại | Nhấn Xem chi tiết | Detail đúng ID, courts, giá, giờ | PASS_FROM_PREVIOUS_EVIDENCE | User-confirmed live | P0 |
| PUB-07 | READ | Guest | Detail invalid/missing | Backend ready | Mở ID sai/không tồn tại | Validation/404; không crash | NOT_TESTED | HTTP/screenshot | P1 |
| PUB-08 | READ | Guest | Gallery/fallback | Có/thiếu ảnh | Mở gallery | Tỷ lệ/alt/fallback đúng; không giả ảnh thật | NOT_TESTED | Screenshots | P1 |
| PUB-09 | READ | Guest | Demo disclosure | Synthetic Facility | Mở card/detail | Nhãn mô phỏng/ảnh minh họa; không gọi đối tác | NOT_TESTED | Screenshot | P0 |
| PUB-10 | READ | Guest | PREVIEW_ONLY | Preview Facility | Mở detail | Không booking CTA; thông điệp rõ | NOT_TESTED | Screenshot | P0 |
| PUB-11 | READ | Guest | Availability | Bookable Court, ngày tương lai | Chọn court/ngày | Slot 30 phút và states đúng | NOT_TESTED | GET Court #16 ngày 21/11/2026: 200, 32 slot, 30 phút, AVAILABLE; UI chưa kiểm tra | P0 |
| PUB-12 | READ | Guest | Tracking params | URL có `utm_*` | Load search | Không gửi tracking params gây API 422 | NOT_TESTED | Network | P1 |

## 6. Customer single booking — Direct Owner Contact

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| CBK-01 | READ | Customer | Chọn Court/ngày/slot | Bookable fixture | Chọn slot tương lai | Draft đúng facility/court/start/end | NOT_TESTED | Screenshot/state | P0 |
| CBK-02 | READ | Customer | Booking confirm | Draft hợp lệ | Mở confirm | Giá/cọc 30%/còn lại và Direct disclosure đúng | NOT_TESTED | Screenshot | P0 |
| CBK-03 | READ | Customer | Draft invalid/stale | Draft thiếu/slot đổi | Mở confirm | Không submit; hướng dẫn chọn lại | NOT_TESTED | Screenshot | P0 |
| CBK-04 | MUTATION | Customer | Tạo Booking #5 | Guarded Demo | Submit một lần | Direct `PENDING_CONFIRMATION`; slot giữ | PASS_FROM_PREVIOUS_EVIDENCE | Booking #5 live | P0 |
| CBK-05 | MUTATION | Customer | Idempotency | Fixture mới | Retry cùng request ID + intent | Không duplicate; cùng result | BLOCKED | Isolated fixture | P0 |
| CBK-06 | MUTATION | Customer | UNKNOWN_RESULT recovery | Fault env | POST ambiguous, GET recovery | Không resend mù; reconcile outcome | BLOCKED | Fault harness | P0 |
| CBK-07 | MUTATION | Customer | Pending limit 2 | Customer fixture | Tạo booking chờ thứ ba | Bị chặn; hai booking giữ nguyên | BLOCKED | Fixture/approval | P0 |
| CBK-08 | READ | Customer | Booking #5 confirmed | Booking #5 | Mở list/detail | Hiển thị CONFIRMED | PASS_FROM_PREVIOUS_EVIDENCE | User-confirmed live | P0 |
| CBK-09 | READ | Customer | `/bookings` | Customer session | Mở list | Chỉ booking của mình; status/giờ/giá đúng | NOT_TESTED | Screenshot/GET | P0 |
| CBK-10 | READ | Customer | `/bookings/:id` | Booking sở hữu | Mở detail | Snapshot/money/history đúng | NOT_TESTED | Screenshot | P0 |
| CBK-11 | READ | Customer | Ownership isolation | Booking user khác | Mở ID | 404/403; không lộ data | NOT_TESTED | HTTP | P0 |
| CBK-12 | MUTATION | Customer | Chống trùng slot | Hai Customer fixtures | B đặt slot HELD | Bị chặn; một winner | BLOCKED | Concurrency fixture | P0 |
| CBK-13 | READ | Customer | Pending không expire | Direct pending fixture | Quan sát theo thời gian | Vẫn pending/held đến action hợp lệ | BLOCKED | Long-running fixture | P0 |
| CBK-14 | MUTATION | Customer | Hủy hợp lệ | Eligible fixture | Confirm hủy | State/slot/history theo ma trận | BLOCKED | Frontend contract fix + automated regression PASS 2026-11-20; chờ eligible fixture và operator approval cho live mutation | P0 |
| CBK-15 | MUTATION | Customer | Hủy không hợp lệ | Ineligible state | Thử từ UI | CTA ẩn/disabled hoặc 409; không đổi slot | BLOCKED | Fixture | P0 |
| CBK-16 | READ | Customer | Contact Owner | Direct detail | Xem contact | Snapshot đúng; không payment gateway/VietQR riêng | NOT_TESTED | Screenshot | P0 |
| CBK-17 | READ | Customer | Reconciliation history | Có events | Mở detail | Action/actor/status rõ, không lộ nội bộ | NOT_TESTED | Screenshot | P1 |
| CBK-18 | MUTATION | Customer | Slot quá khứ | Draft expired | Submit nếu CTA tồn tại | Chặn rõ; không tự đổi giờ/UUID | BLOCKED | Fixture | P0 |
| CBK-19 | READ | Customer | Malformed response | Mock-only env | Load detail | Fail closed; không render sai | BLOCKED | Mock browser env | P1 |
| CBK-20 | MUTATION | Customer | Double-click guard | Approved fixture | Double-click submit | Một logical request; busy/disabled | BLOCKED | Approval | P0 |

## 7. Recurring booking

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| REC-01 | READ | Customer | Recurring search | Facility/Court | Chọn pattern/ngày | Occurrences/availability đúng | NOT_TESTED | Screenshot/GET | P1 |
| REC-02 | READ | Customer | Recurring confirm | Draft hợp lệ | Mở confirm | Occurrences/quote/conflict rõ | NOT_TESTED | Screenshot | P1 |
| REC-03 | MUTATION | Customer | Tạo series | Fixture riêng | Submit một lần | Series/children/locks nguyên tử | BLOCKED | Approval | P0 |
| REC-04 | MUTATION | Customer | Series conflict | Một slot held | Submit | Không partial create | BLOCKED | Fixture | P0 |
| REC-05 | READ | Customer | `/booking-series` | Có fixture | Mở list | Chỉ series của Customer | NOT_TESTED | Screenshot | P1 |
| REC-06 | READ | Customer | Series detail | Có fixture | Mở detail | Children/status/money đúng | NOT_TESTED | Screenshot | P1 |
| REC-07 | MUTATION | Customer | Hủy occurrence | Eligible fixture | Hủy một occurrence | Chỉ occurrence hợp lệ đổi; lock/refund đúng | BLOCKED | Approval | P0 |
| REC-08 | READ | Owner | Owner series | Owner session | Mở list/detail | Chỉ series thuộc Owner | NOT_TESTED | Screenshots | P1 |
| REC-09 | MUTATION | Owner | Confirm/reject series | Pending series | Action một lần | Atomic transition; reject reason bắt buộc | BLOCKED | Approval | P0 |

## 8. Payment compatibility và refund

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| PAY-01 | READ | Customer | Historical payment page | V1/V2 booking | Mở payment | Bank/QR/countdown đúng; Direct không vào flow | NOT_TESTED | Screenshot | P1 |
| PAY-02 | MUTATION | Customer | Upload proof | Eligible historical booking | Upload valid JPEG/PNG | Private proof; đúng state; no storage ID leak | BLOCKED | Cloudinary approval | P0 |
| PAY-03 | MUTATION | Customer | Proof validation | Fixture | Sai type/size/decode | Chặn; không orphan | BLOCKED | Fixture | P1 |
| PAY-04 | READ | Owner | Review proof | Proof fixture | Mở detail | Signed image tải/refresh an toàn | NOT_TESTED | Redacted screenshot | P1 |
| PAY-05 | MUTATION | Owner | Confirm/reject proof | Proof fixture | Action | State/slot/history đúng | BLOCKED | Approval | P0 |
| PAY-06 | READ | Customer/Owner | Refund detail | Refund fixture | Mở booking | PENDING/PROOF_SUBMITTED/REFUNDED đúng role | NOT_TESTED | Screenshots | P1 |
| PAY-07 | MUTATION | Owner | Upload refund proof | Refund PENDING | Upload | Immutable; PROOF_SUBMITTED | BLOCKED | Cloudinary approval | P0 |
| PAY-08 | MUTATION | Customer | Confirm received | PROOF_SUBMITTED | Confirm modal | REFUNDED; không auto-refund | BLOCKED | Approval | P0 |

## 9. Profile, notification và Owner request

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| ACC-01 | READ | Authenticated | `/profile` | Session | Mở trang | Đúng user; loading/error rõ | NOT_TESTED | Screenshot | P1 |
| ACC-02 | MUTATION | Authenticated | Update profile | Fixture | Sửa name/phone | Whitelist; session UI reconcile | BLOCKED | Approval | P1 |
| ACC-03 | READ | Authenticated | `/notifications` | Có events | Mở list | Pagination/content/deep link đúng | NOT_TESTED | Screenshot | P1 |
| ACC-04 | MUTATION | Authenticated | Mark read | Notification fixture | Click | Chỉ item thuộc user đổi | BLOCKED | Approval | P1 |
| ACC-05 | READ | Authenticated | Notification isolation | ID user khác | Mở deep link khả dụng | Không lộ item khác | NOT_TESTED | HTTP | P0 |
| OREQ-01 | READ | Customer | `/owner-request` | Customer | Mở trang | Current/history đúng; giữ Customer capability | NOT_TESTED | Screenshot | P1 |
| OREQ-02 | MUTATION | Customer | Tạo request | Không PENDING | Submit | PENDING; không auto Owner | BLOCKED | Approval | P0 |
| OREQ-03 | MUTATION | Customer | Duplicate pending | Có PENDING | Submit lại | Bị chặn; không duplicate | BLOCKED | Fixture | P0 |
| OREQ-04 | MUTATION | Customer | Reapply after reject | REJECTED | Gửi mới | Giữ history; request mới PENDING | BLOCKED | Approval | P1 |
| OREQ-05 | MUTATION | Customer | Approved capability refresh | APPROVED | Login lại | Thêm OWNER, giữ CUSTOMER | BLOCKED | Admin approval dependency | P0 |

## 10. Owner facility, courts và configuration

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| OFAC-01 | READ | Owner | `/owner` | Owner | Mở dashboard | Nav đúng; không KPI giả | NOT_TESTED | Screenshot | P1 |
| OFAC-02 | READ | Owner | Facility list | Owner | Mở list | Chỉ Facility sở hữu | NOT_TESTED | Screenshot | P0 |
| OFAC-03 | READ | Owner | Facility detail | Own Facility | Mở detail | Status/fields/nav đúng | NOT_TESTED | Screenshot | P0 |
| OFAC-04 | MUTATION | Owner | Tạo Facility | Fixture owner | Submit valid | DRAFT; không auto ACTIVE/BOOKABLE | BLOCKED | Approval | P0 |
| OFAC-05 | MUTATION | Owner | Sửa Facility | DRAFT/REJECTED | Patch | Whitelist/registry; giữ review metadata | BLOCKED | Approval | P0 |
| OFAC-06 | MUTATION | Owner | Submit Facility | Checklist core | Submit | PENDING; form read-only | BLOCKED | Approval | P0 |
| OFAC-07 | READ | Owner | Ownership isolation | Facility khác Owner | Mở/edit | 404/403; no leak | NOT_TESTED | HTTP | P0 |
| OFAC-08 | READ | Owner | Court list | Own Facility | Mở | Courts/status đúng | NOT_TESTED | Screenshot | P1 |
| OFAC-09 | MUTATION | Owner | Tạo Court | Facility not PENDING | Tạo | Đúng parent; validation đúng | BLOCKED | Approval | P0 |
| OFAC-10 | MUTATION | Owner | Sửa Court | Own Court | Edit | Không đổi snapshot; PENDING blocked | BLOCKED | Approval | P0 |
| OFAC-11 | READ | Owner | Pricing | Own Facility | Mở | Rules/empty/loading đúng | NOT_TESTED | Screenshot | P0 |
| OFAC-12 | MUTATION | Owner | Replace pricing | Editable | Lưu 0..48 rules | Atomic; overlap/range validation | BLOCKED | Approval | P0 |
| OFAC-13 | READ | Owner | Cancellation policy | Own Facility | Mở | `null` = chưa thiết lập; `0` khác null | NOT_TESTED | Screenshot | P0 |
| OFAC-14 | MUTATION | Owner | Save policy | Editable | Lưu 0/168 | Chính xác; PENDING readonly; 409 refetch | BLOCKED | Approval | P0 |
| OFAC-15 | READ | Owner | Contact | Own Facility | Mở | Phone/Zalo fields và help text đúng | NOT_TESTED | Screenshot | P1 |
| OFAC-16 | MUTATION | Owner | Save contact | Editable | Lưu valid/invalid | Validation đúng; chỉ contact fixture | BLOCKED | Approval | P1 |
| OFAC-17 | READ | Owner | Images/amenities | Own Facility | Mở | Gallery/order/catalog đúng | NOT_TESTED | Screenshot | P1 |
| OFAC-18 | MUTATION | Owner | Image upload/order/delete | Cloudinary staging | Thực hiện từng action | Limits/order/cleanup; không orphan | BLOCKED | Cloudinary approval | P0 |
| OFAC-19 | MUTATION | Owner | Replace amenities | Editable | Chọn/lưu | Atomic ACTIVE IDs | BLOCKED | Approval | P1 |
| OFAC-20 | READ | Owner | Opening hours | Facility form | Xem/edit affordance | Field core đúng; không module giờ riêng | NOT_TESTED | Screenshot | P1 |

## 11. Owner booking và analytics

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| OBK-01 | READ | Owner | `/owner/bookings` | Owner | Mở/filter/page | Chỉ owned bookings; action không cắt | NOT_TESTED | Screenshot | P0 |
| OBK-02 | READ | Owner | Booking #5 | Owner | Mở list/detail | Đúng Customer/slot/money | PASS_FROM_PREVIOUS_EVIDENCE | User-confirmed live | P0 |
| OBK-03 | READ | Owner | Ownership isolation | Other Owner booking | Mở ID | 404/403; no PII leak | NOT_TESTED | HTTP | P0 |
| OBK-04 | READ | Owner | Direct detail | Pending fixture | Mở | Contact/deposit/status/history; no VietQR CTA | NOT_TESTED | Screenshot | P0 |
| OBK-05 | MUTATION | Owner | Reject/cancel Direct | Fixture | Confirm with reason/deposit state | CANCELLED; release slot; history/notification | BLOCKED | Approval | P0 |
| OBK-06 | MUTATION | Owner | Confirm Booking #5 | Prior live state | Manual confirm | CONFIRMED | PASS_FROM_PREVIOUS_EVIDENCE | User-confirmed live | P0 |
| OBK-07 | MUTATION | Owner | Confirm time boundary | Pending fixture | Confirm before/after start | DB-time rule; past blocked | BLOCKED | Time fixture | P0 |
| OBK-08 | MUTATION | Owner | Complete | Confirmed ended | Complete | COMPLETED only when eligible | BLOCKED | Approval | P0 |
| OBK-09 | MUTATION | Owner | Cancel confirmed | Eligible/ineligible fixtures | Cancel | Cutoff/refund/slot per matrix | BLOCKED | Approval | P0 |
| OBK-10 | READ | Owner | Reconciliation history | Events | Mở detail | Timeline/actor/reason đúng | NOT_TESTED | Screenshot | P1 |
| OBK-11 | READ | Owner | UNKNOWN_RESULT | Fault env | Ambiguous mutation | Refetch; no blind resend | BLOCKED | Fault harness | P0 |
| OBK-12 | READ | Owner | `/owner/analytics` | Data | Mở overview | KPI API-only; không gọi value là received revenue | NOT_TESTED | Screenshot/GET | P1 |
| OBK-13 | READ | Owner | Analytics filters | Date range | Đổi filter | Query/chart/meta đúng | NOT_TESTED | Screenshots | P1 |
| OBK-14 | READ | Owner | Heatmap/weekday | Analytics | 3 viewports | Labels/%/slots/legend rõ; controlled scroll | NOT_TESTED | Screenshots | P1 |

## 12. Admin

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| ADM-01 | READ | Admin | `/admin` | Admin | Mở | Nav/quick links; không KPI giả | NOT_TESTED | Screenshot | P1 |
| ADM-02 | READ | Admin | `/admin/users` | Admin | Search/filter/page | Customer/Owner đúng; Admin excluded | NOT_TESTED | Screenshot | P0 |
| ADM-03 | READ | Admin | User detail | User fixture | Mở | Profile/capabilities/status readonly đúng | NOT_TESTED | Screenshot | P0 |
| ADM-04 | GAP | Admin | Lock/unlock/role edit | Admin | Inspect UI/API | Chưa có mutation; không tuyên bố support | BLOCKED | Source gap | P1 |
| ADM-05 | READ | Admin | Owner request list | Admin | Filter/page | Status/meta đúng | NOT_TESTED | Screenshot | P0 |
| ADM-06 | READ | Admin | Owner request detail | Fixture | Mở | Snapshot/history/status đúng | NOT_TESTED | Screenshot | P0 |
| ADM-07 | MUTATION | Admin | Approve Owner request | PENDING fixture | Confirm | APPROVED; add OWNER, retain CUSTOMER | BLOCKED | Approval | P0 |
| ADM-08 | MUTATION | Admin | Reject Owner request | PENDING fixture | Reason 1..500 | REJECTED + reason; reapply allowed | BLOCKED | Approval | P0 |
| ADM-09 | READ | Admin | Facility list/detail | Admin | Mở | Status/owner/checklist đúng | NOT_TESTED | Screenshots | P0 |
| ADM-10 | MUTATION | Admin | Approve/reject Facility | PENDING fixture | Action | Transition; reject reason | BLOCKED | Approval | P0 |
| ADM-11 | MUTATION | Admin | Suspend/activate | Approved fixture | Action | State đúng; ACTIVE không auto bookable | BLOCKED | Approval | P0 |
| ADM-12 | READ | Admin | Booking list | Admin | Filter/page | Status/variant/overdue/meta đúng | NOT_TESTED | Screenshot | P0 |
| ADM-13 | READ | Admin | Booking detail/history | Fixture | Mở | Snapshot/reconciliation đầy đủ | NOT_TESTED | Screenshot | P0 |
| ADM-14 | MUTATION | Admin | Record Direct resolution | Direct fixture | Outcome + reason | Chỉ reconciliation; không confirm tiền | BLOCKED | Approval | P0 |
| ADM-15 | MUTATION | Admin | Cancel pending Direct | Pending fixture | Cancel + reason | State/slot/history nhất quán | BLOCKED | Approval | P0 |
| ADM-16 | READ | Admin | Amenity catalog | Admin | Mở list | Active/inactive/pagination/empty đúng | NOT_TESTED | Screenshot | P1 |
| ADM-17 | MUTATION | Admin | Create/edit/deactivate Amenity | Fixture | Action | Existing assignment giữ; Owner sees ACTIVE only | BLOCKED | Approval | P1 |
| ADM-18 | READ | Admin | Mutation UNKNOWN_RESULT | Fault env | Ambiguous action | Refetch/no auto retry/warning | BLOCKED | Fault harness | P0 |

## 13. Responsive, accessibility và reliability

| ID | Loại | Vai trò | Chức năng / URL | Tiền đề | Bước thao tác | Kết quả mong đợi | Trạng thái | Bằng chứng | Ưu tiên |
|---|---|---|---|---|---|---|---|---|---|
| UX-01 | READ | Guest | Public 375/768/1280 | Public routes | Home/list/detail | No document overflow; CTA visible | NOT_TESTED | 9 screenshots | P1 |
| UX-02 | READ | Customer | Booking 375/768/1280 | Customer | List/detail/confirm | Cards/tables/CTA usable | NOT_TESTED | Screenshots | P0 |
| UX-03 | READ | Owner | Owner 375/768/1280 | Owner | Booking/facility/analytics | Actions visible; controlled scroll | NOT_TESTED | Screenshots | P0 |
| UX-04 | READ | Admin | Admin 375/768/1280 | Admin | Booking/users/facility/request | No clipped last column/actions | NOT_TESTED | Screenshots | P0 |
| UX-05 | READ | All | Keyboard/focus | Any page | Tab sequence | Logical order; visible focus; no trap | NOT_TESTED | Video/notes | P1 |
| UX-06 | READ | All | Modal accessibility | Safe modal | Open, Tab, Escape | Focus trap/return; Escape closes | NOT_TESTED | Video | P1 |
| UX-07 | READ | All | Labels/semantics | Forms | Inspect keyboard/screen semantics | Labelled inputs; busy/error/status announced | NOT_TESTED | Notes | P1 |
| UX-08 | READ | All | Contrast/zoom | Representative pages | 200% zoom + inspect | Readable; controls retained | NOT_TESTED | Screenshots/report | P2 |
| UX-09 | READ | All | Loading/empty/error | Controlled env | Trigger states | No blank/crash; retry clear; no stale cross-query | BLOCKED | Fault/mock env | P1 |
| UX-10 | READ | All | Console/network | Walkthrough | Observe | No uncaught/500/unexpected 401/403/422 | NOT_TESTED | Redacted summary | P0 |
| UX-11 | READ | All | Long Vietnamese content | Valid long fixture | View tables/cards | No broken layout/action overflow | NOT_TESTED | Screenshots | P2 |
| UX-12 | READ | All | Image fail/URL expiry | Asset fixture | Block/expire image | Fallback/retry; no identifier leak | BLOCKED | Asset fixture | P1 |

## 14. Evidence cũ được giữ

| Test ID | Evidence người vận hành xác nhận | Chỉ tái kiểm thử khi |
|---|---|---|
| AUTH-01 | Customer đăng ký thành công | Register/validation thay đổi |
| AUTH-02 | Customer đăng nhập thành công | Auth/session/cookie thay đổi |
| PUB-04 | Customer tìm sân thành công | Search/API contract thay đổi |
| PUB-06 | Facility #6 detail mở thành công | Detail/router/DTO thay đổi |
| CBK-04 | Booking #5 được tạo bằng Direct flow | Create/idempotency/eligibility thay đổi |
| OBK-02 | Owner nhìn thấy Booking #5 | Owner list/detail/ownership thay đổi |
| OBK-06 | Owner xác nhận Booking #5 | Direct state transition thay đổi |
| CBK-08 | Customer thấy Booking #5 CONFIRMED | Customer detail/status/history thay đổi |

## 15. Gap không được tuyên bố PASS

- Change Password có backend endpoint nhưng chưa có frontend route/page độc lập.
- Admin User read-only; không có API/UI lock, unlock hoặc sửa capability tùy ý.
- Opening hours là Facility core field, không có module lịch vận hành riêng.
- Không có email/SMS notification nghiệp vụ; notification trong app có thật.
- Direct Owner Contact không có payment gateway, VietQR option riêng hoặc automatic refund.
- Không có Court delete hoặc Facility delete route hiện hành.
- Synthetic/PREVIEW_ONLY Facility không phải đối tác thật và không booking-ready.

## 16. Quy trình mutation UAT được phê duyệt

1. Ghi exact Test ID, actor, fixture IDs, expected writes và cleanup plan.
2. Xác minh Guarded Demo identity/heartbeat/lock; không dùng Booking #5.
3. Chụp read-only baseline.
4. Operator phê duyệt đúng mutation test.
5. Thao tác một lần qua UI; không retry nếu result unknown.
6. Reconcile bằng GET/UI; DB read-only chỉ khi được duyệt riêng.
7. Lưu evidence redacted.
8. Cleanup đúng fixture và chứng minh cleanup; nếu commit outcome chưa rõ, dừng.

## 17. Kết quả ban đầu

- Đây là kế hoạch UAT, chưa phải execution report.
- Tám test trong mục 14 là `PASS_FROM_PREVIOUS_EVIDENCE`; SYS-01 đã được kiểm tra hiện hành và là `PASS`.
- `BLOCKED` không được chạy trước approval/prerequisite.
- Khi thực hiện, cập nhật cột Trạng thái/Bằng chứng; không sửa expected result để hợp thức hóa lỗi.
