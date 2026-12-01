-- Review only. Apply after separately verified exclusive-role schema.
BEGIN;
LOCK TABLE owner_profiles IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM owner_profiles p LEFT JOIN owner_requests r ON r.id = p.approved_request_id
    WHERE r.id IS NULL OR r.user_id IS DISTINCT FROM p.user_id OR r.status IS DISTINCT FROM 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'Existing OwnerProfile approval provenance requires review';
  END IF;
END $$;
ALTER TABLE owner_profiles
  ALTER COLUMN approved_request_id DROP NOT NULL,
  ADD COLUMN provisioning_source varchar(20) NOT NULL DEFAULT 'LEGACY_APPROVAL',
  ADD COLUMN provisioned_by_admin_id bigint,
  ADD CONSTRAINT owner_profiles_provisioned_by_admin_id_fkey
    FOREIGN KEY (provisioned_by_admin_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT owner_profiles_provenance_check CHECK (
    (provisioning_source = 'LEGACY_APPROVAL' AND approved_request_id IS NOT NULL AND provisioned_by_admin_id IS NULL)
    OR (provisioning_source = 'ADMIN_PROVISIONED' AND approved_request_id IS NULL AND provisioned_by_admin_id IS NOT NULL)
  );
CREATE INDEX owner_profiles_provisioned_by_admin_id_idx ON owner_profiles(provisioned_by_admin_id);
CREATE FUNCTION verify_owner_profile_provenance() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
  IF NEW.provisioning_source = 'ADMIN_PROVISIONED' THEN
    PERFORM 1 FROM users WHERE id = NEW.provisioned_by_admin_id AND role = 'ADMIN' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid OwnerProfile provisioner' USING ERRCODE = '23514'; END IF;
  ELSIF NEW.provisioning_source = 'LEGACY_APPROVAL' THEN
    PERFORM 1 FROM owner_requests WHERE id = NEW.approved_request_id AND user_id = NEW.user_id AND status = 'APPROVED';
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid OwnerProfile approval' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END;
$body$;
CREATE TRIGGER owner_profiles_verify_provisioner
BEFORE INSERT OR UPDATE OF provisioning_source, provisioned_by_admin_id, approved_request_id, user_id ON owner_profiles
FOR EACH ROW EXECUTE FUNCTION verify_owner_profile_provenance();
COMMIT;
