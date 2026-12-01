# Báo cáo kiểm thử E2E an toàn

Ngày kiểm thử: 2026-10-25
Môi trường: Frontend `http://localhost:5173`, Backend `http://localhost:3000`
Phạm vi: public/guest, validation phía client, authorization fail-closed và API chỉ đọc.

## Kết quả tổng hợp

| Nhóm | PASS | FAIL | SKIP |
| --- | ---: | ---: | ---: |
| Playwright E2E mới (desktop + mobile) | 2 | 0 | 0 |
| Playwright public smoke hiện có | 1 | 0 | 0 |
| API runtime probes | 9 | 0 | 0 |
| Frontend unit/component regression | 418 | 0 | 0 |
| Luồng có mutation | 0 | 0 | 7 |
| **Tổng** | **430** | **0** | **7** |

Các quality gate bổ sung: frontend lint PASS; production build PASS; `git diff --check` PASS tại thời điểm validation.

## Chức năng đã kiểm thử thực tế

- Backend `/health` và `/ready`: HTTP 200.
- Public Facility list: trả dữ liệu thật; trang đầu có Facility.
- Public Facility detail: mở được từ danh sách; Facility đại diện có Court và bảng giá.
- Availability: GET thành công, có slot; tìm được slot `AVAILABLE` có giá cho ngày tương lai.
- Validation API: pagination và availability input sai trả HTTP 422.
- Authorization API: guest gọi `/bookings` trả HTTP 401 `SESSION_EXPIRED`.
- Home tải thành công, không có JavaScript exception hoặc failed request nghiêm trọng.
- Điều hướng Home → Facility List → Facility Detail.
- Login và Register render đúng; login rỗng bị client validation và không gửi login mutation.
- Protected `/bookings` đưa guest về Login.
- Facility Detail hiển thị date control, availability grid, bảng giá và CTA.
- Chọn một slot `AVAILABLE` chỉ trên UI làm CTA khả dụng; không nhấn CTA và không tạo booking.
- Desktop và viewport mobile 390×844 không có horizontal overflow trên Home, Login, Register, Facility List và Facility Detail.
- Booking runtime development hiện dùng V1 mặc định vì `BOOKING_FLOW_VERSION` không cấu hình; test không thay đổi giá trị này.

## Chức năng chưa kiểm thử

Các mục sau được SKIP vì cần đăng nhập hoặc mutation persistent data và chưa có phê duyệt riêng:

1. Đăng ký tài khoản thật.
2. Đăng nhập bằng credential demo và tạo application session mới.
3. Tạo Booking và kiểm tra snapshot tổng tiền/cọc/còn lại ở Booking Confirm.
4. Upload PaymentProof hoặc gọi Cloudinary.
5. Owner confirm/reject/complete/cancel Booking.
6. Refund upload/confirm.
7. Owner Request, Admin mutation hoặc thay đổi Facility/configuration.

Do không tạo Booking, báo cáo này **không tuyên bố luồng đặt sân end-to-end đã PASS**. UI price của slot và enablement của CTA đã được kiểm tra; snapshot tổng tiền/cọc/còn lại sau submit chưa được kiểm tra runtime.

## Lỗi phát hiện

### Low — Public Playwright smoke dùng copy Home cũ

- Phân loại: test automation drift, không phải lỗi ứng dụng.
- Tái hiện trước sửa: chạy `npx playwright test e2e/public-smoke.spec.js --project=chromium`; assertion chờ `Đặt sân cầu lông` trong khi Search-first Home hiện hành dùng `Tìm sân cầu lông tại Đà Nẵng`.
- Xử lý: cập nhật hai assertion sang copy hiện hành; rerun 1/1 PASS.

### Environment — filesystem EPERM khi test runner ghi artifacts trong sandbox

- Lần chạy đầu không thể tạo/xóa `test-results` và generated district file.
- Chạy lại cùng command với quyền ghi workspace được phê duyệt: PASS.
- Không phải lỗi frontend/backend.

## Files tạo/chỉnh sửa

- `frontend/e2e/graduation-public-smoke.spec.js`: suite E2E public/read-only cho desktop/mobile.
- `frontend/e2e/public-smoke.spec.js`: sửa expectation copy Home đã lỗi thời.
- `docs/E2E_TEST_REPORT.md`: báo cáo này.

Các thay đổi backend/staging tooling đã tồn tại trong working tree trước đợt E2E này và không thuộc phạm vi báo cáo.

## An toàn dữ liệu

- Database được backend đọc qua các public/session GET hiện hành: **YES**.
- Database mutation do đợt kiểm thử này: **NO**.
- Migration/db push/reset/seed/truncate: **NONE**.
- Booking/PaymentProof/Refund/Owner/Admin mutation: **NONE**.
- Staging integration test: **NOT RUN**.
- External Cloudinary/Resend mutation: **NONE**.

## Evidence commands

```powershell
# Playwright E2E read-only mới
npx.cmd playwright test e2e/graduation-public-smoke.spec.js --project=chromium

# Existing public smoke
npx.cmd playwright test e2e/public-smoke.spec.js --project=chromium

# Frontend regression/quality gates
npm.cmd test
npm.cmd run lint
npm.cmd run build
```

## Bước tiếp theo để sẵn sàng demo

1. Duyệt một môi trường/fixture cô lập và credential CUSTOMER/OWNER/ADMIN dành riêng cho E2E mutation.
2. Chạy lifecycle tối thiểu: Customer login → create Booking → proof → Owner confirm → Owner complete, có cleanup được xác minh.
3. Chạy role-based read-only E2E trên demo accounts nếu việc tạo session được cho phép.
4. Giữ `sanCauLong` ngoài mọi integration suite có fixture nếu chưa có phê duyệt rõ ràng.
