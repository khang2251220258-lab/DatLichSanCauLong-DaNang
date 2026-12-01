-- Synthetic SQL CHECK fixtures. Runner must issue them inside a savepoint and roll it back.
-- Explicit positive IDs avoid advancing sequences with nextval. No booking or slot lock writes.
DO $fixture$
DECLARE
  checkpoint text := current_setting('phase11b.fixture_checkpoint');
  starts date := DATE '2099-08-01';
  stamp timestamptz := TIMESTAMPTZ '2099-07-01 00:00:00+00';
  admin_email constant text := 'phase10-rehearsal-20261126-admin@example.invalid';
  owner_email constant text := 'phase10-rehearsal-20261126-owner@example.invalid';
BEGIN
  IF checkpoint NOT IN ('6','9') OR EXISTS (
    SELECT 1 FROM public.users WHERE starts_with(email_normalized,'phase10-rehearsal-20261126-')
  ) THEN RAISE EXCEPTION 'PHASE11B_FIXTURE_SCOPE_INVALID'; END IF;

  INSERT INTO public.users (id,email,email_normalized,full_name,role,status,created_at,updated_at)
  VALUES
    (900000000011,'phase10-rehearsal-20261126-customer@example.invalid','phase10-rehearsal-20261126-customer@example.invalid',
     'Rehearsal customer','CUSTOMER','ACTIVE',stamp,stamp),
    (900000000012,owner_email,owner_email,
     'Rehearsal owner',CASE WHEN checkpoint='9' THEN 'OWNER' ELSE 'CUSTOMER' END,'ACTIVE',stamp,stamp),
    (900000000019,admin_email,admin_email,'Rehearsal admin','ADMIN','ACTIVE',stamp,stamp);

  IF checkpoint='6' THEN
    INSERT INTO public.owner_requests (
      id,user_id,status,applicant_name_snapshot,applicant_email_snapshot,reviewed_by,reviewed_at,created_at,updated_at
    ) VALUES (
      900000000020,900000000012,'APPROVED','Rehearsal owner',owner_email,900000000019,stamp,stamp,stamp
    );
    INSERT INTO public.owner_profiles (user_id,approved_request_id,created_at,updated_at)
    VALUES (900000000012,900000000020,stamp,stamp);
  ELSE
    INSERT INTO public.owner_profiles (user_id,provisioning_source,provisioned_by_admin_id,created_at,updated_at)
    VALUES (900000000012,'ADMIN_PROVISIONED',900000000019,stamp,stamp);
  END IF;

  INSERT INTO public.facilities (id,owner_id,name,address,district,phone,opening_time,closing_time,status,created_at,updated_at)
  VALUES (900000000013,900000000012,'Rehearsal facility','Synthetic only','Synthetic only','0000000000',
          '06:00','22:00','DRAFT',stamp,stamp);
  INSERT INTO public.courts (id,facility_id,name,status,created_at,updated_at)
  VALUES (900000000014,900000000013,'Rehearsal court','ACTIVE',stamp,stamp);

  INSERT INTO public.booking_series (
    id,customer_id,facility_id,court_id,weekday,start_time,end_time,starts_on,ends_on,occurrence_count,status,
    confirmation_expires_at,total_amount,deposit_amount,remaining_amount,bank_name_snapshot,account_number_snapshot,
    account_holder_snapshot,facility_name_snapshot,facility_address_snapshot,court_name_snapshot,created_at,updated_at,
    booking_flow_version,booking_flow_variant,create_request_id,facility_phone_snapshot
  ) VALUES
    (900000000015,900000000011,900000000013,900000000014,extract(isodow FROM starts),'08:00','08:30',starts,starts,1,
     'PENDING_CONFIRMATION',stamp+interval '30 minutes',100,30,70,'Synthetic bank','00000000','Synthetic account',
     'Rehearsal facility','Synthetic only','Rehearsal court',stamp,stamp,2,NULL,NULL,NULL),
    (900000000016,900000000011,900000000013,900000000014,extract(isodow FROM starts),'09:00','09:30',starts,starts,1,
     'PENDING_CONFIRMATION',NULL,100,30,70,NULL,NULL,NULL,'Rehearsal facility','Synthetic only','Rehearsal court',
     stamp,stamp,3,'DIRECT_OWNER_CONTACT','00000000-0000-4000-8000-000000000016','0000000000');

  IF checkpoint='9' THEN
    UPDATE public.facilities
    SET booking_terms_text='Synthetic terms only',
        booking_terms_revision='00000000-0000-4000-8000-000000000018',
        booking_terms_updated_at=stamp
    WHERE id=900000000013;
    INSERT INTO public.booking_series (
      id,customer_id,facility_id,court_id,weekday,start_time,end_time,starts_on,ends_on,occurrence_count,status,
      total_amount,facility_name_snapshot,facility_address_snapshot,court_name_snapshot,created_at,updated_at,
      booking_flow_version,booking_flow_variant,create_request_id,facility_phone_snapshot,
      booking_contract,accepted_terms_text,accepted_terms_revision
    ) VALUES (
      900000000017,900000000011,900000000013,900000000014,extract(isodow FROM starts),'10:00','10:30',starts,starts,1,
      'PENDING_CONFIRMATION',100,'Rehearsal facility','Synthetic only','Rehearsal court',stamp,stamp,
      3,'DIRECT_OWNER_CONTACT','00000000-0000-4000-8000-000000000017','0000000000','TERMS_V2',
      'Synthetic terms only','00000000-0000-4000-8000-000000000018'
    );
  END IF;
END;
$fixture$;
