BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
DO $conversion$
DECLARE
  affected integer;
  credentials_before text;
  profiles_before text;
  at_time timestamptz := statement_timestamp();
BEGIN
  IF current_user <> 'phase14_local_a9cad0652819' OR current_database() <> 'postgres'
     OR replace(current_setting('data_directory'), chr(92), '/') <>
        'E:/BOOKING_REHEARSAL/booking-phase14-f71ab79f71934082bd7d905475935911/data'
     OR (SELECT count(*) FROM public._prisma_migrations) <> 13
  THEN RAISE EXCEPTION 'PHASE15_TARGET_INVALID'; END IF;

  LOCK TABLE public.users, public.owner_profiles, public.owner_requests, public.auth_sessions,
    public.bookings, public.booking_series, public.facilities IN SHARE ROW EXCLUSIVE MODE;
  IF (SELECT count(*) FROM (VALUES (298,135),(299,261),(639,262),(1071,481),(1072,482)) x(uid,rid)
      JOIN public.users u ON u.id=x.uid
      JOIN public.owner_profiles p ON p.user_id=u.id AND p.approved_request_id=x.rid
      JOIN public.owner_requests r ON r.id=x.rid AND r.user_id=u.id AND r.status='APPROVED'
      WHERE u.status='ACTIVE' AND u.role='CUSTOMER' AND p.provisioning_source='LEGACY_APPROVAL'
      AND CASE WHEN u.id IN (298,299,639) THEN u.password_hash LIKE '$argon2id$%'
               ELSE u.password_hash IS NULL END) <> 5
     OR EXISTS (SELECT FROM public.bookings WHERE customer_id IN (298,299,639,1071,1072))
     OR EXISTS (SELECT FROM public.booking_series WHERE customer_id IN (298,299,639,1071,1072))
     OR EXISTS (SELECT FROM public.facilities WHERE owner_id IN (298,299,639,1071,1072))
  THEN RAISE EXCEPTION 'PHASE15_OWNER_SCOPE_DRIFT'; END IF;

  SELECT md5(jsonb_agg(jsonb_build_array(id,password_hash,google_subject) ORDER BY id)::text)
    INTO credentials_before FROM public.users WHERE id IN (298,299,639,1071,1072);
  SELECT md5(jsonb_agg(to_jsonb(p) ORDER BY user_id)::text)
    INTO profiles_before FROM public.owner_profiles p;
  UPDATE public.users SET role='OWNER', updated_at=at_time WHERE id IN (298,299,639);
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected<>3 THEN RAISE EXCEPTION 'PHASE15_OWNER_COUNT_DRIFT'; END IF;
  UPDATE public.auth_sessions SET revoked_at=at_time, updated_at=at_time
    WHERE user_id IN (298,299,639) AND revoked_at IS NULL;

  IF EXISTS (SELECT FROM public.auth_sessions WHERE user_id IN (298,299,639) AND revoked_at IS NULL)
     OR credentials_before IS DISTINCT FROM (SELECT md5(jsonb_agg(jsonb_build_array(id,password_hash,google_subject) ORDER BY id)::text)
         FROM public.users WHERE id IN (298,299,639,1071,1072))
     OR profiles_before IS DISTINCT FROM (SELECT md5(jsonb_agg(to_jsonb(p) ORDER BY user_id)::text) FROM public.owner_profiles p)
     OR (SELECT count(*) FROM public.users WHERE id IN (297,1074) AND role='ADMIN' AND status='ACTIVE')<>2
     OR (SELECT count(*) FROM public.users WHERE role='OWNER')<>3
     OR (SELECT count(*) FROM public.users WHERE role='CUSTOMER')<>18
     OR (SELECT count(*) FROM public.users WHERE role='ADMIN')<>2
  THEN RAISE EXCEPTION 'PHASE15_OWNER_POSTCHECK_FAILED'; END IF;
END $conversion$;
COMMIT;
