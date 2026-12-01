BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';

WITH candidates(id) AS (
  VALUES (299::bigint),(300),(301),(312),(313),(508),(509),(510),(511),(512),(513),(514),(515),(516),(517),(825),(826)
), courts AS (
  SELECT c.id,c.facility_id FROM public.courts c JOIN candidates f ON f.id=c.facility_id
), bookings AS (
  SELECT b.id,b.court_id,b.customer_id,b.status,b.booking_flow_version,b.booking_series_id
  FROM public.bookings b JOIN courts c ON c.id=b.court_id
), slots AS (
  SELECT s.id,s.booking_id FROM public.booking_slots s JOIN bookings b ON b.id=s.booking_id
), reviews AS (
  SELECT r.id,r.booking_id FROM public.reviews r JOIN bookings b ON b.id=r.booking_id
), owners AS (
  SELECT p.user_id,u.role,p.approved_request_id,
    (r.user_id=p.user_id AND r.status='APPROVED') IS TRUE AS valid_approval,
    ARRAY(SELECT f.id FROM public.facilities f WHERE f.owner_id=p.user_id ORDER BY f.id) AS facility_ids,
    (SELECT count(*) FROM public.bookings b WHERE b.customer_id=p.user_id) AS customer_history
  FROM public.owner_profiles p JOIN public.users u ON u.id=p.user_id
  LEFT JOIN public.owner_requests r ON r.id=p.approved_request_id
), edges(kind, record_key, parent_key) AS (
  SELECT 'court',id::text,facility_id FROM courts
  UNION ALL SELECT 'booking',id::text,court_id FROM bookings
  UNION ALL SELECT 'booking_slot',id::text,booking_id FROM slots
  UNION ALL SELECT 'court_slot_lock',l.booking_slot_id::text,l.booking_slot_id FROM public.court_slot_locks l JOIN slots s ON s.id=l.booking_slot_id
  UNION ALL SELECT 'payment_proof',p.id::text,p.booking_id FROM public.payment_proofs p JOIN bookings b ON b.id=p.booking_id
  UNION ALL SELECT 'refund',r.id::text,r.booking_id FROM public.refunds r JOIN bookings b ON b.id=r.booking_id
  UNION ALL SELECT 'review',id::text,booking_id FROM reviews
  UNION ALL SELECT 'review_image',i.id::text,i.review_id FROM public.review_images i JOIN reviews r ON r.id=i.review_id
  UNION ALL SELECT 'court_block',b.id::text,b.court_id FROM public.court_blocks b JOIN courts c ON c.id=b.court_id
  UNION ALL SELECT 'price_rule',p.id::text,p.facility_id FROM public.price_rules p JOIN candidates f ON f.id=p.facility_id
  UNION ALL SELECT 'facility_image',i.id::text,i.facility_id FROM public.facility_images i JOIN candidates f ON f.id=i.facility_id
  UNION ALL SELECT 'facility_amenity',a.facility_id||':'||a.amenity_id,a.facility_id FROM public.facility_amenities a JOIN candidates f ON f.id=a.facility_id
  UNION ALL SELECT 'favorite',v.user_id||':'||v.facility_id,v.facility_id FROM public.favorites v JOIN candidates f ON f.id=v.facility_id
  UNION ALL SELECT 'bank_account',p.facility_id::text,p.facility_id FROM public.bank_accounts p JOIN candidates f ON f.id=p.facility_id
  UNION ALL SELECT 'cancellation_policy',p.facility_id::text,p.facility_id FROM public.cancellation_policies p JOIN candidates f ON f.id=p.facility_id
  UNION ALL SELECT 'series',s.id::text,s.facility_id FROM public.booking_series s WHERE s.facility_id IN (SELECT id FROM candidates) OR s.court_id IN (SELECT id FROM courts)
  UNION ALL SELECT 'notification',n.id::text,NULL::bigint FROM public.notifications n
    WHERE n.facility_id IN (SELECT id FROM candidates) OR n.booking_id IN (SELECT id FROM bookings) OR n.review_id IN (SELECT id FROM reviews)
)
SELECT jsonb_build_object(
  'approval',false,
  'session',jsonb_build_object('database',current_database(),'read_only',current_setting('transaction_read_only')),
  'facility_candidates',(SELECT jsonb_agg(jsonb_build_object('id',c.id::text,'exists',f.id IS NOT NULL,'status',f.status,'owner_id',f.owner_id::text) ORDER BY c.id) FROM candidates c LEFT JOIN public.facilities f ON f.id=c.id),
  'facility_566',(SELECT jsonb_build_object('id',f.id::text,'status',f.status,'courts',(SELECT count(*) FROM public.courts c WHERE c.facility_id=f.id)) FROM public.facilities f WHERE f.id=566),
  'booking_candidates',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id::text,'court_id',b.court_id::text,'customer_id',b.customer_id::text,'status',b.status,'flow',b.booking_flow_version,'series_id',b.booking_series_id::text,'proof_states',ARRAY(SELECT p.status FROM public.payment_proofs p WHERE p.booking_id=b.id ORDER BY p.id),'refund_states',ARRAY(SELECT r.status FROM public.refunds r WHERE r.booking_id=b.id ORDER BY r.id)) ORDER BY b.id),'[]') FROM bookings b),
  'unscoped_booking_ids',(SELECT coalesce(jsonb_agg(b.id::text ORDER BY b.id),'[]') FROM public.bookings b WHERE NOT EXISTS (SELECT 1 FROM bookings x WHERE x.id=b.id)),
  'dependency_counts',(SELECT jsonb_object_agg(kind,n) FROM (SELECT kind,count(*) n FROM edges GROUP BY kind) counts),
  'dependencies',(SELECT coalesce(jsonb_agg(jsonb_build_object('type',kind,'key',record_key,'parent_id',parent_key::text) ORDER BY kind,record_key),'[]') FROM edges),
  'owner_review',(SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY user_id),'[]') FROM owners o),
  'account_review',(SELECT jsonb_agg(jsonb_build_object('id',u.id::text,'role',u.role,'status',u.status) ORDER BY u.id) FROM public.users u),
  'foreign_keys',(SELECT jsonb_agg(jsonb_build_object('table',conrelid::regclass::text,'name',conname,'definition',pg_get_constraintdef(oid),'validated',convalidated) ORDER BY conrelid::regclass::text,conname) FROM pg_constraint WHERE contype='f' AND (connamespace='public'::regnamespace OR confrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace))),
  'm2',(SELECT coalesce(jsonb_agg(jsonb_build_object('checksum',checksum,'finished',finished_at IS NOT NULL,'rolled_back',rolled_back_at IS NOT NULL) ORDER BY started_at),'[]') FROM public._prisma_migrations WHERE migration_name='20261015000000_booking_v2_foundation')
) AS cleanup_preflight;

ROLLBACK;
