-- Migration 001: Extensions and schema
-- Run as postgres superuser

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Session variable namespace: app.current_tenant
-- Values are UUID strings matching tenants.id
