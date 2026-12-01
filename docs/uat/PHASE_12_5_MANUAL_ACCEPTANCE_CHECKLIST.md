# Phase 12.5 — Checklist nghiệm thu thủ công

Dùng [ma trận Phase 12.4](PHASE_12_4_FUNCTIONAL_UAT.md) làm danh mục ca, tiêu chí và nơi ghi bằng chứng. Mở `http://127.0.0.1:5183/`. Với ca ghi dữ liệu, dùng fixture riêng được phê duyệt, ghi ID kết quả và dọn qua UI. Không dùng booking cũ cho ca hủy hoặc xóa. Chỉ đánh dấu sau khi quan sát kết quả thực tế.

| Ca | Tài khoản, điều kiện và thao tác | Kỳ vọng | Kết quả |
|---|---|---|---|
| PUB-01/02 | Guest; mở Tìm sân, nhập “UAT”, chọn một khu vực, bấm Tìm kiếm rồi Xóa bộ lọc; lần lượt bấm Cơ sở API, Catalog mô phỏng, Tất cả, chọn Tên Z–A và trang 2, 3 | 52 ở chế độ không lọc; 20/20/12, không lặp | ☐ PASS ☐ FAIL |
| PUB-03/04/05 | Guest; từ danh sách mở thẻ API, chọn sân và Ngày mai, xem ảnh, bảng giá và điều khoản; mở thẻ Mô phỏng và kiểm tra nút đặt; thử tên không tồn tại và viewport 390 px | API có lịch thật; preview không đặt được; trạng thái rỗng rõ và không tràn | ☐ PASS ☐ FAIL |
| AUTH-01/02/03/04 | Guest và từng vai trò; thử mở /bookings, /owner, /admin; đăng ký bằng email thử riêng, đăng nhập từng portal đúng/sai rồi đăng xuất; chỉ thử “Quên mật khẩu” với provider được duyệt | Route bảo vệ, portal đúng role, phiên thu hồi; token reset dùng một lần | ☐ PASS ☐ FAIL |
| CUS-01/02/05 | Customer có dung lượng; Tìm sân → Chi tiết → Ngày mai → chọn hai slot liền kề → Tiếp tục. Kiểm tra tổng, thử chưa tích điều khoản rồi tích và gửi một lần. Với fixture riêng, Owner đổi điều khoản trước lúc gửi | Khóa gửi trước đồng ý; giá theo slot; revision cũ bị từ chối | ☐ PASS ☐ FAIL |
| CUS-03/04 | Customer; Tìm sân → Đặt lịch cố định → cùng một thứ trong bốn tuần, 18:00–18:30 → chọn sân → Tiếp tục. Thử vượt 14 buổi, 93 ngày và 3 giờ/buổi | Quote đủ ngày và giá; yêu cầu hợp lệ tạo nguyên tử, lỗi giới hạn không tạo | ☐ PASS ☐ FAIL |
| CUS-06/07/08/09/10 | Customer thử riêng có slot trống; tạo hai pending, thử yêu cầu thứ ba. Mở Lịch đặt sân → Xem chi tiết → kiểm tra Terms và liên hệ; chỉ hủy fixture đã duyệt với lý do “Kết thúc UAT”, thử đặt lại sau đó | Từ chối yêu cầu thứ ba; giới hạn 14 occurrence; đúng một CTA hủy cho pending; chỉ khóa liên quan được nhả | ☐ PASS ☐ FAIL |
| CUS-11/12 | Customer; menu tài khoản → Hồ sơ sửa tên fixture, kiểm tra sau F5; mở Thông báo, thử đọc một mục rồi đánh dấu tất cả | Dữ liệu bền, link và số chưa đọc đúng | ☐ PASS ☐ FAIL |
| CUS-13/14 | Customer fixture đã duyệt; dùng ca idempotency/recovery trong ma trận để đối chiếu một request ID và hai intent | Cùng intent trả cùng booking, intent khác bị chặn; recovery GET không tạo thêm | ☐ PASS ☐ FAIL |
| OWN-01–08 | Owner; Cơ sở của tôi → mở cơ sở được giao; thử ID cơ sở Owner khác. Trên cơ sở thử, lần lượt kiểm tra giờ, Điện thoại & Zalo, sân con, Bảng giá, CourtBlock, Điều khoản, Hình ảnh & tiện ích và Gửi duyệt | Đúng ownership, quyền theo trạng thái, config lưu qua F5; ảnh chỉ với provider được duyệt | ☐ PASS ☐ FAIL |
| OWN-09–12 | Owner; mở Đặt sân và Lịch cố định; dùng fixture riêng để xác nhận, từ chối có lý do, hủy một buổi tương lai; mở thống kê và thông báo | Đúng state, scope khóa, tổng giá trị và thông báo | ☐ PASS ☐ FAIL |
| ADM-01–06 | Admin; mở quản lý tài khoản, cơ sở, tiện ích và thống kê. Tạo tài khoản và cơ sở thử riêng; gán Owner, duyệt/từ chối/tạm ngưng, thử khóa/mở khóa và điều kiện xóa; thử mở booking TERMS_V2 cá nhân | Đúng quyền, provenance, thông báo và giới hạn truy cập | ☐ PASS ☐ FAIL |
| SYS-01–07 | Hai Customer, hai Owner và Admin; dùng phiên riêng. Theo ma trận, kiểm tra xuyên vai trò, gửi cùng slot, Booking/CourtBlock, series có một buổi xung đột và truy cập ID chéo | Một bên giữ slot, rollback nguyên tử, snapshot và dữ liệu legacy nguyên vẹn | ☐ PASS ☐ FAIL |

Trước khi bàn giao, đối chiếu trạng thái hai Customer và liệt kê fixture đã tạo, giữ lại ít nhất một Customer có dung lượng pending để thao tác sau này. Lượt tự động 27/11 chưa tạo fixture mới và chưa xác minh dung lượng hai tài khoản thật.

### Tiếp tục với tài khoản thật
Mở một cửa sổ trình duyệt riêng cho mỗi vai trò. Lấy tài khoản từ trình quản lý mật khẩu đã lưu lúc provision; nhập tại portal UAT local. Customer: mở Lịch đặt sân, chọn đúng ID hiện trong danh sách và kiểm tra điều khoản, liên hệ và CTA. Nếu chạy ca giới hạn, dùng booking thử riêng, ghi ID khi tạo thành công và chỉ hủy chính fixture đó qua giao diện. Không mặc định ID 2 tồn tại trong cụm persistent.
