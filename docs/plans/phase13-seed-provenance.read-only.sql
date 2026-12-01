-- Dashboard SQL Editor: bbjziuzimhvqqxzmsenq. One result, no payment/identity values.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';
WITH flags AS (
  SELECT b.id::text AS booking_id,
         b.customer_id::text AS customer_id,
         (b.account_number_snapshot = 'DEMO'||c.facility_id::text
          AND b.account_holder_snapshot = 'TAI KHOAN DEMO KHONG CHUYEN TIEN') IS TRUE AS seed_bank_markers,
         p.id IS NOT NULL AS proof_present,
         (p.image_path LIKE 'demo-fixtures/payment-proofs/%') IS TRUE AS seed_proof_marker,
         r.id::text AS refund_id,r.status AS refund_status,
         (r.proof_image_path LIKE 'demo-fixtures/refund-proofs/%') IS TRUE AS seed_refund_proof_marker,
         r.proof_image_path IS NULL AS no_refund_proof
  FROM public.bookings b
  JOIN public.courts c ON c.id=b.court_id
  LEFT JOIN public.payment_proofs p ON p.booking_id=b.id
  LEFT JOIN public.refunds r ON r.booking_id=b.id
  WHERE b.id BETWEEN 2951 AND 2982
)
SELECT coalesce(jsonb_agg(to_jsonb(flags) ORDER BY booking_id),'[]'::jsonb) AS seed_provenance FROM flags;
ROLLBACK;
