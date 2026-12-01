# Phase 12.4 — Nghiệm thu chức năng

Môi trường Phase 12 local: frontend 5183, API 3300, PostgreSQL loopback 55433, DB `phase12_website_uat`. Trước kiểm thử, xác minh listener, phiên đúng vai trò và danh tính đích. Dùng tài khoản tổng hợp. Giữ nguyên booking đang có. Ca **W** cần phê duyệt riêng và fixture mới, ca **R** chỉ đọc. Với ca từ chối truy cập, dùng ID fixture đã được operator xác nhận. Không ghi mật khẩu, UUID yêu cầu đầy đủ hoặc nội dung phiên vào bằng chứng.

Tham chiếu yêu cầu: [Business Scope V2](../plans/BOOKING_BUSINESS_SCOPE_V2_PLAN.md), [API](../API_SPEC.md), [Database](../DATABASE.md), và [UAT Phase 10](PHASE_10_LIVE_UAT.md). Trong bảng, R/W đồng thời xác định quyền thực thi. Các mã spec trỏ tới tài liệu tương ứng dưới `docs/specs/`. Dấu **—** nghĩa là chưa có kết quả UI/API/DB trong lượt này. Regression và bằng chứng rehearsal ghi riêng, không tính là PASS UAT.

| ID | Vai trò · loại · nghiệp vụ | Yêu cầu | Tiền đề và thao tác | Kỳ vọng | Thực tế · bằng chứng | Trạng thái · lỗi |
|---|---|---|---|---|---|---|
| PUB-01 | Guest · R · tìm sân | PUBLIC_FACILITY | Catalog local; mở trang chủ, tìm tên, khu vực, ngày/giờ, reset | URL và danh sách khớp bộ lọc | — | NOT_RUN |
| PUB-02 | Guest · R · nguồn và phân trang | PUBLIC_FACILITY | Hai cơ sở API và catalog; lọc nguồn, đổi sort, phân trang | Tổng 52, 20/20/12, đúng danh tính, không trùng | Chromium Guest trên UAT thật; xem bằng chứng bên dưới | PASS |
| PUB-03 | Guest · R · chi tiết thật | PUBLIC_FACILITY, AVAILABILITY | Mở cơ sở API; xem ảnh, tiện ích, giá, điều khoản, thử ngày và sân | DTO đúng, slot 30 phút và trạng thái từ máy chủ | — | NOT_RUN |
| PUB-04 | Guest · R · preview | PUBLIC_FACILITY | Mở thẻ mô phỏng và thử vào luồng đặt | Nhãn rõ, không được tạo yêu cầu | Chromium Guest trên UAT thật; xem bằng chứng bên dưới | PASS |
| PUB-05 | Guest · R · lỗi và responsive | PUBLIC_FACILITY | Dùng lọc trống, lỗi mô phỏng offline, kiểm tra 390/768/1024/1440 | Rỗng và lỗi khác nhau, điều khiển không tràn | — | NOT_RUN |
| AUTH-01 | Guest · W · đăng ký | AUTH | Email fixture chưa dùng; nhập sai rồi đúng | Validation, tài khoản CUSTOMER, không auto-login | — | NOT_RUN |
| AUTH-02 | Các vai trò · W · portal và logout | AUTH, PERMISSION | Ba tài khoản riêng; thử portal đúng/sai rồi logout | Phiên đúng vai trò, sai portal bị từ chối, logout thu hồi phiên | — | NOT_RUN |
| AUTH-03 | Guest · W · quên và reset mật khẩu | AUTH | Dịch vụ thử được duyệt; thử email tồn tại/không tồn tại và token hết hạn/dùng lại | Phản hồi trung tính, token một lần | — | NOT_RUN |
| AUTH-04 | Guest · R · route bảo vệ | PERMISSION | Phiên sạch; mở Customer, Owner, Admin và API bảo vệ | Login hoặc lỗi quyền, không lộ dữ liệu | Chromium Guest trên UAT thật; xem bằng chứng bên dưới | PASS |
| CUS-01 | Customer · R · một lần và giá | BOOKING, AVAILABILITY | Có sân bookable; chọn hai slot liền kề, thử slot khóa và khoảng hở | Tổng từ slot API, ngăn chọn sai | — | NOT_RUN |
| CUS-02 | Customer · W · tạo booking | BOOKING | Customer mới, slot rảnh, Terms còn hiệu lực; xác nhận một lần | Pending và khóa nguyên tử, không sinh cọc | — | NOT_RUN |
| CUS-03 | Customer · R · quote định kỳ | RECURRING_BOOKING | Lịch tương lai; chọn 4 buổi và thử vượt giới hạn | Đúng ngày/giá/giới hạn, không giữ slot khi báo giá | — | NOT_RUN |
| CUS-04 | Customer · W · tạo series | RECURRING_BOOKING | Series fixture, đăng ký Terms; gửi một lần | Tạo tất cả buổi hoặc không buổi nào | — | NOT_RUN |
| CUS-05 | Customer · W · Terms stale | BOOKING, RECURRING_BOOKING | Hai phiên fixture; Owner công bố revision mới sau khi chọn | Yêu cầu revision cũ bị từ chối, cần đồng ý lại | — | NOT_RUN |
| CUS-06 | Customer · R · số pending thật | BOOKING, RECURRING_BOOKING | Xác minh Customer, DB và ID trước khi đếm | Đếm mỗi booking lẻ/series pending là một yêu cầu; đếm occurrence riêng | Chưa có phiên truy cập DB an toàn | BLOCKED · UAT-003 |
| CUS-07 | Customer · W · giới hạn pending | BOOKING, RECURRING_BOOKING | Fixture riêng tại 2 yêu cầu hoặc 14 buổi; thử vượt | Từ chối đúng mã, không phát sinh bản ghi/lock | — | NOT_RUN |
| CUS-08 | Customer · R · lịch đặt và chi tiết | BOOKING | Customer bị ảnh hưởng; mở /bookings rồi /bookings/2 | Hiện lịch, TERMS_V2 nullable và hành động đúng quyền | Lỗi cũ do operator báo; bản sửa chờ live | BLOCKED · UAT-001, UAT-002 |
| CUS-09 | Customer · W · hủy pending | BOOKING, RECURRING_CANCELLATION_REFUND | Booking và series fixture riêng; thử lý do rỗng rồi hợp lệ | Hủy đúng scope, giải phóng đúng khóa, không refund TERMS_V2 | — | NOT_RUN |
| CUS-10 | Customer · R · quyền hủy | BOOKING | Chi tiết pending và confirmed của chính mình; quan sát CTA | Pending có hủy; confirmed không có hủy Customer TERMS_V2 | — | NOT_RUN |
| CUS-11 | Customer · W · profile/mật khẩu | AUTH | Tài khoản thử; đổi trường cho phép và mật khẩu | Dữ liệu bền qua tải lại, quyền không đổi | — | NOT_RUN |
| CUS-12 | Customer · R/W · thông báo | API, PERMISSION | Có thông báo; đọc liên kết. Phê duyệt riêng để đánh dấu đọc | Chỉ thấy dữ liệu của mình, trạng thái đọc bền | — | NOT_RUN |
| CUS-13 | Customer · W · idempotency | BOOKING | Fixture UUID được duyệt; gửi lại cùng intent rồi intent khác | Cùng intent chỉ một booking, khác intent bị từ chối | — | NOT_RUN |
| CUS-14 | Customer · R · recovery | BOOKING | UUID fixture đã biết, thuộc và không thuộc actor; gọi GET | Tìm đúng bản ghi hoặc 404, không tự POST | — | NOT_RUN |
| OWN-01 | Owner · R · cơ sở được giao | FACILITY, PERMISSION | Hai Owner, hai Facility; mở list/detail và thử ID chéo | Chỉ cơ sở được giao xuất hiện và truy cập được | — | NOT_RUN |
| OWN-02 | Owner · W · core và liên hệ | FACILITY, BOOKING_CONFIGURATION | Cơ sở draft thử; sửa giờ, phone và Zalo tùy chọn | Validation, lưu đúng, giữ lịch sử snapshot | — | NOT_RUN |
| OWN-03 | Owner · W · ảnh và tiện ích | FACILITY_PRESENTATION | Fixture riêng, provider thử được duyệt cho ảnh | Đúng định dạng/quota/quyền, tiện ích ACTIVE, đọc lại sau tải trang | — | NOT_RUN |
| OWN-04 | Owner · W · sân con | COURT | Cơ sở cho phép sửa; tạo, đổi tên, đổi trạng thái sân | Đúng ownership, status và lịch sử booking | — | NOT_RUN |
| OWN-05 | Owner · W · giá | BOOKING_CONFIGURATION | Cơ sở thử; cập nhật rule, thử giờ trùng | Replace nguyên tử, giá đọc lại đúng | — | NOT_RUN |
| OWN-06 | Owner · W · CourtBlock | COURT, AVAILABILITY | Sân fixture và slot rảnh; tạo và gỡ block | Đúng slot bị khóa rồi khả dụng lại | — | NOT_RUN |
| OWN-07 | Owner · W · công bố Terms | BOOKING, FACILITY | Cơ sở thử; lưu điều khoản và chỉnh sửa | Revision mới và snapshot cũ nguyên vẹn | — | NOT_RUN |
| OWN-08 | Owner · W · gửi duyệt | FACILITY | Cơ sở draft hợp lệ; gửi và thử sửa khi pending | Chuyển pending, chỉnh sửa theo quyền/trạng thái | — | NOT_RUN |
| OWN-09 | Owner · R · đọc booking và series | BOOKING, RECURRING_BOOKING | Có dữ liệu fixture; lọc, mở chi tiết, thử ID chéo | Chỉ booking thuộc cơ sở mình, state nhất quán | — | NOT_RUN |
| OWN-10 | Owner · W · confirm, reject | BOOKING, RECURRING_BOOKING | Mỗi thao tác có fixture riêng; xác nhận/từ chối | Confirm giữ lock, reject lý do và nhả lock | — | NOT_RUN |
| OWN-11 | Owner · W · hủy đã xác nhận | RECURRING_CANCELLATION_REFUND, BOOKING | Booking và series fixture; thử trước/tại giờ bắt đầu; thử hủy một buổi và phần còn lại | Chỉ các buổi hợp lệ đổi trạng thái, không sinh refund | — | NOT_RUN |
| OWN-12 | Owner · R/W · analytics và thông báo | OWNER_ANALYTICS, API | Dữ liệu fixture có oracle; đọc filter, click thông báo | Số liệu đúng kỳ, link đúng quyền; mark-read cần phê duyệt | — | NOT_RUN |
| ADM-01 | Admin · W · tài khoản | AUTH, PERMISSION | Tài khoản tổng hợp mới; tạo Customer, provision Owner, sửa trường được phép | Đúng role, OwnerProfile và provenance, dữ liệu đọc lại đúng | — | NOT_RUN |
| ADM-02 | Admin · W · khóa/mở/xóa có điều kiện | AUTH, PERMISSION | Tài khoản thử trống và tài khoản có phụ thuộc; thao tác riêng | Thu hồi phiên khi khóa, bảo vệ dữ liệu liên quan | — | NOT_RUN |
| ADM-03 | Admin · W · tạo và giao Facility | FACILITY | Hai Owner, cơ sở mới; tạo và gán | Đúng owner, quyền nhìn thấy ngay sau tải lại | — | NOT_RUN |
| ADM-04 | Admin · W · moderation | FACILITY | Cơ sở riêng theo trạng thái; duyệt, từ chối, tạm ngưng | Đúng trạng thái, lý do và thông báo | — | NOT_RUN |
| ADM-05 | Admin · W · tiện ích | FACILITY_PRESENTATION | Tiện ích fixture mới; tạo, sửa, vô hiệu hóa | Owner chỉ chọn ACTIVE; liên kết cũ được bảo toàn | — | NOT_RUN |
| ADM-06 | Admin · R · analytics và biên quyền | OWNER_ANALYTICS, PERMISSION | Dữ liệu fixture có oracle; đọc aggregate, thử chi tiết TERMS_V2 | Đúng aggregate, chặn chi tiết cá nhân | — | NOT_RUN |
| SYS-01 | Customer/Owner · W · kết nối lifecycle | BOOKING | Hai phiên và booking fixture; tạo, Owner xác nhận, Customer tải lại | State và thông báo nhất quán giữa hai vai trò | — | NOT_RUN |
| SYS-02 | Customer/Owner · W · giải phóng slot | BOOKING, DATABASE | Fixture pending với các khóa lân cận; hủy đúng quyền | Chỉ release khóa liên quan, lịch trống đọc lại đúng | — | NOT_RUN |
| SYS-03 | Hai Customer · W · tranh chấp | BOOKING, DATABASE | Hai intent cùng slot, gửi đồng thời theo phê duyệt | Một bên thắng, bên còn lại không có lock thừa | — | NOT_RUN |
| SYS-04 | Owner/Customer · W · CourtBlock race | COURT, DATABASE | Chạy hai thứ tự giữ slot và block cùng interval | Chặn xung đột hai chiều | — | NOT_RUN |
| SYS-05 | Customer · W · series rollback | RECURRING_BOOKING, DATABASE | Một buổi xung đột; gửi series fixture | Không phát sinh series, con hoặc khóa một phần | — | NOT_RUN |
| SYS-06 | Mọi vai trò · R · cách ly | PERMISSION | Hai Customer, hai Owner và Admin; thử route/API chéo | Chặn truy cập chéo, không trả payload | — | NOT_RUN |
| SYS-07 | Customer · R · lịch sử legacy | BOOKING, PAYMENT | Fixture lịch sử đã duyệt | Giá, proof/refund lịch sử vẫn đọc đúng; TERMS_V2 không phát sinh tài chính | — | NOT_RUN |

## Thứ tự thực thi

### Bằng chứng persistent UAT ngày 27/11/2026

Chromium Guest, API thật, chỉ GET. PUB-02 xác minh 52 liên kết chi tiết duy nhất qua ba trang 20/20/12, lọc nguồn lần lượt 2 và 50; chưa xác minh lại sắp xếp trong lượt này. PUB-04 xác minh nút đặt trên chi tiết preview bị khóa. AUTH-04 xác minh các trang /bookings, /owner và /admin chuyển sang login trong phiên Guest. GET bookings, owner/facilities và admin/facilities đều trả 401. PUB-03 có bằng chứng một phần: Terms hiển thị, ngày mai có lịch và chỉ slot AVAILABLE được bật. Chưa hoàn tất bộ tiêu chí ảnh, tiện ích và giá.

Backend health và readiness HTTP 200. PID PostgreSQL và postmaster.pid khớp root persistent. Hash service trong workspace khớp repo. Chưa xác thực SQL hoặc phiên Customer, Owner và Admin. Không có dữ liệu fixture mới từ lượt này. Full frontend 735/735 PASS; backend 723/736 PASS; lint và hai production build PASS.

1. Hoàn thành CUS-08 và CUS-06 bằng phiên Customer thật và bằng chứng DB chỉ đọc. Đối chiếu danh tính trước, xác nhận cả hai trang và CTA hủy mà không bấm xác nhận.
2. Chạy các ca R bằng từng vai trò. Ghi URL, HTTP status, kết quả UI và số lượng tổng hợp từ DB nếu được phép. Ghi mã lỗi cho từng ca FAIL/BLOCKED.
3. Chỉ chạy ca W với phê duyệt rõ cho mỗi nhóm fixture. Ghi baseline của fixture và đối chiếu sau mỗi ca. Giữ booking hiện có và khóa của chúng. Việc dọn fixture do operator phê duyệt, thực hiện qua luồng nghiệp vụ.

## Bằng chứng Phase 12.4.1 — 27/11/2026

- Kiểm tra trực tiếp xác nhận backend PID `15052` và frontend PID `24128` cùng là tiến trình con của launcher PID `11440`. PostgreSQL PID `19980` chỉ lắng nghe loopback `55433`. Đường dẫn từ tiến trình PostgreSQL khớp `postmaster.pid` của phiên `phase12-uat-5e5bc39e-5ad5-4fa8-8cb1-badc3496f2e5`.
- HTTP health, readiness và frontend trả 200. API công khai trả hai cơ sở và công bố Terms của cơ sở được lấy mẫu. Đây là bằng chứng runtime công khai.
- Hash của `service.js` trong workspace vẫn khác hash source sửa lỗi. Khi backend con thoát, launcher kết thúc chờ, dừng frontend và gọi `pg_ctl stop`. Giữ nguyên tiến trình và các file runtime. Không chạy launcher provision lại.
- Công cụ điều khiển Chrome không khởi tạo được. Credential PostgreSQL hiện tại không có trong tiến trình kiểm tra. Không có bằng chứng phiên Customer thật, catalog DB đã xác thực, số pending, ownership #2 hay khóa slot. CUS-06 và CUS-08 còn BLOCKED. Regression 45 backend / 104 frontend và Chrome mô phỏng thuộc bằng chứng Phase 12.4 trước đó.

### Thao tác chỉ đọc trong Chrome của operator

1. Trong tab UAT của Customer đang bị ảnh hưởng, bật DevTools → Network và Preserve log. Tải lại `http://127.0.0.1:5183/bookings`. Ghi HTTP status của GET `/api/v1/bookings` và kết quả render. Chỉ ghi ID, contract và trạng thái. Không lưu hoặc chia sẻ header phiên.
2. Mở `http://127.0.0.1:5183/bookings/2` trong cùng phiên. Ghi HTTP status GET `/api/v1/bookings/2`. Nếu 200, kiểm tra UI hiển thị trạng thái, Terms đã chấp nhận và liên hệ. Nếu đúng trạng thái pending và đủ quyền, đếm CTA hủy, không nhấn. Nếu 404, ghi kết quả và chưa kết luận booking không tồn tại hoặc thuộc Customer.
3. Khi có credential chỉ đọc cho đúng cụm, xác minh host, port, role, tên DB và `data_directory` trước khi truy vấn. Trong một snapshot `REPEATABLE READ READ ONLY`, dùng ID Customer đã xác minh để đếm pending lẻ, series và occurrence V3 Direct, rồi đối chiếu khóa bằng `bookings → booking_slots → court_slot_locks`. Chỉ ghi aggregate và bằng chứng snapshot Terms có mặt, kết thúc bằng `ROLLBACK`.

### Bổ sung kiểm chứng
PUB-02 đã xác minh sắp xếp Z–A trên Chrome với API thật, hoàn tất tiêu chí còn thiếu. PUB-05 đã xác minh tìm kiếm không có kết quả và không tràn ngang ở 390/768/1024/1440 px. Còn kiểm tra trạng thái lỗi. CUS-06/CUS-08 chờ credential từ nguồn local được duyệt. Không tạo fixture hay sửa dữ liệu.
