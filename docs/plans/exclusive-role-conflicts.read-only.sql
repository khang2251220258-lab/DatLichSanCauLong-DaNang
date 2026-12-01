-- Operator review only. Contains IDs and relationship counts, no credentials.
BEGIN READ ONLY;
SELECT u.id, u.role,
  (SELECT count(*) FROM bookings b WHERE b.customer_id = u.id) AS customer_bookings,
  (SELECT count(*) FROM facilities f WHERE f.owner_id = u.id) AS owned_facilities,
  EXISTS (SELECT 1 FROM owner_profiles p WHERE p.user_id = u.id) AS has_owner_profile
FROM users u
WHERE EXISTS (SELECT 1 FROM owner_profiles p WHERE p.user_id = u.id)
   OR EXISTS (SELECT 1 FROM facilities f WHERE f.owner_id = u.id)
ORDER BY u.id;
COMMIT;
