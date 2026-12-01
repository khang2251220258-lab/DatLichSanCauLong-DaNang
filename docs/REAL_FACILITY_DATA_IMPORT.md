# Chuẩn bị dữ liệu cơ sở cầu lông thật

Tài liệu này mô tả pipeline chuẩn bị và dry-run. Hiện chưa có importer ghi database và không có bước upload ảnh tự động.

## Nguyên tắc an toàn

- Không sửa hoặc đổi tên Facility demo đã có Booking. Booking lưu snapshot tên/địa chỉ, nhưng Court, lịch sử Booking, proof, Refund và lock vẫn gắn bằng khóa ngoại.
- Hồ sơ thật được tạo mới sau khi có Owner hiện hữu và bằng chứng ủy quyền; không tạo tài khoản Owner, ngân hàng, giá, lịch trống hoặc ảnh giả.
- `REFERENCE_ONLY` chỉ được giữ trong bộ dữ liệu chuẩn bị. Schema/runtime hiện tại không thể lưu hoặc public một Facility không có Owner đã duyệt mà vẫn bảo đảm không nhận booking.
- CSV dùng để thu thập core fields. JSON là bundle chuẩn cho courts, price rules, ảnh và provenance.

## Contract bundle JSON

Mỗi phần tử có:

- `source_key`: khóa ổn định của hồ sơ nhập, không phải database ID.
- `mode`: `REFERENCE_ONLY`, `OWNER_AUTHORIZED` hoặc `DEMO_CATALOG`. `DEMO_CATALOG` chỉ dành cho trình diễn nội bộ, dùng Demo Owner hiện hữu và bắt buộc nhãn mô phỏng.
- `existing_owner_user_id`: bắt buộc với `OWNER_AUTHORIZED`; phải là Owner đã được hệ thống phê duyệt. Không nhận owner ID từ nguồn công khai.
- `facility`: `name`, `address`, `district`, `latitude`, `longitude`, `phone`, `description`, `opening_time`, `closing_time`.
- `provenance.sources`: tiêu đề nguồn, URL và ngày truy cập; `verified_fields` liệt kê field đã đối chiếu.
- `courts`: chỉ thêm sân có tên/số lượng được xác minh. Không có bằng chứng thì để `[]`.
- `price_rules`: `start_time`, `end_time`, `hourly_rate`; không có nguồn chính thức thì để `[]`.
- `amenity_names`: chỉ dùng tên đã tồn tại trong catalog và đã xác minh; importer tương lai phải resolve theo catalog, không tự tạo Amenity.
- `images`: file cục bộ đã kiểm tra cùng `license`, `rights_evidence`, `attribution`. Đây là metadata chuẩn bị, không phải `FacilityImage.image_path`.
- `simulation`: mọi field vận hành chưa xác minh phải nằm trong `fields` và dùng đúng nhãn `Dữ liệu mô phỏng phục vụ đồ án`.

Core constraints theo source hiện tại: tên 1–200, địa chỉ 1–500, khu vực thuộc registry 94 đơn vị, điện thoại 1–30, mô tả tối đa 2000; giờ ở bước 30 phút và đóng sau mở. Court name tối đa 100. Tối đa 48 price rules, giá nguyên dương, không overlap. Tối đa 10 ảnh.

## Ảnh và quyền sử dụng

1. Chỉ chấp nhận ảnh tự chụp (`OWNED`), có văn bản cho phép (`WRITTEN_PERMISSION`), CC BY, CC BY-SA hoặc public domain.
2. Lưu file nguồn ngoài Git trong thư mục làm việc kiểm soát quyền; lưu kèm URL nguồn, tác giả, license, ngày tải và bản chụp/chứng từ quyền sử dụng.
3. Trước upload phải kiểm tra JPEG/PNG/WebP, tối đa 5 MB, một frame và tối đa 25 triệu pixel theo validator hiện hành.
4. Sau khi được duyệt mới upload qua adapter Facility Presentation. Database chỉ lưu Cloudinary `public_id` trong `image_path`, không lưu local path hoặc URL nguồn.
5. Không hotlink, không tải ảnh Google Maps/Facebook/trang web nếu license/permission không cho phép. Không upload trong dry-run.

## Dry-run

```powershell
cd 'C:\path\to\project\backend'
node scripts/real-facility-import-validator.js --input ..\docs\data-import\real-facilities.template.json
```

Có thể truyền snapshot inventory đã được xuất bằng truy vấn read-only:

```powershell
node scripts/real-facility-import-validator.js --input <bundle.json> --inventory <inventory.json>
```

Output luôn có `mode: DRY_RUN_NO_DATABASE_WRITES`. Kế hoạch chỉ gồm `CREATE_NEW`, `CONFLICT_REVIEW` hoặc `HOLD_REFERENCE_ONLY`; script không import, không kết nối database và không upload.

Importer an toàn mới dùng bundle và planned manifest:

```powershell
cd 'C:\path\to\project\backend'
node scripts/import-real-facilities.js `
  --input ../docs/data-import/real-facilities.danang.demo.json `
  --manifest ../docs/data-import/real-facilities.danang.manifest.json
```

Bản công khai dùng thông tin liên hệ mô phỏng để kiểm thử hợp đồng import. Các trường xác minh trong fixture mô tả đối chiếu với fixture tổng hợp.

Không truyền option vẫn là dry-run offline. Report phải có `mode: DRY_RUN_NO_DATABASE_WRITES`, `status: NOT_APPLIED`, `database_connected: false`, `database_writes: NONE`, SHA-256 bundle và tổng 6/20/8. Khi có `--inventory`, importer đồng thời kiểm tra duplicate và `inventory_count`; không có snapshot thì `inventory_verified: false`, không được hiểu là đã đối chiếu live database.

`--apply` bị khóa nhiều lớp và không được chạy trong phase này. Thiết kế tương lai yêu cầu đồng thời:

- `--apply --confirm APPLY_REAL_FACILITIES` và một đường dẫn `--result-manifest` chưa tồn tại;
- `REAL_FACILITY_IMPORT_ALLOW_APPLY=APPLY_REAL_FACILITIES`;
- connection URL, CA, expected host, project ref, database và Owner ID trong các biến `REAL_FACILITY_IMPORT_*` riêng; không fallback sang `DATABASE_URL`;
- exact host/project/database match, TLS CA + hostname verification;
- live database/schema/migration verification;
- Owner CUSTOMER + ACTIVE + OwnerProfile;
- transaction Serializable, advisory import lock, User row lock và duplicate recheck.

Apply tương lai chỉ tạo Facility DRAFT, Court ACTIVE và PriceRule cấp Facility theo Prisma schema. Nó không update/delete, không tạo BankAccount/ảnh/amenity, không activate Facility. Kết quả chỉ được ghi bằng create-new file (`wx`) sau khi transaction commit; không ghi manifest thành công giả nếu transaction fail.

Duplicate hiện kiểm tra nghiêm theo cặp name + address đã trim/NFC/case-fold. Mọi conflict phải review thủ công; không merge hoặc update tự động.

## Reference-only: quyết định kiến trúc cần duyệt

Không dùng `DRAFT` cho public reference: DRAFT thuộc Owner workflow và public query hiện chỉ lấy Facility ACTIVE + Owner ACTIVE. Không dùng `ACTIVE` vì Availability/Booking xem ACTIVE là điều kiện cần để đặt sân.

Đề xuất nhỏ nhất cho phase sau là một entity/catalog riêng cho địa điểm tham khảo, hoặc một trạng thái/cờ persistence có contract rõ ràng, public DTO gắn nhãn “Thông tin tham khảo — chưa nhận đặt sân”, không có Court availability/PriceRule/BankAccount và không đi vào Booking create. Phương án này cần spec, schema/migration, Admin moderation API và UI badge/detail riêng trước implementation.

## Kế hoạch backup, import, xác minh và rollback

1. Chốt bundle, provenance và quyền ảnh; validator PASS; Owner authorization được kiểm tra ngoài bundle.
2. Xuất backup có timestamp và kiểm tra restore trên target cô lập. Không xem file dump chưa restore-test là backup đủ.
3. Chạy read-only preflight: target identity, migration set, current duplicates, owner capability/status và catalog Amenity.
4. Chạy importer tương lai ở chế độ dry-run, xuất manifest gồm source_key/action/dependency; người dùng duyệt manifest.
5. Import theo transaction nhỏ, chỉ create record mới, idempotency theo source registry được phê duyệt; không update Facility có history.
6. Upload ảnh sau record transaction bằng manifest riêng; nếu upload/commit chưa rõ phải reconcile bằng public_id, không đoán.
7. Xác minh FK, status, public visibility, booking-disabled rules, counts và source evidence. Không bật booking khi thiếu Owner/court/price/bank/policy hợp lệ.
8. Rollback chỉ xóa các record mới không có history theo manifest, theo thứ tự child trước parent; ảnh chỉ delete sau khi chứng minh không còn DB reference. Nếu đã có Booking, rollback chuyển sang quy trình bảo toàn lịch sử, không delete.

Mọi bước từ số 4 trở đi có ghi database hoặc storage phải được phê duyệt riêng.

## Manifest Đà Nẵng đã chuẩn bị

Bundle `docs/data-import/real-facilities.danang.demo.json` chứa sáu hồ sơ. Tên/địa chỉ/điện thoại có provenance; giờ, Court hoặc PriceRule chưa được nguồn xác minh đều gắn nhãn mô phỏng. Description công khai nói rõ đây không phải kênh đặt sân chính thức và không chuyển tiền thật.

Dry-run đối chiếu 18 Facility hiện tại cho kết quả 6 `CREATE_NEW_DRAFT`, không conflict theo name + address. Manifest dự kiến tạo 6 Facility DRAFT, 20 Court, 8 PriceRule, 0 ảnh và 0 BankAccount. Không có bản ghi nào được tạo trong lượt chuẩn bị.

Importer ghi dữ liệu trong phase sau phải:

1. Chỉ nhận bundle đã PASS và manifest được người dùng ký duyệt.
2. Xác minh target development, Demo Owner ID/capability/status và database fingerprint; không fallback staging/production.
3. Khóa Demo Owner rồi kiểm tra duplicate lại ngay trong transaction.
4. Chỉ CREATE Facility mới ở DRAFT; tạo Court/PriceRule con cùng transaction. Không update/delete Facility hiện hữu.
5. Không tạo BankAccount, QR, ảnh, booking hoặc availability. DRAFT không public và không nhận booking.
6. Ghi manifest ID đã tạo để rollback có phạm vi. Rollback chỉ xóa graph vừa tạo khi không có Booking/BookingSeries/Favorite/Notification/history; nếu có history phải fail closed.
7. Admin approval/ACTIVE, cấu hình demo bank và upload ảnh là các approval riêng, không nằm trong import lần đầu.

Giới hạn idempotency: schema chưa có unique/source registry cho `source_key`. Importer ngăn rerun theo exact normalized name+address, khóa các import đồng thời và dùng Serializable, nhưng không thể chứng minh chống trùng tuyệt đối nếu một luồng ngoài importer đổi tên/địa chỉ hoặc tạo dữ liệu cạnh tranh. Không tự thêm migration; trước apply phải backup/restore-test và chạy lại inventory ngay sát mutation.

## Inventory read-only ngày 2026-10-26

- 18 Facility; 15 được nhận diện demo theo prefix/owner demo; 10 Facility có Booking history.
- Có lịch sử: 299 (17), 300 (1), 301 (2), 508 (6), 509 (6), 510 (6), 511 (5), 512 (5), 513 (5), 825 (4).
- Không lịch sử tại thời điểm kiểm kê: 312, 313, 514–517, 566, 826. “Không history” không phải quyền xóa; phải kiểm tra lại ngay trước mutation.
- Facility 299/300/301 và 508–513 tuyệt đối không được tái sử dụng thành hồ sơ sân thật.
- Bản ghi 825/826 có tên fixture-like nhưng không được tự nhận là demo hoặc xóa; cần xác minh nguồn tạo và cleanup ownership.

## Thay đổi cần thiết trước import thật

- Không cần schema change để tạo Facility thật đã được Owner hiện hữu ủy quyền theo workflow hiện tại.
- Cần schema/API/UI mới nếu muốn public `REFERENCE_ONLY` mà không nhận booking.
- Cần persistence/idempotency cho provenance/import registry nếu muốn audit lâu dài; file ngoài DB chỉ phù hợp giai đoạn chuẩn bị.
- Cần Admin preview/approve UI hoặc quy trình vận hành tương đương; Owner vẫn phải là chủ thể có quyền chỉnh sửa.
- Importer ghi dữ liệu, uploader và rollback executor chưa được triển khai trong lượt này.
