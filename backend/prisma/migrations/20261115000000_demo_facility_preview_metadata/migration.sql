-- Additive metadata for synthetic graduation-demo facilities and reusable image assets.
ALTER TABLE "facilities"
  ADD COLUMN "external_key" VARCHAR(100),
  ADD COLUMN "data_classification" VARCHAR(40),
  ADD COLUMN "booking_eligibility" VARCHAR(32) NOT NULL DEFAULT 'BOOKABLE',
  ADD COLUMN "demo_disclosure" TEXT;

CREATE UNIQUE INDEX "facilities_external_key_key" ON "facilities"("external_key");

ALTER TABLE "facilities"
  ADD CONSTRAINT "facilities_booking_eligibility_check"
    CHECK ("booking_eligibility" IN ('BOOKABLE', 'PREVIEW_ONLY')),
  ADD CONSTRAINT "facilities_demo_metadata_check"
    CHECK (
      "data_classification" IS NULL
      OR (
        "data_classification" = 'SYNTHETIC_GRADUATION_DEMO'
        AND "external_key" IS NOT NULL
        AND "booking_eligibility" = 'PREVIEW_ONLY'
        AND NULLIF(BTRIM("demo_disclosure"), '') IS NOT NULL
      )
    );

CREATE TABLE "image_assets" (
  "id" BIGSERIAL NOT NULL,
  "external_key" VARCHAR(100) NOT NULL,
  "original_source_url" TEXT,
  "author_credit" TEXT,
  "permission_status" VARCHAR(64) NOT NULL,
  "attribution_text" TEXT,
  "watermark_text" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "image_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "image_assets_permission_status_check"
    CHECK ("permission_status" IN ('USER_ATTESTED_PERMISSION', 'INDEPENDENTLY_VERIFIED'))
);

CREATE UNIQUE INDEX "image_assets_external_key_key" ON "image_assets"("external_key");

ALTER TABLE "facility_images"
  ADD COLUMN "image_asset_id" BIGINT,
  ADD COLUMN "derivative_variant" VARCHAR(32),
  ADD COLUMN "derivative_metadata" JSONB,
  ADD COLUMN "is_illustrative" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "disclosure" TEXT;

CREATE INDEX "facility_images_image_asset_id_idx" ON "facility_images"("image_asset_id");

ALTER TABLE "facility_images"
  ADD CONSTRAINT "facility_images_image_asset_id_fkey"
    FOREIGN KEY ("image_asset_id") REFERENCES "image_assets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "facility_images_derivative_variant_check"
    CHECK ("derivative_variant" IS NULL OR "derivative_variant" IN ('COVER', 'GALLERY')),
  ADD CONSTRAINT "facility_images_illustrative_metadata_check"
    CHECK (
      "is_illustrative" = false
      OR ("image_asset_id" IS NOT NULL AND NULLIF(BTRIM("disclosure"), '') IS NOT NULL)
    );
