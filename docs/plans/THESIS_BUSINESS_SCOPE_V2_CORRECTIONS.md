# Đính chính luận văn Business Scope V2

Nguồn: bao-cao-do-an/Bao_cao_do_an_dat_san_cau_long_Da_Nang.docx.docx. Số đoạn tính từ 1 theo word/document.xml. Các hình dưới đây được xác định theo chú thích và mục liên quan. Nội dung hình nhúng chưa được xác minh trực quan.

| Vị trí | Mô tả cũ | Nội dung thay thế và cập nhật sơ đồ |
|---|---|---|
| 185–186, 208, 268, 332, 450, 464, 481 | Customer được cấp thêm OWNER qua OwnerRequest | Ba vai trò độc quyền. Admin cấp tài khoản Owner. Customer tự đăng ký và dùng Google OAuth. Bỏ chuyển vai trò và OwnerRequest khỏi use case hiện hành. |
| 205, 328, 493–500 | Owner tạo cơ sở nháp, sau đó Admin duyệt | Admin tạo cơ sở nháp và phân công Owner đủ điều kiện. Owner cấu hình cơ sở được giao và gửi duyệt. Admin xét duyệt. Đổi actor Create Facility trong use case, activity, sequence và giữ quan hệ Facility–Owner trong ERD. |
| 310, 459–461 | Cọc 30%, còn lại 70%, lưu và kiểm tra minh chứng | TERMS_V2 hiển thị tổng giá trị đặt sân do máy chủ tính. Customer chấp nhận revision điều khoản hiện hành. Hai bên thỏa thuận cọc, thanh toán và hoàn tiền ngoài website. Owner xác nhận hoặc từ chối thủ công. |
| 313–316, 352–368, Hình 2.8 và 2.10 | Hủy confirmed theo cutoff và phân nhánh Refund | Customer chỉ hủy yêu cầu pending của mình. Owner hủy confirmed đủ điều kiện trước giờ bắt đầu với lý do. Transaction cập nhật trạng thái và giải phóng khóa phù hợp. Không sinh Refund cho Terms. |
| 208, 268, 332, 464, 481 | Admin tra cứu và hỗ trợ từng Booking như chức năng chung | Admin xem thống kê tổng hợp TERMS_V2. Các thao tác hỗ trợ theo booking cá thể thuộc phạm vi LEGACY đã được ủy quyền. |
| 332 và phần thống kê | Doanh thu hoặc thiếu thống kê Admin | Dùng tổng giá trị đặt sân và giá trị đặt sân đã hoàn thành. Nêu giới hạn capacity quá khứ dựa trên cấu hình hiện hành. |
| 372–398 | ERD trình bày chung các thực thể đặt sân, ngân hàng và hoàn tiền | Giữ ERD vật lý và đánh dấu OwnerRequest, BankAccount, PaymentProof và Refund là lịch sử. Bổ sung booking_contract, revision và snapshot Terms cho Booking/BookingSeries. Phân biệt BookingSlot lưu lịch sử với CourtSlotLock giữ quyền sử dụng slot. |

Giữ minh chứng đã có ở đoạn 186, 316, 450, 481 và 493–500 dưới nhãn LEGACY/HISTORICAL. Chỉ bổ sung minh chứng TERMS_V2 khi có nghiệm thu riêng.

## Cập nhật bằng chứng closure

- Source: Admin list/count/detail chỉ hỗ trợ booking LEGACY. Client cũng từ chối payload Terms cá thể trên trang hỗ trợ. Admin analytics vẫn dùng aggregate.
- Source: Owner exclusive và Admin loại cơ sở có marker synthetic/preview khỏi thống kê. Terms config có thể chuẩn bị trước khi mở writer, khi role và schema đã xác minh.
- Offline: kiểm thử Express dùng session và persistence giả, test frontend dùng response mock. Các kết quả này mô tả contract và phân quyền trong fixture.
- Runtime pending: ledger và catalog, PostgreSQL rollback/concurrency, CASE dữ liệu hỗn hợp, khả năng của Prisma Client và UAT thực tế. Hình nhúng chưa được kiểm tra trực quan.
