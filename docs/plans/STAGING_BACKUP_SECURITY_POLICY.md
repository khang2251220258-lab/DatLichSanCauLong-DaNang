# Staging backup security policy — Phase 11C.10

Operator approved this revision in Phase 11C.10. It supersedes the role-coverage and membership conditions in the earlier backup actor evidence. The backup requires `staging_auditor` and `staging_backup`. The hosted migration coordinator requires an authenticated `staging_migrator` before migration execution. The disposable loopback rehearsal retains its separate local actor.

The backup actor must have zero outbound memberships and zero effective MEMBER, USAGE or SET paths to other roles. It may have zero incoming memberships or exactly one edge with role `staging_backup`, member `postgres`, grantor `supabase_admin`, ADMIN true, INHERIT false and SET false. Other edges, duplicate edges, changed options and malformed data block execution. ADMIN permits delegation, including a later grant of SET. The current options do not establish administrative isolation from `postgres` or `supabase_admin`.

The existing read, ownership, ACL, RLS, TLS, identity, snapshot and migration inventory requirements continue to apply. The guard also rejects effective column INSERT, UPDATE or REFERENCES, table MAINTAIN and grant options for otherwise permitted table, column, sequence, database and schema access. Missing or malformed results fail closed. Verified session-local TEMP remains the existing exception.

Metadata records observed roles and membership options, grantor, whether the exception was observed, and whether the migrator was present. The hosted restore comparator uses security metadata from the source without inventing a migrator. Portable local restore still verifies its distinct ACL and ownership remap. Full live read-only validation and separate backup approval remain necessary.

References: [PostgreSQL 17 role attributes](https://www.postgresql.org/docs/17/role-attributes.html), [Supabase administrative membership](https://supabase.com/kb/troubleshooting/cant-revoke-a-role-membership-granted-by-supabase_admin-d08922).
