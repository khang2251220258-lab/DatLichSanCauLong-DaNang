# Booking V3 isolated demo environment

Target duy nhất của tooling này:

- host `127.0.0.1`, port `5432`;
- database `booking_v3_demo`;
- role `booking_v3_demo_runner`;
- OID và fingerprint được pin sau một inspection read-only độc lập;
- manifest cục bộ nằm trong `.booking-v3-demo/`;
- advisory lock key khác hoàn toàn rehearsal.

Tooling không đọc `backend/.env`, `DATABASE_URL`, `DIRECT_URL`, không dùng
`booking_v3_rehearsal` và không hỗ trợ Supabase.

## Facility lifecycle E2E (chỉ chạy sau phê duyệt riêng)

Runner `frontend/scripts/run-live-facility-demo.js` tiếp nối bằng chứng Owner #3 đã
được duyệt. Runner tạo đúng một bộ dữ liệu mô phỏng qua UI chính thức theo thứ tự:

1. Facility `DRAFT`;
2. một Court `ACTIVE`;
3. điện thoại/Zalo Direct Contact, một PriceRule phủ toàn bộ giờ mở cửa và chính
   sách hủy;
4. xác minh Facility chưa công khai rồi gửi duyệt;
5. Admin #1 duyệt đúng exact ID một lần;
6. xác minh public list/detail chứa đúng Facility, Court và bảng giá.

Runner ghi intent trước từng mutation vào checkpoint. Nếu mutation có kết quả chưa
xác định, trạng thái được ghi `RESULT_UNKNOWN` và runner dừng; không tự retry. Marker
Facility tồn tại từ trước cũng làm preflight fail-closed để tránh bản ghi trùng.
Không có nhánh tạo User, Owner Request, Booking, SQL trực tiếp hoặc cleanup.

Lệnh dự kiến sau khi có phê duyệt live riêng (chạy trong PowerShell frontend, khi
safe demo launcher đang `RUNNING` và heartbeat mới):

```powershell
Set-Location 'C:\path\to\project\frontend'
$env:FACILITY_DEMO_WRITE_CONFIRMATION = 'CREATE_ONE_DEMO_FACILITY_VIA_UI'
try {
  npm.cmd run test:e2e:facility-demo
} finally {
  Remove-Item Env:FACILITY_DEMO_WRITE_CONFIRMATION -ErrorAction SilentlyContinue
}
```

Mật khẩu Owner/Admin chỉ được nhập trực tiếp trong Chromium. Không đặt password,
cookie hoặc token trong biến môi trường, command line, checkpoint hay screenshot.

## 1. Tạo target sau khi được phê duyệt riêng

Mở `psql` bằng tài khoản PostgreSQL local có quyền tạo role/database:

```powershell
psql.exe -h 127.0.0.1 -p 5432 -U postgres -d postgres
```

Trong `psql`:

```sql
CREATE ROLE booking_v3_demo_runner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password booking_v3_demo_runner
CREATE DATABASE booking_v3_demo OWNER booking_v3_demo_runner;
\q
```

Không dùng lại password/role của production hoặc rehearsal.

## 2. Cấu hình process PowerShell và pin identity

```powershell
Set-Location 'C:\path\to\project\backend'
$env:NODE_ENV = 'development'
$demoSecure = Read-Host 'booking_v3_demo_runner password' -AsSecureString
$demoPlain = [System.Net.NetworkCredential]::new('', $demoSecure).Password
$demoEncoded = [Uri]::EscapeDataString($demoPlain)
$env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:$demoEncoded@127.0.0.1:5432/booking_v3_demo"
$demoPlain = $null
$demoEncoded = $null
npm.cmd run inspect:booking-v3:demo-target
```

Chỉ sau khi đối chiếu output với target vừa tạo, pin hai giá trị quan sát được
trong cùng process. Không gửi chúng cùng credential vào chat:

```powershell
$env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '<OID_FROM_INSPECTION>'
$env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '<FINGERPRINT_FROM_INSPECTION>'
npm.cmd run check:booking-v3:demo
```

Preflight trước migration phải báo `SCHEMA STATE: EMPTY`.

## 3. Migration — cần phê duyệt ghi riêng

```powershell
$env:BOOKING_V3_DEMO_CONFIRM = 'I_APPROVE_BOOKING_V3_DEMO_WRITES'
$env:BOOKING_V3_DEMO_MIGRATION_CONFIRM = 'I_APPROVE_BOOKING_V3_DEMO_MIGRATION'
npm.cmd run migrate:booking-v3:demo
Remove-Item Env:BOOKING_V3_DEMO_MIGRATION_CONFIRM -ErrorAction SilentlyContinue
npm.cmd run check:booking-v3:demo
```

Post-check bắt buộc: `V3_DIRECT_READY`, migrations `7/7`. Migration coordinator
giữ demo advisory lock, chỉ chấp nhận schema rỗng, dùng Prisma config tạm không
chứa URL, và không kế thừa production database variables.

## 4. Bootstrap đúng một Admin demo

Customer/Owner phải đăng ký qua UI. Chỉ Admin ban đầu được bootstrap có kiểm
soát để duyệt Owner Request và Facility:

```powershell
$adminSecure = Read-Host 'Demo Admin password' -AsSecureString
$env:BOOKING_V3_DEMO_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $adminSecure).Password
$env:BOOKING_V3_DEMO_ADMIN_CONFIRM = 'I_APPROVE_BOOKING_V3_DEMO_ADMIN_SETUP'
npm.cmd run setup:booking-v3:demo-admin
Remove-Item Env:BOOKING_V3_DEMO_ADMIN_PASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_DEMO_ADMIN_CONFIRM -ErrorAction SilentlyContinue
$adminSecure = $null
```

Login identifier không nhạy cảm: `booking-v3-demo-admin@example.invalid`.
Manifest exact-ID được ghi trong `.booking-v3-demo/`.

## 5. Dry-run dữ liệu Facility candidate

Dry-run hiện hữu hoàn toàn offline:

```powershell
node.exe scripts/import-real-facilities.js --input ../docs/data-import/real-facilities.danang.demo.json --manifest ../docs/data-import/real-facilities.danang.manifest.json
```

Không dùng `--apply`: apply guard hiện dành cho staging cũ, không phải demo.
Ít nhất một Facility phải được tạo/cấu hình/submit/approve qua UI; import không
được thay thế bằng chứng onboarding. Dữ liệu chưa xác minh tiếp tục mang nhãn
`Dữ liệu mô phỏng phục vụ đồ án`.

## 6. Khởi động backend demo có guard

```powershell
$env:BOOKING_V3_DEMO_CONFIRM = 'I_APPROVE_BOOKING_V3_DEMO_WRITES'
$env:BOOKING_V3_DEMO_MANUAL_CONFIRM = 'I_APPROVE_BOOKING_V3_DEMO_MANUAL_SESSION'
npm.cmd run run:booking-v3:demo
```

Launcher recheck identity/OID/fingerprint/migrations, giữ advisory lock trong
suốt phiên, bind `127.0.0.1:3000`, bật Direct Contact chỉ cho child process,
không load `.env`, và ghi baseline/exact IDs mới vào session manifest. Mất lock
làm backend dừng fail-closed. Không tự cleanup.

Frontend chạy ở terminal khác:

```powershell
Set-Location 'C:\path\to\project\frontend'
$env:VITE_API_BASE_URL = 'http://localhost:3000/api/v1'
$env:VITE_BOOKING_V3_FLOW_VARIANT = 'DIRECT_OWNER_CONTACT'
npm.cmd run dev -- --host localhost --port 5173 --strictPort
```

Giữ cùng hostname `localhost` cho frontend và browser API URL. Cookie phiên dùng
`SameSite=Lax`; trộn `localhost:5173` với `127.0.0.1:3000` làm login tạo session
nhưng trình duyệt không gửi cookie ở bước xác minh `/auth/session`. Backend vẫn
bind loopback `127.0.0.1`; thay đổi hostname phía browser không nới phạm vi mạng.

## 7. Live E2E sequence (chưa chạy)

Mỗi flow dùng run ID của launcher và lưu screenshot/HTTP evidence không chứa
cookie, token hoặc password. Không dùng Booking #46/#47.

### Flow 1 — Registration → Owner approval

- Preconditions: schema 7/7, Admin demo VERIFIED, launcher lock còn giữ.
- Accounts: đăng ký mới `Customer A`, `Customer B`, `Owner A` qua UI; Admin dùng identifier đã bootstrap.
- Mutation scope: `users`, `auth_sessions`, một `owner_requests`, một `owner_profiles`, notifications liên quan.
- UI: register Owner A → gửi Owner Request → Admin mở request → approve.
- API expected: register/login thành công; Owner Request `PENDING → APPROVED`; User vẫn CUSTOMER và có OWNER capability.
- DB invariant: tối đa một request PENDING/user; OwnerProfile trỏ đúng User/Admin reviewer.
- Evidence: `flow-01-*.png`, session manifest exact IDs, sanitized status codes.
- Stop: duplicate User/request, capability sai, manifest không ghi ID hoặc response mutation không xác định.
- Cleanup: không tự động; giữ toàn bộ graph đến hết demo, sau đó lập exact-ID cleanup riêng.

### Flow 2 — Facility lifecycle → public visibility

- Preconditions: Flow 1 PASS; Owner A có capability; có district hợp lệ.
- Accounts: Owner A và Admin.
- Mutation scope: một Facility UI-created, 2–3 Court, PriceRule, CancellationPolicy, contact phone/Zalo, optional amenity/image hợp lệ.
- UI: Owner tạo DRAFT → cấu hình con/contact/policy → submit → Admin approve → Guest search/detail.
- API expected: `DRAFT → PENDING → ACTIVE`; PENDING không editable; public API chỉ trả ACTIVE của Owner ACTIVE.
- DB invariant: lifecycle timestamps/reviewer đầy đủ; relations thuộc đúng Facility; không BankAccount bắt buộc cho Direct.
- Evidence: `flow-02-*.png`, Facility/Court/config IDs trong manifest, public response đã lọc secrets.
- Stop: lifecycle metadata null, ownership mismatch, Facility chưa ACTIVE nhưng public, hoặc upload cần dịch vụ chưa được phê duyệt.
- Cleanup: không xóa Facility có booking; exact dependency order chỉ được chuẩn bị sau toàn bộ flows.

### Flow 3 — Booking pending → Owner confirm

- Preconditions: Flow 2 PASS; Customer A; slot tương lai AVAILABLE.
- Accounts: Customer A, Owner A, Admin.
- Mutation scope: một Booking Direct, BookingSlots, CourtSlotLocks, reconciliation events, notifications, auth sessions.
- UI: search → select contiguous slots → confirm create → Owner detail/confirm → Customer refresh → Admin inspect.
- API expected: create `PENDING_CONFIRMATION`, no expiry/VietQR/proof; Owner confirm `CONFIRMED` exactly once.
- DB invariant: total server-computed, deposit 30%, one physical lock/slot, locks remain after confirmation, contact snapshot immutable.
- Evidence: `flow-03-*.png`, booking ID and dependent exact IDs, status/audit screenshots.
- Stop: unknown create result until recovery lookup resolves; duplicate booking/lock; Admin/Customer confirm action appears.
- Cleanup: keep through demo; confirmed cancellation/refund is a separate approved scenario, not cleanup.

### Flow 4 — Customer cancel → released slot → Customer B rebooks

- Preconditions: separate AVAILABLE slot; Customer A below pending limit.
- Accounts: Customer A and Customer B.
- Mutation scope: Booking A + dependencies, cancellation event/notification, then Booking B + new locks.
- UI: Customer A creates pending → cancels with reason and `NOT_TRANSFERRED` → availability refresh → Customer B books exact interval.
- API expected: A `CANCELLED`; B `PENDING_CONFIRMATION`; no Refund for A.
- DB invariant: A locks deleted exactly; B owns new locks; A cannot be confirmed; no orphan lock.
- Evidence: `flow-04-*.png`, both booking IDs, before/after read-only lock inspection.
- Stop: lock remains after A cancel, B conflicts after verified release, or any existing booking is changed.
- Cleanup: no automatic action; both IDs remain in manifest for later exact recovery plan.

### Flow 5 — Owner cancels unpaid pending

- Preconditions: separate pending Booking C, `deposit_received=false`.
- Accounts: Customer A and Owner A.
- Mutation scope: C status/locks, one audit event and Customer notification; no Refund.
- UI: Owner opens C → enters reason → confirms cancel → Customer refreshes notification/detail → availability refresh.
- API expected: strict response `{booking: CANCELLED, refund: null}`; no automatic retry.
- DB invariant: exact C locks released, reason/actor recorded, no Refund/PaymentProof created.
- Evidence: `flow-05-*.png`, C ID, notification/event IDs and lock inspection.
- Stop: frontend reports unknown after valid response, Refund appears, lock remains, or confirm action remains.
- Cleanup: later exact-ID recovery only.

### Flow 6 — Authorization boundaries

- Preconditions: flows above leave known exact resources.
- Accounts: Customer A/B, Owner A plus một Owner B được duyệt nếu test ownership chéo, Admin.
- Mutation scope: none expected for rejected requests.
- UI/API: Customer B reads/cancels A booking; Owner B reads/confirms/cancels Facility A booking; Customer/Owner opens Admin routes; Admin attempts Owner-only deposit confirm.
- API expected: 401/403/404 anti-enumerating as contract; no state changes.
- DB invariant: hashes/counts/status of target rows unchanged.
- Evidence: `flow-06-*.png`, sanitized status/error codes, before/after read-only snapshot.
- Stop: any unauthorized mutation succeeds or sensitive DTO field leaks.
- Cleanup: none for rejected calls.

### Flow 7 — Session and responsive smoke

- Preconditions: launcher healthy; no mutation in flight.
- Accounts: all three roles.
- Mutation scope: login/logout AuthSessions and notification mark-read only.
- UI: logout, protected redirect, session expiry handling; desktop 1440×900 and mobile 390×844 for core pages.
- API expected: expired session 401 clears authenticated UI; no infinite loading or automatic mutation retry.
- DB invariant: only exact session IDs/notification read timestamp change.
- Evidence: `flow-07-*.png`, viewport list and session IDs in manifest.
- Stop: stale role data remains visible, horizontal overflow blocks action, or manifest heartbeat stops.
- Cleanup: session cleanup requires separate exact-ID approval.

Global stop: identity/migration/lock mismatch, response mutation không xác định,
manifest không cập nhật, xuất hiện ID ngoài scope, hoặc backend child thoát bất
thường. Không tự cleanup. Inspection/recovery exact-ID cần task và phê duyệt
riêng; không truncate/drop/reset database hiện hữu.

## 8. Xóa credential khỏi process sau phiên

```powershell
Remove-Item Env:BOOKING_V3_DEMO_DATABASE_URL -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_DEMO_TARGET_FINGERPRINT -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_DEMO_CONFIRM -ErrorAction SilentlyContinue
Remove-Item Env:BOOKING_V3_DEMO_MANUAL_CONFIRM -ErrorAction SilentlyContinue
$demoSecure = $null
```
