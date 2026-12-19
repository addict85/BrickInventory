-- admin_takeovers had row security without a policy, so 0172 left it unforced. app-role.sh now gives the web
-- system role a policy `system_web` on it instead of BYPASSRLS; a table with a policy is forced like the others,
-- and the database owner passes by its own policy as there.
CREATE POLICY database_owner ON admin_takeovers TO pg_database_owner USING (true) WITH CHECK (true);
ALTER TABLE admin_takeovers FORCE ROW LEVEL SECURITY;
