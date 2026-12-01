# Booking V3 Direct Contact — Full Manual E2E Runbook

Tài liệu này chỉ là kế hoạch chạy. Không được áp dụng lên `sanCauLong` hoặc `booking_v3_rehearsal`.

## 1. Điều kiện bắt buộc trước khi chạy

1. Database riêng tên `booking_v3_demo`, được người dùng phê duyệt ghi.
2. Guard pin host/port/database/user/OID/fingerprint và migration count mong đợi.
3. Backend launcher fail-closed, chỉ nhận biến môi trường demo chuyên dụng, không fallback `.env`, `DATABASE_URL` hay `DIRECT_URL` production.
4. Dữ liệu demo đã validate: 3 Owner, 2 Customer, 1 Admin, 3 Facility, 6–9 Court, PriceRule, CancellationPolicy, phone/Zalo mô phỏng và slot tương lai.
5. Ảnh có quyền sử dụng; mọi địa chỉ/giá chưa xác minh phải gắn nhãn mô phỏng.
6. Mỗi lần chạy có run ID và manifest exact-ID. Không dùng Booking #46/#47.
7. Có kế hoạch inspection và cleanup exact-ID riêng; không truncate/reset/seed đè.

## 2. Thứ tự chạy đề xuất

### A. Owner onboarding và Facility approval

1. Đăng ký User Owner A bằng dữ liệu demo.
   - Kỳ vọng: User ACTIVE, chỉ có CUSTOMER capability.
2. Đăng nhập Owner A, gửi Owner Request.
   - Kỳ vọng: một request PENDING; gửi lặp không tạo request thứ hai.
3. Đăng nhập Admin, mở Owner Requests, approve.
   - Kỳ vọng: Owner A giữ CUSTOMER và có thêm OWNER.
4. Owner A tạo Facility DRAFT; nhập tên, địa chỉ, phone, Zalo, giờ mở cửa.
5. Tạo 2–3 Court, PriceRule phủ slot kiểm thử, cancellation policy, amenity và ảnh hợp lệ.
6. Submit Facility.
   - Kỳ vọng: PENDING; Owner không sửa các trường bị khóa.
7. Admin mở Facility detail và approve/activate theo đúng state machine.
   - Kỳ vọng: lifecycle metadata đầy đủ; Facility ACTIVE.
8. Guest tìm Facility vừa duyệt.
   - Kỳ vọng: xuất hiện public; DRAFT/PENDING khác không xuất hiện.
9. Owner B thử mở/sửa Facility A.
   - Kỳ vọng: bị từ chối, không thay đổi dữ liệu.

### B. Customer search và booking creation

1. Guest mở Home → Search; tìm theo tên và khu vực được API hỗ trợ.
2. Mở Facility ACTIVE; kiểm tra Court, giá, policy, phone/Zalo.
3. Chọn ngày tương lai và hai slot 30 phút liên tiếp.
4. Xác nhận summary: court/time, total do server tính, cọc 30%, còn lại 70%.
5. Nếu chưa login, login Customer A và quay lại confirmation.
6. Nhấn tạo booking đúng một lần.
   - Kỳ vọng: PENDING_CONFIRMATION, có booking code/contact snapshot, không VietQR/PaymentProof/countdown.
7. Mở history/detail và Owner pending list.
   - Kỳ vọng: cùng booking ID và snapshot.
8. Refresh/back/forward và mở history với UTM.
   - Kỳ vọng: không gửi UTM xuống API; không tạo booking thứ hai.

### C. Owner confirmation

1. Owner A mở pending booking của Facility A.
2. Đối chiếu tiền cọc mô phỏng ngoài website; không chuyển tiền thật.
3. Nhấn xác nhận đã nhận cọc một lần.
   - Kỳ vọng: CONFIRMED, lock vẫn giữ, audit + notification được tạo.
4. Customer refresh detail/history.
   - Kỳ vọng: CONFIRMED.
5. Admin mở booking.
   - Kỳ vọng: thấy state/audit; không có action xác nhận thay Owner.
6. Owner B/Customer thử endpoint/action không có quyền.
   - Kỳ vọng: bị từ chối, state không đổi.

### D. Customer pending cancellation

1. Tạo một booking mới trên slot khác bằng Customer A.
2. Customer mở detail, chọn hủy, nhập lý do, xác nhận một lần.
3. Kỳ vọng: CANCELLED; notification/audit đúng; slot trở lại AVAILABLE.
4. Owner thấy CANCELLED; không thể confirm booking này.
5. Customer B đặt lại chính slot đã giải phóng.
   - Kỳ vọng: tạo được nếu vẫn đáp ứng availability/pending limit.

### E. Owner pending cancellation

1. Tạo một pending booking khác.
2. Owner A hủy với lý do bắt buộc.
3. Kỳ vọng: CANCELLED, slot release, Customer nhận notification.
4. Owner B thử hủy booking này.
   - Kỳ vọng: bị từ chối.

### F. Concurrency và pending limit

Các bước này chạy bằng PostgreSQL integration harness được phê duyệt, không bằng click thủ công:

1. Hai Customer đặt cùng Court/time đồng thời → đúng một winner, không orphan lock.
2. Hai request cùng Customer trên Court khác nhau khi gần limit → không vượt giới hạn 2 pending.
3. Owner confirm và Customer cancel đồng thời → một trạng thái cuối hợp lệ, lock đúng.
4. Cùng `create_request_id` cùng payload → idempotent; payload khác → bị từ chối.

### G. Auth, notification và UI

1. Logout từng vai trò; protected route quay về login.
2. Dùng session hết hạn; 401 phải dừng loading và không lộ dữ liệu cũ sai tài khoản.
3. Notification chỉ hiện đúng recipient; mark-read không ảnh hưởng user khác.
4. Kiểm tra 1440×900, 768×1024, 390×844 cho Home, Search, Facility, Booking, Owner/Admin lists.
5. Kiểm tra loading/empty/error, reason dài, refresh, browser back/forward và URL query lạ.

## 3. Bằng chứng cần lưu

- Run ID, database identity không nhạy cảm và exact IDs trong manifest.
- Screenshot trước/sau mỗi transition quan trọng; không chứa token/cookie/password.
- HTTP status và response đã lọc secrets khi có lỗi.
- Booking/slot/audit/notification IDs thuộc run.
- Kết quả pre/post preservation verifier.
- Kết quả cleanup hoặc trạng thái recovery nếu cleanup thất bại.

## 4. Điều kiện dừng

Dừng ngay nếu identity/fingerprint/migration mismatch, backend có khả năng fallback production, response mutation không xác định, manifest không ghi được exact IDs, advisory lock mất, hoặc phát hiện dữ liệu ngoài run có thể bị cleanup tác động.
