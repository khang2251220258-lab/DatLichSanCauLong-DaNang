# Phase 6.5 facility data integration plan

The original pinned demo CSV has 50 rows and 173 courts. Exact duplicate groups for demo IDs, names and addresses are 0. All 50 rows have an empty owner_user_id and are marked demo with production approval false. CSV fields cover demo identity, address/provenance, owner and contact placeholders, court count, hours, pricing, legacy deposit/cancellation settings, flow variant, illustration/source/author/license and venue-image review metadata. Pricing and hours are demo values. Terms acceptance and verified operational ownership are unavailable.

All 50 CSV rows reference an illustration, using four distinct URLs. A URL or populated license cell alone does not verify rights or identify the depicted facility. The local folder contains 46 WebP files with 46 distinct SHA-256 digests. Do not infer a local filename-to-facility mapping or license from numbering. The generated demo illustration map and catalog cutover generator represent the current frontend mapping. Require per-asset rights evidence and an explicit facility/asset mapping for any new images.

## Proposed dry run and rehearsal

1. Read the dataset without writing, pin original bytes with SHA-256 and validate stable external keys, district, court counts, valid times, exact duplicates and scoped demo classification.
2. Resolve owner mappings from operator-supplied, approved references and validate role, profile, ownership, booking configuration and terms. Unresolved operational fields block activation. Stage only preview records in the plan.
3. Validate image rights/source/author/attribution and file hashes. Plan reuse by asset key, record cover/gallery assignments and reject unresolved assets. Dry run uses no Cloudinary credentials.
4. Use demo-facility-csv-import and run-demo-facility-guarded-import as existing planning/guard references. A future authorized staging apply must pin target identity, schema and manifest digests, compare stable external keys, and reject changes to pre-existing ownership or booking-linked rows. Retry should reconcile by keys and hashes before creating anything.
5. Verify PostgreSQL and Cloudinary side effects independently using recorded IDs and hashes on an isolated rehearsal. Report exactly which writes committed. Treat published imagery, eligibility changes and production promotion as separate decisions.

## Implemented offline preparation

Run from the repository root:

- node backend/scripts/prepare-facility-integration.js
- node backend/scripts/inspect-development-migrations.js
- node --test backend/test/facility-integration-preparation.test.js

The import planner emits deterministic JSON to stdout and rejects CLI flags. It has no PostgreSQL or Cloudinary runtime entry point. It inventories WebP container headers and SHA-256, reuses five explicit project SVG mappings with their hashes, and lists no approved local WebP assignment. Court keys use source facility key and ordinal. Court names, amenities, terms and verified Owner assignment remain unresolved. The four external illustration URLs carry source claims only.

The asset mock protocol uses a digest-derived public ID and overwrite=false. It verifies existing asset identity before reuse and performs a second lookup if a request result is uncertain. Neither the adapter nor the CLI offers deletion. A later authorized Cloudinary adapter must validate actual image bytes, set an explicit image resource/namespace, verify SHA-256 provenance independently of provider asset IDs, and retain the ID for reconciliation. PostgreSQL stores only metadata and references.

The database planning adapter classifies new keys as CREATE_CANDIDATE, unchanged row hashes as NO_CHANGE, and changed hashes as REVIEW_CONFLICT. All actions return executionAllowed=false. Before enabling any future importer, lock/recheck an authorized OwnerProfile and existing Facility external key in a transaction, reject ownership changes or existing operational data, and commit only a reviewed preview bundle. Stable ImageAsset IDs and unique Facility keys guard replays. On uncertain commits, inspect by external key and asset ID before retry. Never delete assets as automatic compensation. Verify committed keys, child counts, image rights metadata, DRAFT/PREVIEW_ONLY status, unchanged historic bookings/terms/locks and absent public booking capability.

## Review manifest regeneration

Use node backend/scripts/prepare-facility-integration.js from the repository root. The dry run emits stable external keys, court ordinals, original demo price/hour values and their row hashes, image candidates and rights states, contactConfiguration=UNVERIFIED_SOURCE_PLACEHOLDERS, missing terms and unverified Owner state. Preview-only remains mandatory and import/publication eligibility remains false. Run the same command for each review to avoid depending on a temporary artifact.

## Phase 10 persistent review template

Regenerate with node backend/scripts/generate-phase10-facility-review.js from the repository root. The project planning path is docs/plans/phase10-facility-review.template.json. The template separates demo prices/hours from verified values and leaves Owner, contact, terms and local image assignments unresolved. It has no import authorization.
