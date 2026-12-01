# Booking Business Scope V2 implementation plan

> Ngoại lệ trình diễn Singapore: cấu hình backend `GRADUATION_DEMO_ANALYTICS=1` (mặc định tắt) chỉ bổ sung cơ sở ACTIVE, BOOKABLE, SYNTHETIC_GRADUATION_DEMO thuộc dải DEMO-FAC-001–050 vào phạm vi thống kê. PREVIEW_ONLY vẫn bị loại. Giữ quyền sở hữu và công thức hiện có. Báo cáo tài khoản và đăng ký của Admin đếm trực tiếp bảng users, gồm tài khoản mô phỏng kể cả khi cấu hình tắt. Giá trị đặt sân không thể hiện doanh thu đã nhận.

## Hợp đồng hiện hành

- Ba vai trò độc quyền: CUSTOMER đặt sân và đọc tài nguyên của mình, OWNER quản lý cơ sở được giao và booking thuộc cơ sở đó, ADMIN quản trị tài khoản và cơ sở. Admin tạo cơ sở DRAFT, giao Owner đủ điều kiện, rồi xét duyệt sau khi Owner gửi. Hồ sơ Owner cũ tự nó không cấp quyền Owner.
- Guest và CUSTOMER có thể duyệt giao diện danh mục. Phiên OWNER hoặc ADMIN truy cập tuyến Customer được chuyển về workspace tương ứng. Hồ sơ và thông báo dùng chung cho ba vai trò. API công khai vẫn mở cho Guest.
- Booking một lần và định kỳ mới dùng `booking_contract=TERMS_V2`. Khách chấp nhận rõ ràng revision Terms hiện hành của cơ sở. Server tính tổng giá trị và lưu bất biến nội dung, revision và thời điểm chấp nhận theo đồng hồ DB. Revision cũ buộc tải lại và chấp nhận lại. Cơ sở thiếu Terms hợp lệ không nhận booking mới.
- Giao diện hiện tổng giá trị đặt sân, không theo dõi cọc, số tiền còn lại, chứng từ chuyển khoản hoặc hoàn tiền. Các trường tiền lịch sử đã có vẫn giữ nguyên. Analytics Owner/Admin chỉ đọc, dùng giá trị booking và các chỉ số hoạt động phù hợp, không gọi giá trị booking là tiền đã thu. Admin chỉ hỗ trợ booking cá thể thuộc LEGACY.
- Yêu cầu `PENDING_CONFIRMATION` giữ khóa và không tự hết hạn. Customer có thể hủy booking hoặc cả series đang chờ của mình với lý do, không hủy booking đã xác nhận. Owner xác nhận trước giờ bắt đầu (trước buổi đầu đối với series), từ chối yêu cầu đang chờ với lý do, hoặc hủy booking đã xác nhận khi còn ở tương lai theo giờ DB và có lý do. Với series đã xác nhận, Owner có thể hủy một buổi hoặc tất cả các buổi tương lai đủ điều kiện. Giữ nguyên các buổi đã bắt đầu hoặc đã kết thúc vòng đời.
- Tối đa **2 yêu cầu chờ** và **14 buổi chờ** dùng chung giữa booking một lần và series. Một series tính một yêu cầu; mỗi booking con tính một buổi. Replay đúng ý định diễn ra trước kiểm tra ngân sách. Phục hồi kết quả chưa rõ dùng GET với mã yêu cầu gốc; UI không tự gửi lại mutation.
- Booking, slots, `court_slot_locks` và thông báo nghiệp vụ được tạo nguyên tử. Khóa duy nhất `(court_id, start_at)` và `booking_slot_id` chống đặt trùng ở DB. Xác nhận giữ khóa; hủy hoặc từ chối chỉ nhả khóa của booking/buổi thực sự chuyển trạng thái. Giữ checks, FK và thứ tự khóa hiện hành.
- Admin/Owner có thống kê theo quyền, loại dữ liệu synthetic/preview khỏi các chỉ số áp dụng. Đánh giá, yêu thích và Owner tự đăng ký hoặc tự tạo cơ sở không thuộc luồng V2. Mọi dữ liệu mô phỏng giữ công bố nguồn gốc.
- Bản demo đang chạy API-only với 50 cơ sở mô phỏng có thể đặt và 173 sân ACTIVE trên Supabase Singapore. Xem [Phase 17](PHASE_17_SUPABASE_REGION_MIGRATION.md) và [trạng thái kiểm chứng](../FEATURE_STATUS.md). Nghiệm thu demo và phê duyệt public deployment là hai cổng riêng.

## Kế hoạch triển khai ban đầu — lịch sử

1. Record approved D1–D3 in the Recurring spec and verify migration provenance separately. Owner publishes terms, confirmed cancellation uses a strict future-start boundary, and pending limits are 2 requests and 14 occurrences.
2. Implement exclusive role transition and audit guards across auth, Owner onboarding and both clients. Review how existing Owner accounts are represented before any data conversion.
3. Design terms revision storage and immutable acceptance plus discriminator-based compatibility. Validate Migration 9 offline and rehearse separately only with authorization.
4. Implement one-time and recurring writers, recovery and cancellation together with strict DTOs, audit and notifications. Verify single and bulk cancellation preserve terminal children and affect only corresponding locks.
5. Update UI, retain historical read-only representations, and test stale terms, replay, unknown results and unauthorized actions. Run offline checks first. Keep activation gated on isolated PostgreSQL evidence.

## Compliance contract

- Booking writes under TERMS_V2 require verified Terms schema and exclusive roles. Recurring writes additionally require the recurring Direct gate.
- Owner prepares terms on assigned facilities after schema and exclusive-role verification, independently of writer activation. Existing Facility state restrictions apply.
- Admin reads aggregate TERMS_V2 statistics only. Individual Booking support is legacy-only.
- TERMS_V2 creation keeps notification and atomic slot-lock writes. It does not record a financial reconciliation event.
