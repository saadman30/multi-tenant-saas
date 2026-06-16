-- Migration 005: RLS monitoring view
-- Detect tables where RLS is disabled (production safety check)

CREATE OR REPLACE VIEW rls_status AS
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r'
  AND n.nspname = 'public'
  AND c.relname IN ('tenants', 'users', 'tasks');

GRANT SELECT ON rls_status TO app_role, readonly_role, admin_role;
