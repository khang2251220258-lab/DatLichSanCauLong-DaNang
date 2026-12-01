# Production Deployment Runbook

> **Runtime hiện hành:** Demo HTTPS tại `https://localhost:5183` dùng proxy tới Express loopback và PostgreSQL Singapore `wpmwlmmyllivahwuhpmv`. Dùng wrapper Singapore và CA dự án theo [Phase 17](plans/PHASE_17_SUPABASE_REGION_MIGRATION.md). [Thiết kế Phase 5B](DEPLOYMENT_TOPOLOGY.md) lưu cấu hình hạ tầng công khai đề xuất trước cutover; nghiệm thu demo chưa xác nhận cấu hình public, DNS hoặc OAuth public.

## Triển khai Render và Vercel vào Singapore

Phần này áp dụng cho bản phát hành dùng kho GitHub private, một Render Web Service chạy Docker tại Singapore và một frontend Vercel. Các mục Sydney, staging và migration cũ bên dưới là hồ sơ lịch sử khi áp dụng quy trình này. Render chạy đúng `CMD` của Dockerfile. Build chỉ sinh Prisma Client. Không đặt pre-deploy command, migration hoặc seed trên Render hay Vercel.

Giữ một instance Render vì bộ giới hạn xác thực lưu bộ đếm trong tiến trình. Chỉ bật `GRADUATION_DEMO_ANALYTICS=1` nếu bản triển khai được duyệt để trình diễn số liệu mô phỏng. Dữ liệu và khai báo nguồn gốc mô phỏng vẫn được giữ trong cả hai chế độ.

### Checklist thực hiện thủ công

1. Chuẩn bị commit riêng từ tập tệp phát hành đã rà soát, cộng cấu hình triển khai. Rà soát quyền chia sẻ, lịch sử Git, thông tin liên hệ và bằng chứng UAT trước khi cấp quyền truy cập cho nhà cung cấp. Loại credential, khóa riêng, DPAPI, dump, log nhạy cảm và build local. Phê duyệt lưu trữ ZIP nội bộ không phải phê duyệt tải ZIP hoặc lịch sử Git lên nhà cung cấp.
2. Chọn một origin Vercel HTTPS ổn định. Trên Render, tạo đúng một Web Service từ repo private đã duyệt, dùng nhánh phát hành, `render.yaml` ở root, Dockerfile và build context tại root. Chọn gói được duyệt trên Dashboard và để auto-deploy ở trạng thái off. Giữ cổng `PORT` do Render cấp, bind `0.0.0.0`, health check `/api/v1/ready`.
3. Cấp `FRONTEND_URL` bằng origin Vercel chính xác, không dấu slash cuối. Cấp `DATABASE_URL` của role `booking_runtime` hiện có cho database `postgres` thuộc project Singapore `wpmwlmmyllivahwuhpmv`. Dùng direct endpoint nếu đã xác minh IPv4 từ Render. Nếu endpoint direct chỉ có IPv6, lấy chính xác hostname Session Pooler từ Supabase Connect, dùng cổng 5432 và tên đăng nhập pooler `booking_runtime.wpmwlmmyllivahwuhpmv`. Xác minh từ Render rằng hostname/CA và quyền runtime đều hợp lệ trước khi nhận lưu lượng. Giữ `DATABASE_CA_PATH=certs/supabase-singapore-ca.crt`. Không mang credential migration, `DIRECT_URL` hoặc tệp DPAPI lên hosting.
4. Cấp `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` chỉ trong Render. Nếu bật đăng nhập Google, đặt cả `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `GOOGLE_OAUTH_STATE_SECRET`. Redirect URI phải là origin Vercel cộng `/api/v1/auth/google/callback` và khớp chính xác URI đăng ký. Có thể để cả nhóm OAuth trống khi chưa cấu hình. Đặt lại mật khẩu qua email hiện không khả dụng. Chỉ xác nhận chức năng này sau khi có `RESEND_API_KEY` có quyền gửi, `EMAIL_FROM` thuộc miền đã xác minh, và một ca giao nhận đã được phê duyệt.
5. Thay `https://render-backend.invalid` trong `vercel.json` bằng đúng HTTPS origin cố định của Render, giữ nguyên phần `/api/v1/:path*`. Import repo private vào Vercel với Root Directory là root của repo, Node 24.x và build/output theo `vercel.json`. Đặt Production env `VITE_API_BASE_URL=/api/v1`, `VITE_PUBLIC_CATALOG_ONLY=0`, `VITE_PUBLIC_CATALOG_MODE=api-only`, `VITE_BOOKING_V3_FLOW_VARIANT=DIRECT_OWNER_CONTACT`, `VITE_EXCLUSIVE_ROLES=1`. Giữ bước sinh catalog/khu vực của `npm run build`, vốn đọc dữ liệu trong repo và không seed PostgreSQL. Chỉ nối môi trường Production đã duyệt với API này, không dùng preview origin cho đăng nhập vào runtime Singapore.
6. Sau khi được phép triển khai, xác minh Render trả 200 trên `/api/v1/health` và `/api/v1/ready`. Qua origin Vercel, kiểm tra lại hai endpoint, danh mục, ảnh Cloudinary, tải trực tiếp tuyến SPA và một URL API không tồn tại để xác nhận nó không trả HTML SPA. Kiểm tra header `Origin`, cookie host-only `Secure`/`HttpOnly`/`SameSite=Lax`, gửi cookie khi bootstrap phiên, CSRF, `Cache-Control: no-store` trên phản hồi xác thực, logout, cách ly vai trò và callback Google nếu bật. Giữ nguyên khai báo nguồn gốc mô phỏng. Giữ `trust proxy` và rate limiter hiện hành. Kiểm tra chuỗi chuyển tiếp và chất lượng giới hạn theo IP trước khi mở quyền truy cập rộng hơn. Repo GitHub private không tự giới hạn quyền truy cập website hoặc origin Render.
7. Nếu kiểm tra không đạt, dừng chuyển lưu lượng và khôi phục bản ứng dụng trước đã xác minh tương thích schema. Giữ backend Singapore hiện tại và xác minh lại health/readiness. Khôi phục cơ sở dữ liệu cần phê duyệt riêng.

### Lịch sử schema và phục hồi

Triển khai này dùng schema Singapore đã áp dụng đủ 14 migration. ZIP nội bộ hiện có 8 tệp migration ở đường dẫn Prisma chuẩn. Byte khớp ledger đã được xác minh cho 13/14 mục từ các nguồn được duyệt. Giữ ngoại lệ M2: ledger `0974f5b169a465c8aaeff71eaade9aa196feb2079fbb834265333bddb21e0425`, tệp phát hành `e6bcd2b52e4fc65968df28d3370d4707665e03e052ec538cba61e051a42c9016`. Chưa tìm lại byte gốc M2; không sửa checksum hay chạy lại M2.

Bản backup Singapore đã phục hồi kiểm chứng vào PostgreSQL cô lập. Đối chiếu đạt ledger, DDL schema `public` và khả năng đọc của Prisma. Lần phục hồi local bỏ metadata cột `pg_attver` không được phiên bản PostgreSQL local hỗ trợ, giữ nguyên archive và bỏ qua owner/ACL hosted. Phép thử này xác nhận phục hồi snapshot ứng dụng; dựng từ database trống bằng chuỗi migration và phục hồi cấu hình Supabase-managed vẫn chưa được xác minh.

## Release assumptions

The production topology for this MVP is one React/Vite static deployment, one Node/Express backend instance, and Supabase PostgreSQL. The selected provider/domain design is in [DEPLOYMENT_TOPOLOGY.md](DEPLOYMENT_TOPOLOGY.md). Do not set Express `trust proxy` until staging observes the exact proxy hop topology and a narrow rule is tested.

Booking mới một lần và định kỳ dùng `DIRECT_OWNER_CONTACT` với `booking_contract=TERMS_V2`. Các hợp đồng LEGACY giữ hành vi lịch sử. 50 cơ sở mô phỏng đã duyệt phục vụ demo, giữ công bố nguồn gốc. Chốt yêu cầu dữ liệu và hạ tầng riêng trước khi mở công khai.

Phối hợp runtime `EXCLUSIVE_ROLES_SCHEMA_VERIFIED`, `BOOKING_TERMS_V2_SCHEMA_VERIFIED`, `BOOKING_TERMS_V2_ENABLED` và `RECURRING_V3_DIRECT_ENABLED` với frontend `VITE_EXCLUSIVE_ROLES=1`, `VITE_PUBLIC_CATALOG_ONLY=0` và `VITE_PUBLIC_CATALOG_MODE=api-only` cho website đầy đủ. Dùng role `booking_runtime` qua TLS xác minh và giữ thông tin kết nối, Google OAuth, Cloudinary và Resend ở backend. Dùng đúng HTTPS origin, callback OAuth đã đăng ký, SPA fallback và proxy hoặc tên miền app/API cùng site đã kiểm chứng.

## Environment contract

Never commit real values. Store backend variables in the server platform and `VITE_API_BASE_URL` in the frontend build environment.

### Backend required in production

| Variable | Contract |
| --- | --- |
| `NODE_ENV` | Must be `production`. |
| `FRONTEND_URL` | Exact HTTPS frontend origin, without a trailing slash. Used by CORS and Origin checks. |
| `PUBLIC_CATALOG_ONLY` | Must be explicitly `1` for the read-only catalog release or `0` for a separately approved full runtime. Missing/blank/invalid values fail production startup. |
| `PUBLIC_VERIFIED_FACILITY_IDS` | Required trust boundary when `PUBLIC_CATALOG_ONLY=1`. Empty publishes zero Facilities; otherwise use unique canonical positive IDs only. |
| `BOOKING_FLOW_VERSION` | Must be explicitly set to `3`. Missing or invalid values fail startup. |
| `BOOKING_V3_FLOW_VARIANT` | Must be `DIRECT_OWNER_CONTACT`. Production rejects any other value. |
| `BOOKING_DIRECT_PENDING_LIMIT` | Must remain the approved bounded value `2` unless a separate business-contract change is approved. |
| `DATABASE_URL` | PostgreSQL runtime connection, server-side only. |
| `DATABASE_CA_PATH` | Path to the trusted PostgreSQL CA. Defaults to `certs/supabase-ca.crt`; the file must exist in the runtime image. TLS verification remains enabled. |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary account identifier for public Facility images and authenticated private assets. |
| `CLOUDINARY_API_KEY` | Cloudinary credential, server-side only. |
| `CLOUDINARY_API_SECRET` | Cloudinary credential, server-side only. |
| `RESEND_API_KEY` | Required when Forgot Password email is enabled. |
| `EMAIL_FROM` | Verified production sender address. `resend.dev` is rejected in production. |
| `GOOGLE_OAUTH_CLIENT_ID` | Google web OAuth client ID; server-side configuration. |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Google web OAuth client secret; server-side only. |
| `GOOGLE_OAUTH_REDIRECT_URI` | Exact registered HTTPS backend callback URL. |
| `GOOGLE_OAUTH_STATE_SECRET` | Server-only random secret, at least 32 characters, used to sign short-lived OAuth state. |

For local development, register `http://localhost:3000/api/v1/auth/google/callback` as the exact Google redirect URI. Production requires the exact HTTPS backend callback URI; the browser uses the backend authorization-code flow and does not need a frontend Google SDK secret.

`PORT` is optional and defaults to `3000`; use the port supplied by the hosting platform. `DIRECT_URL` is optional and is used only by Prisma CLI when the runtime URL is unsuitable for migration commands.

The application stores hashes of random opaque session tokens. Cookie settings are code-managed: HttpOnly, SameSite=Lax, Path=/, and Secure in production. The frontend sends `credentials: include`. The Vercel rewrite keeps browser-facing API requests on the same HTTPS origin as the frontend. The historical alternative using separate HTTPS origins requires a verified same-site domain setup.

### Frontend build requirement

| Variable | Contract |
| --- | --- |
| `VITE_API_BASE_URL` | Use `/api/v1` for the same-origin Vercel rewrite. A separately verified same-site deployment may use an absolute HTTPS API base ending in `/api/v1`. |
| `VITE_PUBLIC_CATALOG_ONLY` | Must be explicitly `1` for the read-only catalog build or `0` for a separately approved full build. Missing/blank/invalid values fail the production build. |
| `VITE_BOOKING_V3_FLOW_VARIANT` | Must be `DIRECT_OWNER_CONTACT`, matching the backend. |
| `VITE_PUBLIC_CATALOG_MODE` | Must be `api-only` in production. `hybrid-demo` is explicit local/thesis-demo behavior only. |
| `VITE_EXCLUSIVE_ROLES` | Set to `1` alongside the verified exclusive-role backend schema. |

### Development/demo only

`DEMO_SEED_CONFIRM`, `DEMO_SEED_TARGET_FINGERPRINT`, `DEMO_OWNER_PASSWORD`, `DEMO_CUSTOMER_PASSWORD`, and `DEMO_ADMIN_PASSWORD` must not be present in production.

The local 43-Facility import, Owner #3, selective cutover, and Booking #1/#2/#3 are synthetic thesis evidence. They must never be copied to production or described as real partner data.

## Historical guarded production read-only audit

Before any production migration or deployment, an operator must run `scripts/run-production-database-readonly-audit.ps1` with a separately provisioned read-only Supabase role. The wrapper requires an explicit project reference, direct host-derived identity, database, role, pre-approved credential-free target fingerprint, and CA path. It never infers the target from the display name `sanCauLong` and has no local/staging fallback.

The audit verifies TLS hostname/certificate, exact identity, UTC, `REPEATABLE READ READ ONLY`, all 26 application tables, all seven committed migrations including checksums, critical Auth/Booking/slot-lock indexes, and non-PII row counts. The role must have SELECT on all application tables and no table-write or public-schema CREATE privilege. The transaction always ends with explicit `ROLLBACK`; any rollback failure blocks the audit.

Operator invocation (values come from an independently reviewed production identity record, not from local `.env`):

```powershell
Set-Location 'C:\path\to\project\backend'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\run-production-database-readonly-audit.ps1' `
  -ProjectRef '<20-char-supabase-project-ref>' `
  -DatabaseName '<verified-database-name>' `
  -DatabaseUser '<verified-read-only-role>' `
  -ExpectedFingerprint '<approved-64-char-identity-fingerprint>' `
  -CaPath '<verified-supabase-ca-file>'
```

The password is entered through `Read-Host -AsSecureString`; the wrapper clears the process-scoped URL and identity variables, zeroes the BSTR, and disposes the SecureString in `finally`.

Audit PASS is not migration approval. Backup, staging rehearsal, reviewed release commit, and a separate production migration approval remain mandatory. Runtime and migration roles must remain separate.

### Dedicated production audit role provisioning

The audit role is fixed as `production_auditor`. Creating it is a separate production mutation and requires the exact one-shot approval `CREATE_EXACT_PRODUCTION_READ_ONLY_AUDITOR`; read-only audit approval does not authorize role provisioning. The guarded provisioning wrapper is `scripts/run-production-audit-role-provisioning.ps1` and the implementation is `scripts/provision-production-audit-role.js`.

The provisioning connection is pinned to the direct Supabase host, port 5432, database, `postgres` administrator, independently approved identity fingerprint, and verified CA. It uses a SERIALIZABLE transaction and transaction-scoped advisory lock. It blocks if the role already exists and never alters an existing role or password. A lost/ambiguous COMMIT returns `PRODUCTION_ROLE_COMMIT_UNKNOWN` and must not be retried; inspect the role independently first.

The role is created as `LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, with no memberships. It receives only direct `CONNECT` on the target database, `USAGE` on `public`, and `SELECT` on the expected application relations that actually exist. Missing expected relations are reported rather than created. The transaction verifies effective table-write, schema-CREATE, membership, administrative and sensitive-schema privileges before COMMIT.

PostgreSQL `PUBLIC` privileges remain effective even for a `NOINHERIT` role. The provisioning tool does not globally revoke `PUBLIC`, modify Supabase system roles, or grant access to `auth`, `storage`, `realtime`, or `vault`. Supabase commonly retains database `TEMPORARY`, public-schema `USAGE`, and some function execution through `PUBLIC`; these must be recorded as platform-wide residual privileges rather than “fixed” by global revocation.

After separately approving provisioning, calculate the administrator target fingerprint from `projectRef|directHost|5432|database|postgres`, then run:

```powershell
Set-Location 'C:\path\to\project\backend'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\run-production-audit-role-provisioning.ps1' `
  -ProjectRef '<verified-20-char-project-ref>' `
  -DatabaseName '<verified-database-name>' `
  -ExpectedAdminFingerprint '<approved-64-char-admin-target-fingerprint>' `
  -CaPath '<verified-production-ca-file>' `
  -Approval 'CREATE_EXACT_PRODUCTION_READ_ONLY_AUDITOR'
```

The wrapper separately prompts for the administrator password, the new role password and confirmation via `SecureString`, then clears all process-scoped credentials in `finally`. A successful provisioning output is still not proof the full application schema is ready. Independently calculate the audit-role target fingerprint and run the guarded read-only production audit; only that audit may establish schema/migration/index readiness.

### Test/E2E only

`E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`, `E2E_CUSTOMER_EMAIL`, `E2E_CUSTOMER_PASSWORD`, `E2E_OWNER_EMAIL`, and `E2E_OWNER_PASSWORD` belong only in ignored local or CI secret storage. Do not commit Playwright auth state.

## Build and start

Use the Node/npm versions selected for the release image and perform clean installs from lockfiles.

```text
cd backend
npm ci
npx prisma generate
npm start
```

```text
cd frontend
npm ci
npm run build
```

Serve `frontend/dist` as a static SPA with fallback to `index.html`. Do not use `vite preview` as the production server.

## Continuous integration

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`, using Node `24.14.1`, `npm ci`, and least-privilege read-only repository permissions. It has three zero-secret jobs: repository safety checks reject tracked runtime environment files, private keys, dumps, pgpass files, and Playwright auth state; backend validation runs production audit, Prisma validate/generate, and non-database unit tests; frontend validation runs full and production dependency audits, lint, tests, and build.

The workflow deliberately has no PostgreSQL service, no migration, no seed, no Supabase URL, and no deployment step. Prisma receives only a disposable loopback URL for configuration parsing; validate/generate do not connect to it. Existing PostgreSQL integration suites require the project’s verified TLS connection architecture, so a plain Actions service would either be inaccurate or require a TLS bypass. They remain an isolated integration/release gate until a separately reviewed TLS-enabled disposable runner design is implemented. Public Playwright still needs a real application/API runtime; authenticated and three-role rehearsal suites additionally use isolated fixtures and credentials, so no Playwright suite is a required ordinary CI job.

The initial hosted run is [CI #1](https://github.com/khang2251220258-lab/DatLichSanCauLong/actions/runs/39390349745): push event for `a1c4f5b`, successful on 2026-10-20. Repository safety, backend validation, and frontend validation all completed successfully. This verifies the ordinary workflow only; it is not a staging or production deployment.

## Database migration procedure

1. Confirm the target database, approved release commit, backup status, and migration files.
2. Run `npx prisma migrate status` with the production migration connection.
3. Apply reviewed migrations with `npx prisma migrate deploy`.
4. Run `npx prisma migrate status` again.
5. Start the backend and require readiness plus public smoke tests before routing traffic.

Never use `prisma migrate dev`, `prisma db push`, or `prisma migrate reset` in production. Prisma does not provide automatic down migrations. No migration is added by Stabilization Phase 2.

## Health and readiness

- `GET /api/v1/health` is process liveness and does not access PostgreSQL.
- `GET /api/v1/ready` performs a bounded lightweight PostgreSQL check. It returns HTTP 200 when ready and a generic HTTP 503 without database details otherwise.

Configure the platform liveness probe against `/health` and the readiness/traffic gate against `/ready`.

## HTTPS, proxy, CORS, and rate limiting

Terminate TLS at the selected platform and forward only trusted traffic to the backend. `FRONTEND_URL` must match the browser Origin exactly. Do not use wildcard credentialed CORS.

The application currently does not enable Express `trust proxy`. Before deployment behind a proxy, document the exact trusted hop count or subnet and add a separately tested configuration. Do not set `trust proxy=true` globally. Until then, deploy one backend instance with a direct platform ingress.

Auth rate limits are process-local memory. This is an accepted single-instance MVP limitation: restart resets counters and multiple instances would not share limits. Multi-instance deployment requires a shared limiter design in a later approved phase.

## Storage and email

Facility images use public Cloudinary delivery. Payment, bank QR, and refund proofs use authenticated/private delivery and short-lived signed URLs. Never expose stored private identifiers in public DTOs or logs. Confirm production Cloudinary credentials and signed delivery before go-live.

Forgot Password requires a verified Resend sender and an HTTPS `FRONTEND_URL`. Run only one controlled delivery smoke against an approved recipient during staging rehearsal.

## Backup and restore

Before migration or production release, obtain a Supabase backup appropriate to the plan and record its timestamp/identifier outside the repository. Define retention, RPO, and RTO with the deployment owner.

### Backup procedure

Backup and restore are operational tasks, never application migrations. Run them only with native PostgreSQL tooling (`pg_dump`, `pg_restore`, and `psql`) from a controlled operator workstation or CI runner. The required secrets stay in the operator environment and must never be printed, placed in a command history artifact, or committed.

1. Capture a read-only source fingerprint: the configured safe database fingerprint, `current_database()`, schema name, server version, applied migration names, and agreed non-PII table counts.
2. Create a complete custom-format native backup with `pg_dump`; store the artifact outside the repository in encrypted operator-controlled storage.
3. Verify the artifact has non-zero size and that `pg_restore --list` can read it before any restore attempt.
4. Record the backup timestamp, tool version, artifact location/retention reference, and source fingerprint outside Git. RPO/RTO remain deployment-owner decisions until a provider and topology are approved.

### Restore safety guard and rehearsal

Restore has not yet been rehearsed. A rehearsal is valid only when the target is a disposable, isolated PostgreSQL database. It must never be the development source, production database, or an ambiguous shared database.

Before restore, the operator must capture fingerprints from both endpoints and fail closed unless all are true:

- Source and target connection identities/fingerprints differ.
- The target is explicitly designated disposable and non-production.
- The target can be safely recreated by the target owner.
- The backup source is read-only for the rehearsal.
- No backup artifact, target URL, password, session value, private storage identifier, or dump is written to Git.

Restore with `pg_restore` into the isolated target and do not substitute `prisma migrate`, `db push`, `migrate reset`, seed, or ad-hoc fixture writes for an actual restore. Restore errors, ownership errors, and extension/privilege failures are release evidence and must not be ignored.

### Post-restore verification

On the restored target only, compare applied Prisma migrations, expected schemas/tables/constraints/indexes, and non-PII counts for `users`, `facilities`, `courts`, `bookings`, `booking_slots`, `court_slot_locks`, `booking_series`, `payment_proofs`, `refunds`, `owner_requests`, and `amenities`. Verify historical Booking #1119 without exposing Customer PII: status, proof/refund status, slot count, lock count, and monetary snapshots must match the source snapshot.

Then use Prisma only for `validate`, `migrate status`, and a read-only connection check against the isolated target. A temporary backend may point only to that target and may execute only health, readiness, Public Facility, Guest Search, and Recurring Search GET smoke checks. Do not run authenticated mutations, seeds, or cleanup against the source database.

Cleanup may remove only the explicitly disposable restore target after verification. Retain or delete the temporary backup according to the operator retention policy; never commit it. Application rollback remains a redeploy of a prior immutable application artifact and is not equivalent to database restore.

### Phase 4B evidence (2026-10-20)

The application-schema restore portion was rehearsed with PostgreSQL native clients 17.11. A custom-format public-schema archive was validated completely with `pg_restore --list` (exit 0), was non-empty (140,941 bytes), and had SHA-256 `0BD539842C93AF9D7D9708A32A3D6B03B637768B787C423601713961F5CB5B86`. Its TOC contained the expected application objects and no `auth`, `storage`, `realtime`, or `vault` schemas. The artifact remains outside Git in operator-controlled backup storage.

Read-only source evidence was PostgreSQL 17.6, database `postgres`, schema `public`, and migrations `20260922000000_init`, `20261015000000_booking_v2_foundation`, and `20261017000000_recurring_booking_foundation`. A distinct empty loopback PostgreSQL 17.11 rehearsal database was guarded before restore. `pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error` completed with exit 0 and no output warnings. The restored target matched source migration history, 26 public tables, 26 primary keys, 42 foreign keys, 284 checks, 75 indexes, agreed data counts, and Booking #1119's non-PII snapshot. A second read-only source fingerprint matched the pre-backup snapshot; no source mutation, migration, seed, or demo-data change occurred.

Prisma schema validation and client generation passed. The initially missing runtime portion was completed on 2026-10-20 after the isolated local target was configured independently with a local CA and certificate for `localhost`. A `verify-full` client connection proved CA and hostname verification with TLSv1.3 / `TLS_AES_256_GCM_SHA384`. The runtime Prisma adapter connected to the restored target with its normal CA-backed `rejectUnauthorized` configuration, and a temporary backend process returned HTTP 200 for `/api/v1/health`, `/api/v1/ready`, Public Facility list, Guest Search, and Recurring Search. Those checks used only process-scoped target credentials and a temporary port; no source configuration or TLS requirement was weakened.

The post-smoke source recheck and restored-target recheck still matched the same counts and Booking #1119 non-PII snapshot. The source was never mutated. The public archive remains outside Git and the restored target remains retained for local debugging. The isolated backup/restore rehearsal is now **PASS**; provider/domain/proxy topology, monitoring ownership, and staging deployment validation remain separate production gates.

## Rollback

Application rollback means redeploying the previous known-good immutable frontend/backend artifacts with their documented environment contract. Keep the preceding artifact and release commit available.

Database rollback is separate. Prisma migrations have no assumed automatic down path. Current migrations are additive, so the preferred strategy is forward compatibility plus application rollback. Any future destructive migration requires an explicit recovery SQL/restore plan and a verified backup before approval.

If a release fails after migration, stop traffic, assess schema compatibility, redeploy the compatible previous application when safe, or restore into a controlled recovery environment. Do not edit applied migration files.

## Logging and monitoring

Capture structured platform request/error logs without credentials, session/reset tokens, proof identifiers, or database URLs. Configure uptime probes for liveness and readiness, HTTP 5xx alerting, process restart alerts, database connection saturation, and Cloudinary/Resend error monitoring. Retention and alert recipients must be decided before production.

## Release smoke checklist

1. `/api/v1/health` returns 200.
2. `/api/v1/ready` returns 200.
3. Public Facility list/detail, one-time Guest Search, and Recurring Search return valid strict DTOs.
4. Authoritative session bootstrap works with Secure cookies and credentialed CORS.
5. Isolated Customer creates a Booking V2 and sees transfer reference `CLDN <BOOKING_ID>`.
6. Isolated Owner can confirm/reject only owned records.
7. Admin protected navigation and implemented moderation routes load.
8. Private proof URLs require authorization and expire as designed.
9. No unexpected browser console/network error or horizontal overflow occurs in the release viewports.
10. All isolated fixtures and sessions are cleaned.

Production deployment remains blocked until resources and environment values exist, staging proxy behavior is verified, monitoring ownership is configured, and a real staging deployment rehearsal passes. The provider topology, isolated backup/restore rehearsal and Phase 3 authenticated rehearsal are now documented/verified separately.
