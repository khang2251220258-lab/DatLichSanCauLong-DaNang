# Danh sách ảnh cần bổ sung

Chưa có ảnh nào được tải, sao chép hoặc upload. Mỗi cơ sở cần tối thiểu hai ảnh do nhóm đồ án tự chụp hoặc được chủ thể quyền cho phép bằng văn bản:

| source_key | Ảnh cần có | Trạng thái |
| --- | --- | --- |
| danang-buu-dien-nguyen-du | Ảnh mặt tiền/biển tên; ảnh toàn cảnh khu vực sân | Chưa có |
| danang-hieu-con-do-quy | Ảnh mặt tiền; ảnh toàn cảnh sân | Chưa có |
| danang-arena-01-hoang-van-thai | Ảnh mặt tiền; ảnh toàn cảnh sân | Chưa có |
| danang-tdtt-dung-si-thanh-khe | Ảnh lối vào/biển tên; ảnh khu vực cầu lông | Chưa có |
| danang-tin-sport-truong-chinh | Ảnh mặt tiền; ảnh toàn cảnh sân | Chưa có |
| danang-275-nguyen-tri-phuong | Ảnh mặt tiền/biển tên; ảnh toàn cảnh sân | Chưa có |

Với mỗi ảnh phải lưu ngoài Git: file gốc, người chụp/tác giả, ngày chụp, license hoặc giấy cho phép, phạm vi cho phép dùng trong đồ án, attribution (nếu cần) và checksum. Không dùng ảnh lấy từ Google Maps, Facebook, trang tổng hợp hoặc kết quả tìm kiếm nếu chưa có quyền tái sử dụng.

Sau khi có quyền, điền `images[]` trong bundle với `local_file`, `license`, `rights_evidence`, `attribution`, chạy validator, rồi mới xin phê duyệt upload. Database chỉ được nhận Cloudinary public ID sau upload thật; local path và URL nguồn không được ghi vào `FacilityImage.image_path`.
