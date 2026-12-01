# DB-R02 — Target schema V2 (design only)

Dictionary derived from current Prisma scalar declarations. ? means nullable. All other fields are NOT NULL. A dash means no SQL DEFAULT. @updatedAt is Prisma-managed, not a PostgreSQL DEFAULT. autoincrement() uses a bigint sequence default. All FKs use ON DELETE RESTRICT / ON UPDATE RESTRICT. Delete transient authentication rows explicitly before deleting a dependency-free account. Never cascade business history.

## users (User)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| email | String | varchar(254) | — | — |
| email_normalized | String | varchar(254) | — | UNIQUE |
| password_hash | String? | varchar(255) | — | — |
| google_subject | String? | varchar(255) | — | UNIQUE |
| full_name | String | varchar(150) | — | — |
| phone | String? | varchar(30) | — | — |
| avatar_path | String? | varchar(1024) | — | — |
| role | String | varchar(16) | — | — |
| status | String | varchar(16) | — | — |
| locked_at | DateTime? | timestamptz(3) | — | — |
| locked_reason | String? | text | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@index([role, status, created_at])`.

## owner_profiles (OwnerProfile)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| user_id | BigInt | bigint | — | PK, FK User.id |
| provisioning_source | String | varchar(20) | — | — |
| provisioned_by_admin_id | BigInt? | bigint | — | FK User.id |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |
| migration_evidence_ref | String? | varchar(191) | — | New; opaque archive reference |

Table keys/indexes: `@@index([provisioned_by_admin_id])`.

## auth_sessions (AuthSession)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| user_id | BigInt | bigint | — | FK User.id |
| token_hash | Bytes | bytea | — | UNIQUE |
| csrf_token | String | char(64) | — | — |
| expires_at | DateTime | timestamptz(3) | — | — |
| revoked_at | DateTime? | timestamptz(3) | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@index([user_id, revoked_at])`, `@@index([expires_at])`.

## password_reset_tokens (PasswordResetToken)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| user_id | BigInt | bigint | — | FK User.id |
| token_hash | Bytes | bytea | — | UNIQUE |
| expires_at | DateTime | timestamptz(3) | — | — |
| used_at | DateTime? | timestamptz(3) | — | — |
| invalidated_at | DateTime? | timestamptz(3) | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@index([user_id, used_at, invalidated_at])`, `@@index([expires_at])`.

## notifications (Notification)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| recipient_id | BigInt | bigint | — | FK User.id |
| event_type | String | varchar(64) | — | — |
| event_key | String | varchar(191) | — | — |
| title | String | varchar(200) | — | — |
| message | String | text | — | — |
| booking_id | BigInt? | bigint | — | FK Booking.id |
| booking_series_id | BigInt? | bigint | — | FK BookingSeries.id |
| facility_id | BigInt? | bigint | — | FK Facility.id |
| read_at | DateTime? | timestamptz(3) | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@unique([recipient_id, event_key])`, `@@index([recipient_id, read_at, created_at])`, `@@index([booking_series_id, created_at])`.

## facilities (Facility)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| external_key | String? | varchar(100) | — | UNIQUE |
| data_classification | String? | varchar(40) | — | — |
| booking_eligibility | String | varchar(32) | 'PREVIEW_ONLY' | — |
| demo_disclosure | String? | text | — | — |
| owner_id | BigInt | bigint | — | FK OwnerProfile.user_id |
| name | String | varchar(200) | — | — |
| address | String | varchar(500) | — | — |
| district | String | varchar(100) | — | — |
| latitude | Decimal? | numeric(10, 7) | — | — |
| longitude | Decimal? | numeric(10, 7) | — | — |
| phone | String | varchar(30) | — | — |
| zalo_contact | String? | varchar(30) | — | — |
| booking_terms_text | String? | text | — | — |
| booking_terms_revision | String? | uuid | — | — |
| booking_terms_updated_at | DateTime? | timestamptz(3) | — | — |
| description | String? | text | — | — |
| opening_time | DateTime | time(6) | — | — |
| closing_time | DateTime | time(6) | — | — |
| status | String | varchar(16) | — | — |
| submitted_at | DateTime? | timestamptz(3) | — | — |
| reviewed_by | BigInt? | bigint | — | FK User.id |
| reviewed_at | DateTime? | timestamptz(3) | — | — |
| rejection_reason | String? | text | — | — |
| suspended_at | DateTime? | timestamptz(3) | — | — |
| suspension_reason | String? | text | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@index([owner_id, status])`, `@@index([status, district])`, `@@index([name])`.

## courts (Court)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| facility_id | BigInt | bigint | — | FK Facility.id |
| name | String | varchar(100) | — | — |
| description | String? | text | — | — |
| status | String | varchar(16) | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@unique([facility_id, name])`, `@@index([facility_id, status])`.

## facility_images (FacilityImage)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| facility_id | BigInt | bigint | — | FK Facility.id |
| image_asset_id | BigInt? | bigint | — | FK ImageAsset.id |
| image_path | String | varchar(1024) | — | — |
| sort_order | Int | integer | — | — |
| derivative_variant | String? | varchar(32) | — | — |
| derivative_metadata | Json? | jsonb | — | — |
| is_illustrative | Boolean | boolean | false | — |
| disclosure | String? | text | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@index([facility_id, sort_order])`, `@@index([image_asset_id])`.

## image_assets (ImageAsset)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| external_key | String | varchar(100) | — | UNIQUE |
| original_source_url | String? | text | — | — |
| author_credit | String? | text | — | — |
| permission_status | String | varchar(64) | — | — |
| attribution_text | String? | text | — | — |
| watermark_text | String? | text | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: scalar keys above.

## amenities (Amenity)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| name | String | varchar(100) | — | UNIQUE |
| is_active | Boolean | boolean | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: scalar keys above.

## facility_amenities (FacilityAmenity)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| facility_id | BigInt | bigint | — | FK Facility.id |
| amenity_id | BigInt | bigint | — | FK Amenity.id |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@id([facility_id, amenity_id])`, `@@index([amenity_id, facility_id])`.

## price_rules (PriceRule)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| facility_id | BigInt | bigint | — | FK Facility.id |
| start_time | DateTime | time(6) | — | — |
| end_time | DateTime | time(6) | — | — |
| hourly_rate | Decimal | numeric(12, 0) | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@unique([facility_id, start_time, end_time])`, `@@index([facility_id, start_time])`.

## bookings (Booking)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| customer_id | BigInt | bigint | — | FK User.id |
| court_id | BigInt | bigint | — | FK Court.id |
| booking_series_id | BigInt? | bigint | — | FK BookingSeries.id |
| status | String | varchar(32) | — | — |
| create_request_id | String? | uuid | — | — |
| start_at | DateTime | timestamptz(3) | — | — |
| end_at | DateTime | timestamptz(3) | — | — |
| total_amount | Decimal | numeric(12, 0) | — | — |
| accepted_terms_text | String | text | — | — |
| accepted_terms_revision | String | uuid | — | — |
| terms_accepted_at | DateTime | timestamptz(3) | BEFORE INSERT trigger, no DEFAULT | — |
| facility_name_snapshot | String | varchar(200) | — | — |
| facility_address_snapshot | String | varchar(500) | — | — |
| facility_phone_snapshot | String | varchar(30) | — | — |
| facility_zalo_snapshot | String? | varchar(30) | — | — |
| court_name_snapshot | String | varchar(100) | — | — |
| confirmed_at | DateTime? | timestamptz(3) | — | — |
| confirmed_by_user_id | BigInt? | bigint | — | FK User.id |
| completed_at | DateTime? | timestamptz(3) | — | — |
| cancelled_at | DateTime? | timestamptz(3) | — | — |
| rejected_at | DateTime? | timestamptz(3) | — | — |
| cancelled_by | String? | varchar(16) | — | — |
| rejection_reason | String? | text | — | — |
| cancellation_reason | String? | text | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@index([customer_id, created_at])`, `@@index([court_id, start_at, end_at])`, `@@index([status, start_at])`, `@@unique([customer_id, create_request_id], map: "bookings_customer_create_request_key", where: raw("create_request_id IS NOT NULL"))`, `@@unique([booking_series_id, start_at])`, `INDEX (customer_id) WHERE status = PENDING_CONFIRMATION`.

## booking_series (BookingSeries)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| customer_id | BigInt | bigint | — | FK User.id |
| facility_id | BigInt | bigint | — | FK Facility.id |
| court_id | BigInt | bigint | — | FK Court.id |
| weekday | Int | smallint | — | — |
| start_time | DateTime | time(6) | — | — |
| end_time | DateTime | time(6) | — | — |
| starts_on | DateTime | date | — | — |
| ends_on | DateTime | date | — | — |
| occurrence_count | Int | smallint | — | — |
| status | String | varchar(32) | — | — |
| create_request_id | String | uuid | — | — |
| total_amount | Decimal | numeric(12, 0) | — | — |
| accepted_terms_text | String | text | — | — |
| accepted_terms_revision | String | uuid | — | — |
| terms_accepted_at | DateTime | timestamptz(3) | BEFORE INSERT trigger, no DEFAULT | — |
| facility_name_snapshot | String | varchar(200) | — | — |
| facility_address_snapshot | String | varchar(500) | — | — |
| facility_phone_snapshot | String | varchar(30) | — | — |
| facility_zalo_snapshot | String? | varchar(30) | — | — |
| court_name_snapshot | String | varchar(100) | — | — |
| confirmed_at | DateTime? | timestamptz(3) | — | — |
| confirmed_by_user_id | BigInt? | bigint | — | FK User.id |
| rejected_at | DateTime? | timestamptz(3) | — | — |
| rejection_reason | String? | text | — | — |
| cancelled_at | DateTime? | timestamptz(3) | — | — |
| cancelled_by | String? | varchar(16) | — | — |
| cancellation_reason | String? | text | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@index([customer_id, created_at])`, `@@index([facility_id, status, created_at])`, `@@index([court_id, starts_on, ends_on])`, `@@unique([customer_id, create_request_id], map: "booking_series_customer_create_request_key", where: raw("create_request_id IS NOT NULL"))`, `INDEX (customer_id) WHERE status = PENDING_CONFIRMATION`.

## booking_slots (BookingSlot)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| booking_id | BigInt | bigint | — | FK Booking.id |
| start_at | DateTime | timestamptz(3) | — | — |
| end_at | DateTime | timestamptz(3) | — | — |
| hourly_rate_snapshot | Decimal | numeric(12, 0) | — | — |
| slot_amount | Decimal | numeric(14, 2) | — | — |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@unique([booking_id, start_at])`, `@@index([booking_id, end_at])`.

## court_slot_locks (CourtSlotLock)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| court_id | BigInt | bigint | — | FK Court.id |
| start_at | DateTime | timestamptz(3) | — | — |
| booking_slot_id | BigInt | bigint | — | UNIQUE, FK BookingSlot.id |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@id([court_id, start_at])`.

## court_blocks (CourtBlock)

| Field | Prisma | PostgreSQL | Default/write stamp | Key or note |
|---|---|---|---|---|
| id | BigInt | bigint | sequence | PK |
| court_id | BigInt | bigint | — | FK Court.id |
| start_at | DateTime | timestamptz(3) | — | — |
| end_at | DateTime | timestamptz(3) | — | — |
| reason | String | text | — | — |
| created_by | BigInt | bigint | — | FK User.id |
| created_at | DateTime | timestamptz(3) | — | — |
| updated_at | DateTime | timestamptz(3) | — | Prisma @updatedAt |

Table keys/indexes: `@@index([court_id, start_at, end_at])`.


## CHECK, trigger và hành vi lưu trữ

- Mọi PK số và FK tương ứng phải dương. User: role IN (CUSTOMER, OWNER, ADMIN), status IN (ACTIVE, LOCKED). Giữ CHECK metadata khóa và quy tắc chuẩn hóa email M1. Session/reset token giữ hash 32 byte, CSRF 64 hex cho session, hạn sau created_at và metadata thu hồi/dùng một lần hiện hành.
- OwnerProfile: provisioning_source không có default. LEGACY_APPROVAL yêu cầu migration_evidence_ref không rỗng và provisioned_by_admin_id NULL. ADMIN_PROVISIONED yêu cầu migration_evidence_ref NULL và FK Admin NOT NULL. Thêm unique index cho evidence reference khác NULL. Trigger kiểm tra user đích có role OWNER và provisioner có role ADMIN ở thời điểm provision. Reference opaque trỏ manifest mã hóa; không giả lập grant. Bỏ approved_request_id, không đổi tên cột khác.
- Facility: giữ CHECK lifecycle và metadata duyệt/đình chỉ từ M1, tọa độ hợp lệ, giờ mở < đóng và alignment 30 phút. Bộ ba Terms cùng NULL hoặc cùng có. Text sau trim 1–5000 ký tự. Eligibility BOOKABLE/PREVIEW_ONLY; synthetic bắt buộc PREVIEW_ONLY. Default PREVIEW_ONLY là đề xuất fail-closed; import ghi rõ classification có bằng chứng. Không tự nâng eligibility khi duyệt hoặc công bố Terms.
- Court: ACTIVE/INACTIVE, giữ unique tên theo Facility. Amenity giữ tên unique. PriceRule: đầu < cuối, phút 00/30, giây 0, giá dương; chống overlap trong replace transaction. FacilityImage: đường dẫn không rỗng, sort hợp lệ, provenance nullable, giữ CHECK illustrative/disclosure M8. ImageAsset giữ allowlist permission_status và CHECK M8.
- Booking: PENDING_CONFIRMATION/CONFIRMED/REJECTED/CANCELLED/COMPLETED. start < end, alignment 30 phút, tối đa 3 giờ, tổng >=0. CHECK ((booking_series_id IS NULL) = (create_request_id IS NOT NULL)). UUID unique theo Customer nơi UUID khác NULL. Phone bắt buộc và Zalo tùy chọn với mẫu ^[+]?[0-9]{8,15}$.
- BookingSeries: PENDING_CONFIRMATION/CONFIRMED/REJECTED/CANCELLED. weekday 1–7, 1–14 occurrences, tối đa 93 ngày tính cả hai đầu, thời lượng mỗi buổi 30 phút đến 3 giờ, giờ alignment. UUID NOT NULL, unique theo Customer. Kiểm tra Court thuộc Facility và children cùng Customer/Court/Terms trong transaction. Giữ full snapshot trên child.
- Booking và Series: text snapshot không rỗng, revision bắt buộc. Trigger BEFORE INSERT gán terms_accepted_at bằng clock_timestamp(); BEFORE UPDATE dùng IS DISTINCT FROM để từ chối đổi text/revision/acceptance timestamp. Writer truyền DB time nếu Prisma required input cần; trigger quyết định giá trị lưu cuối. Confirmed pair cùng NULL hoặc cùng có; CONFIRMED/COMPLETED cần pair, PENDING/REJECTED không có pair. REJECTED bắt buộc timestamp và lý do trim 1–500; CANCELLED bắt buộc timestamp, actor CUSTOMER/OWNER và lý do 1–500. Trạng thái khác xóa metadata reject/cancel tương ứng. CANCELLED có thể giữ confirmation lịch sử. COMPLETED chỉ ở Booking, có completed_at hợp lệ; service kiểm tra sau end_at. Không có expiry trigger.
- BookingSlot: đúng 30 phút, alignment, giá và slot_amount không âm. CourtSlotLock: giữ PK (court_id,start_at), UNIQUE booking_slot_id, FK Court/BookingSlot và alignment; kiểm tra mapping slot/court trong writer. Nhả lock không xóa BookingSlot. CourtBlock: start < end, alignment, lý do không rỗng; overlap hai chiều kiểm tra trong transaction.
- Notification: giữ unique recipient/event_key. Allowlist BOOKING_DIRECT_CREATED, BOOKING_DIRECT_CONFIRMED, BOOKING_DIRECT_CUSTOMER_CANCELLED, BOOKING_DIRECT_OWNER_CANCELLED, BOOKING_TERMS_REJECTED, BOOKING_SERIES_DIRECT_CREATED, BOOKING_SERIES_DIRECT_CONFIRMED, BOOKING_SERIES_DIRECT_REJECTED, BOOKING_SERIES_DIRECT_CUSTOMER_CANCELLED, BOOKING_SERIES_TERMS_OWNER_CANCELLED, FACILITY_APPROVED, FACILITY_REJECTED, FACILITY_SUSPENDED. Event booking yêu cầu booking_id, event series yêu cầu booking_series_id, event facility yêu cầu facility_id; facility_id có thể là context cho hai nhóm đầu. Các đối tượng booking/series loại trừ nhau. Ghi nguyên tử với lifecycle, kiểm tra recipient và destination.
- App giữ khóa User → Facility → Court → Booking/Series → slot locks. Hai writer dùng cùng lock Customer để kiểm tra 2 yêu cầu / 14 buổi; replay đúng intent không tiêu quota. PostgreSQL rehearsal cần xác nhận CHECK, FK, index predicate và race; không suy ra từ Prisma validate.

## ERD đích
```mermaid
erDiagram
  users ||--o| owner_profiles : profile
  users ||--o{ auth_sessions : sessions
  users ||--o{ password_reset_tokens : resets
  users ||--o{ notifications : receives
  users ||--o{ facilities : owns
  users ||--o{ bookings : requests
  users ||--o{ booking_series : requests
  facilities ||--o{ courts : contains
  facilities ||--o{ facility_images : displays
  image_assets o|--o{ facility_images : documents
  amenities ||--o{ facility_amenities : classifies
  facilities ||--o{ facility_amenities : offers
  facilities ||--o{ price_rules : prices
  facilities ||--o{ booking_series : scopes
  courts ||--o{ booking_series : schedules
  courts ||--o{ bookings : schedules
  courts ||--o{ court_blocks : blocks
  courts ||--o{ court_slot_locks : protects
  booking_series o|--o{ bookings : includes
  bookings ||--o{ booking_slots : records
  booking_slots ||--o| court_slot_locks : holds
  bookings o|--o{ notifications : references
  booking_series o|--o{ notifications : references
  facilities o|--o{ notifications : references
```
Các FK audit reviewer, confirmer, provisioner, created_by được liệt kê ở dictionary.
