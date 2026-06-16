-- Migration 003: Database roles (least privilege)
-- postgres     — superuser, migrations only
-- admin_role   — DDL, bypasses RLS for admin ops (NOT used by app)
-- app_role     — application runtime, subject to RLS
-- readonly_role — reporting, subject to RLS

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'admin_role') THEN
    CREATE ROLE admin_role WITH LOGIN PASSWORD 'admin_role_password' NOINHERIT;
  END IF;

  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_role') THEN
    CREATE ROLE app_role WITH LOGIN PASSWORD 'app_role_password' NOINHERIT;
  END IF;

  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'readonly_role') THEN
    CREATE ROLE readonly_role WITH LOGIN PASSWORD 'readonly_role_password' NOINHERIT;
  END IF;
END
$$;

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO admin_role, app_role, readonly_role;

-- Table privileges
GRANT SELECT, INSERT, UPDATE, DELETE ON tenants, users, tasks TO app_role;
GRANT SELECT ON tenants, users, tasks TO readonly_role;

-- Sequences (for gen_random_uuid we don't need sequence grants, but future-proof)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_role;

-- admin_role gets full control for migrations
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO admin_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO admin_role;

-- Default privileges for future objects created by postgres
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO readonly_role;
