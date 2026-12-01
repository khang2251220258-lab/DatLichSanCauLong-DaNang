# Task 10I-E.70 — Demo catalog and Booking readiness

## Address and district evidence

The source CSV retains every original address and source URL. District normalization uses only an explicit commune-level name found in an address segment and the official merge table in Resolution 1659/NQ-UBTVQH15. It does not derive a ward from a former district name or from a street name.

Result: 26 rows have an online administrative mapping and 24 remain unresolved. `VERIFIED_ONLINE_ADMIN_MAPPING` means that the old/new commune name can be traced through the resolution; it does not claim an on-site inspection. The unresolved exact IDs are emitted by `npm.cmd run dry-run:demo-facilities-csv`.

## Owner and contact boundary

User #3 is only a candidate shared demo Owner. A later guarded read-only check must prove active CUSTOMER + OWNER capability, OwnerProfile provenance, the pinned demo target and preservation of Facility #1/Court #1/Booking #1. Separate user approval is required before assigning the catalog. The import must never update ownership of an existing Facility.

No safe fictional Vietnamese phone range is assumed. A user-controlled demo number may be reused only after the user explicitly confirms control and approves its use. Until then, the catalog is preview-only and not booking-ready. Production validation remains unchanged; empty or unowned contact data is never accepted as a Direct Owner Contact.

## Demo-only approval and apply plan

`docs/data-import/demo-facilities-50.plan.json` pins the current dataset SHA-256, `booking_v3_demo`, OID 17552, target fingerprint, candidate Owner, exact counts and protected existing IDs. Both demo apply and production apply remain false. A later plan must compare live inventory and reject any source-key/name/address collision before creating anything.

The write graph is create-only: 50 DRAFT Facilities, 173 ACTIVE Courts, 50 PriceRules and 50 CancellationPolicies. Images remain zero until a separately approved Cloudinary upload. The transaction must be serializable, acquire the dedicated demo catalog advisory lock, recheck Owner eligibility and collisions, and record exact created IDs. Post-verification must compare counts, ownership, configuration, public visibility and preservation of existing IDs. Rollback may delete only the exact batch-created graph after proving it has no Booking/history dependency.

## Image manifest

`docs/data-import/demo-facility-images.manifest.json` records the four original Wikimedia Commons file pages, authors, licenses, attribution and reuse conditions. All are illustration-only. CC BY-SA assets require attribution, a license link, disclosure of changes and share-alike for adaptations. The CC0 asset keeps attribution as project provenance. Upload remains unapproved, and Google Maps images remain forbidden.

## UTC activation and Booking #1

The UTC source fix is ready offline but is not active in an already-running backend until the user restarts it through the guarded demo launcher. The minimal approved sequence is:

1. User-controlled guarded restart; no ordinary backend launcher.
2. Guarded read-only proof of database identity, migrations and `current_setting('TimeZone') = 'UTC'`.
3. Exact read-only reconciliation of Booking #1, BookingSlots #1/#2 and their two CourtSlotLocks.
4. Separate approval for one exact business cancellation of Booking #1. Record intent first; observe request/response; stop on an unknown result; verify only its two locks are released.
5. Fresh Booking create → Owner confirm happy path.
6. Separate cancel/release, double-booking and pending-limit scenarios.

No SQL timestamp rewrite, direct lock deletion, automatic retry, confirmation of Booking #1 or reuse of stale readiness evidence is allowed.
