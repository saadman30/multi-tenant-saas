-- Migration 006: Background jobs for async processing lifecycle tracking

CREATE TABLE IF NOT EXISTS background_jobs (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type          TEXT NOT NULL CHECK (type IN ('export', 'email', 'report')),
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'processing', 'success', 'failed', 'retry', 'dlq')),
  payload       JSONB NOT NULL DEFAULT '{}',
  priority      INT NOT NULL DEFAULT 0,
  retry_count   INT NOT NULL DEFAULT 0,
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at    TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_background_jobs_tenant_id ON background_jobs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_background_jobs_status ON background_jobs(status);
CREATE INDEX IF NOT EXISTS idx_background_jobs_tenant_status ON background_jobs(tenant_id, status);

DROP TRIGGER IF EXISTS background_jobs_updated_at ON background_jobs;
CREATE TRIGGER background_jobs_updated_at
  BEFORE UPDATE ON background_jobs
  FOR EACH ROW
  EXECUTE PROCEDURE set_updated_at();

-- ─── RLS ─────────────────────────────────────────────────────────────────────

ALTER TABLE background_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE background_jobs FORCE ROW LEVEL SECURITY;

CREATE POLICY background_jobs_select_tenant ON background_jobs
  FOR SELECT
  TO app_role, readonly_role
  USING (tenant_id = app_current_tenant_id());

CREATE POLICY background_jobs_insert_tenant ON background_jobs
  FOR INSERT
  TO app_role
  WITH CHECK (tenant_id = app_current_tenant_id());

CREATE POLICY background_jobs_update_tenant ON background_jobs
  FOR UPDATE
  TO app_role
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());

CREATE POLICY background_jobs_delete_tenant ON background_jobs
  FOR DELETE
  TO app_role
  USING (tenant_id = app_current_tenant_id());
