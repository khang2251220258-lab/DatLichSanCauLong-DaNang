-- Review-only candidate, outside Prisma migrations. No account reassignment.
BEGIN;
ALTER TABLE users DROP CONSTRAINT m02_users_role_check;
ALTER TABLE users ADD CONSTRAINT m02_users_role_check CHECK (role IN ('CUSTOMER','OWNER','ADMIN'));
COMMIT;
