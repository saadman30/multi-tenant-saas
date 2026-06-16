-- Migration 004: Row-Level Security policies
-- Tenant context: current_setting('app.current_tenant', true)
-- The 'true' means missing setting returns NULL instead of error

-- Helper: returns current tenant UUID or NULL
CREATE OR REPLACE FUNCTION app_current_tenant_id()
RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.current_tenant', true), '')::UUID;
$$ LANGUAGE sql STABLE;

-- ─── TENANTS ───────────────────────────────────────────────────────────────
-- Tenants table: app can read all tenants (for validation) but only
-- insert new tenants without tenant context (bootstrap).
-- In production you might restrict this further.

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;

CREATE POLICY tenants_select_all ON tenants
  FOR SELECT
  TO app_role, readonly_role
  USING (true);

CREATE POLICY tenants_insert_bootstrap ON tenants
  FOR INSERT
  TO app_role
  WITH CHECK (true);

-- ─── USERS ─────────────────────────────────────────────────────────────────

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

CREATE POLICY users_select_tenant ON users
  FOR SELECT
  TO app_role, readonly_role
  USING (tenant_id = app_current_tenant_id());

CREATE POLICY users_insert_tenant ON users
  FOR INSERT
  TO app_role
  WITH CHECK (tenant_id = app_current_tenant_id());

CREATE POLICY users_update_tenant ON users
  FOR UPDATE
  TO app_role
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());

CREATE POLICY users_delete_tenant ON users
  FOR DELETE
  TO app_role
  USING (tenant_id = app_current_tenant_id());

-- ─── TASKS ─────────────────────────────────────────────────────────────────

ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks FORCE ROW LEVEL SECURITY;

CREATE POLICY tasks_select_tenant ON tasks
  FOR SELECT
  TO app_role, readonly_role
  USING (tenant_id = app_current_tenant_id());

CREATE POLICY tasks_insert_tenant ON tasks
  FOR INSERT
  TO app_role
  WITH CHECK (tenant_id = app_current_tenant_id());

CREATE POLICY tasks_update_tenant ON tasks
  FOR UPDATE
  TO app_role
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());

CREATE POLICY tasks_delete_tenant ON tasks
  FOR DELETE
  TO app_role
  USING (tenant_id = app_current_tenant_id());
