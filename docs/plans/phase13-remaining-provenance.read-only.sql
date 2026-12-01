BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';
SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.booking_id),'[]'::jsonb) AS remaining_provenance
FROM (
  SELECT b.id::text AS booking_id,b.customer_id::text AS customer_id,c.facility_id::text AS facility_id,
    (b.account_number_snapshot = 'DEMO'||c.facility_id::text
      AND b.account_holder_snapshot = 'TAI KHOAN DEMO KHONG CHUYEN TIEN') IS TRUE AS seed_bank_marker,
    p.id IS NOT NULL AS proof_present,
    (p.image_path LIKE 'demo-fixtures/payment-proofs/%') IS TRUE AS seed_proof_marker,
    r.status AS refund_status,
    (r.proof_image_path LIKE 'demo-fixtures/refund-proofs/%') IS TRUE AS seed_refund_proof_marker,
    (u.email_normalized LIKE '%@example.invalid') IS TRUE AS reserved_test_domain,
    ARRAY(SELECT f.id::text FROM public.facilities f WHERE f.owner_id=u.id ORDER BY f.id) AS owned_facility_ids
  FROM public.bookings b JOIN public.courts c ON c.id=b.court_id JOIN public.users u ON u.id=b.customer_id
  LEFT JOIN public.payment_proofs p ON p.booking_id=b.id LEFT JOIN public.refunds r ON r.booking_id=b.id
  WHERE b.id IN (111,112,208,893,1054,1085,1086,1119,1188,1189,1190,1191,1192,1193,1194,2047,
                 2845,2846,2912,2913,2914,2915,2933,3016,3017,3018)
) x;
ROLLBACK;
