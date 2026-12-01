# Phase 2C — Prisma compatibility inventory (partial)

| Path and source anchor | Model / runtime | Gate and baseline | Finding |
| --- | --- | --- | --- |
| backend/src/modules/bookings/service.js:68,133,197 | Booking replay, create return, detail expiry | Core Booking V3 on migration 7 when off | Explicit selections added. TERMS_V2 replay fields selected only when enabled |
| backend/src/modules/bookings/service.js:190–323 | Booking preflight, cancel, transfer, recheck and update returns | Legacy routes remain mounted when gates off | Implicit Booking scalars remain. Do not replace runtime client before audit |
| backend/src/modules/bookings/series-service.js:98–187,284–344 | BookingSeries owner/customer detail and actions, nested Booking, recovery | Series foundation for V2, candidate for TERMS_V2 | Implicit selects still request new columns. List SQL also references Migration 9 discriminator. Need explicit legacy read shape and independent schema capability for historical reads |
| backend/src/modules/facilities/service.js:62–102 | Facility create/update | Core Facility | Explicit core selections already used |
| backend/src/modules/facilities/booking-configuration/service.js:29–70 | Facility terms GET/PUT | Terms gate and candidate | Explicit terms projection. Requires compatible client and schema |
| backend/src/modules/payments/owner-service.js:104 and backend/src/modules/payments/service.js:33–41 | Booking and nested relations on payment paths | Legacy mounted regardless of gates | Implicit selects remain. Audit all payment paths before client replacement |
| backend/src/modules/refunds/service.js:43 and backend/src/modules/bookings/admin-service.js:14 | Refund invariant and Admin booking DTO | Legacy and downstream TERMS_V2 | Guard null deposit in invariant and serialize absent amounts as null |

This inventory is not exhaustive. Analytics, notification projections, nested and mutation-return paths need a complete pass. The write gate must be separated from schema read capability before activation: one-time detail and recovery currently project accepted terms based on the write gate. Recurring series/children use the same terms text and revision. They can have different insert timestamps because the candidate stamps each row independently.
## Phase 2D

- One-time detail preflight now selects only the court identity and existing court projection. Detail/recovery terms fields use `BOOKING_TERMS_V2_SCHEMA_VERIFIED`, independent of the write switch. This is operator attestation, to be configured only after verifying migration, schema and client for the exact target. It is not an automatic database probe.
- On a verified target with the write gate off, one-time creation returns 503 instead of falling back to a deposit booking. Keep schema attestation on when rolling back writes. An enabled terms write flag without attestation fails service initialization.
- Isolated generation succeeded with the actual prisma-client-js provider and an output under TEMP. Runtime client unchanged. Recurring, payment/refund and other implicit return projections still block deploying that client to older schema baselines.
- Frontend Direct detail/recovery and recurring detail/list now validate TERMS_V2 discriminator-specific fields. Quote, owner/admin consumers and analytics/notification contracts require further review. Prior recurring mocks lacked exact legacy metadata now emitted by seriesDto. Updated fixtures preserve V2 assertions.
## Phase 2E

- Series recovery now uses an authorized read-only explicit projection for the series, child bookings and refunds, independent of write gates. Without schema attestation it returns not found before querying the series request UUID.
- Series detail/list and occurrence paths remain open. In particular owner/customer list still names the Migration 9 discriminator, and detail has implicit nested reads. The attempted combined rewrite was rejected by automatic review due to legacy expiry risk; keep expiry assertions intact in follow-up changes.
- One-time legacy cancellation and two Owner financial mutation branches reject TERMS_V2 (or a NULL deposit) before writes. Payment proof, other reconciliation/refund paths and series action guards require end-to-end review.
- The strict recurring quote validator now understands both contracts. Owner/Admin consumers, complete notification navigation and analytics aggregation remain open.
## Phase 2E continuation

- Customer and Owner series list use explicit projections. Optional post-Migration-8 fields are read by key from the row, so the old layout need not bind those column names. For rows predating the discriminator, version resolves to 2, as defined by the creation contract of that baseline. Expiry comparison, filters, ownership, ordering and pagination are preserved. Mock tests inspect parameterized SQL; PostgreSQL execution is pending.
- Customer and Owner detail preflight now selects only lock identities and ownership. The nested reads in ownerDetail/customerDetail and the occurrence action still need explicit projections and gate-off scenarios.
- Notifications select the series identifier only on the attested schema. Recipient scope is unchanged and created/cancelled events target the Owner series portal while confirmed/rejected events target the Customer series portal. Destination access is not yet verified end-to-end. Migration 9 without TERMS_V2 attestation does not expose series links.
## Lifecycle dependencies

- Customer and Owner series detail use explicit parent and nested occurrence/refund projections. The legacy projection omits candidate columns, and verified-schema reads keep terms when both write gates are off. A null confirmation deadline without schema attestation returns 503 before legacy lazy expiry can touch the row. The existing expiry predicate is unchanged.
- There is no standalone recurring occurrence GET in series-routes.js. Occurrences are rendered within the authorized series response and use its immutable agreement. The existing cancellation membership lookup now projects only needed columns and proof/refund IDs. Standalone booking/payment detail projections remain separate inventory work.
- Payment proof submission/review, transfer claim, recheck, VietQR reconciliation and refund invariant now guard by persisted TERMS_V2. A mock proves proof submission stops before storage or database writes. Other individual mutation branches still need dedicated no-write tests before activation.
- PostgreSQL rehearsal, analytics/dashboard work and browser notification navigation remain open and do not gate Phase 3 source implementation.
Phase 3 lifecycle uses the attested schema independently of creation switches. Existing series action queries still require generated-client compatibility verification. The candidate expands the notification event constraint for TERMS_V2 lifecycle events. No migration was applied.
Phase 3B adds recurring detail controls and mock lifecycle coverage. A series with mixed confirmed/completed and cancelled occurrences retains CONFIRMED as its historical aggregate; upcoming cancellation controls are derived from eligible future confirmed occurrences. Standalone detail compatibility and database rehearsal remain open.
Phase 3C enables the one-time detail UI for TERMS_V2 DTOs. Owner detail still uses an implicit Booking projection and requires a compatible generated client and schema for real-runtime verification. Notification link contracts are covered offline; browser walkthrough and PostgreSQL rehearsal remain pending.
Phase 3C closure: financial guard tests use persisted TERMS_V2 with otherwise actionable legacy evidence. Bulk cancellation injects booking, slot-lock, aggregate and transaction-completion failures using an in-memory commit buffer. These results verify service orchestration only. PostgreSQL rollback, concurrency and CHECK behavior remain unverified.

## Phase 10 notes

Admin booking projections explicitly select the TERMS_V2 discriminator on an attested schema. The existing historical Admin Direct resolution rejects TERMS_V2. Phase 10 preflight enumerates runtime-facing columns, constraints, triggers and indexes before isolated Prisma Client generation. Remaining older-client and successor-schema runtime compatibility must be verified on both isolated targets before replacement or activation.
