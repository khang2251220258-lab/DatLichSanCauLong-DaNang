# Task 10I-E.69 — Offline data readiness

## CSV status

`data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv` is a demo catalog input, not an approved production import bundle. The offline validator is `npm.cmd run dry-run:demo-facilities-csv` from `backend/`. It has no database code path.

The CSV maps conceptually to `Facility`, `Court`, `PriceRule` and `CancellationPolicy`. Remote Wikimedia illustration URLs remain attribution references only. They must not be written into `FacilityImage.image_path`, which stores a Cloudinary public identifier after a separately authorized upload.

Import remains blocked until every row has an explicitly verified current `district` from the 94-unit registry, an eligible existing Owner user ID, a schema-valid Facility phone and a Direct Contact phone or Zalo, plus separate approval for import. Names and addresses are idempotency inputs together with `demo_id`; a separately approved live plan must also compare current inventory before any write.

## Search and display readiness

The public Facility list already supports `q`, current-registry `district`, interval filters, `page` and `page_size`. Fifty facilities are served as three default pages of 20/20/10. Cards safely fall back to “Chưa có ảnh”; illustration references are not runtime images until the image rights/upload workflow is completed.

## UTC runtime recovery

The source now forces PostgreSQL sessions to UTC for normal, demo, rehearsal and import adapters. A running backend must be restarted by the user through the guarded demo launcher before this source change is effective. After restart, use only a guarded read-only verifier to prove `current_setting('TimeZone') = 'UTC'`, pinned database `booking_v3_demo`, OID `17552`, the pinned fingerprint and migrations 7/7. Do not infer UTC readiness from HTTP health alone.

## Booking #1

Booking #1 is historical evidence of the earlier timezone defect. Do not edit its timestamps, slots, locks, checkpoint or manifest. Before any separate mutation approval, rerun the exact guarded diagnostic and verify Booking #1, its real create request UUID, two BookingSlots, two CourtSlotLocks, current status, audit events and notifications.

If the authoritative read remains `PENDING_CONFIRMATION` with the two locks, the safe resolution is a separately approved, one-time cancellation through the existing authenticated business API by an authorized Customer/Owner/Admin path allowed by the current contract. Record intent before the request, observe the exact response, and verify the terminal state plus release of only Booking #1 locks. A result-unknown response stops the process; it must not be retried automatically. No SQL timestamp repair, direct lock deletion or silent confirmation is allowed.
