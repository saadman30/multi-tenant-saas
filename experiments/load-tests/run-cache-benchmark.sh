#!/usr/bin/env bash
# Phase 3 — compare GET /tasks with cache disabled vs enabled.
set -euo pipefail

API_URL="${API_URL:-http://localhost:3000}"
TENANT_ID="${TENANT_ID:?export TENANT_ID (UUID) first}"
DURATION="${DURATION:-30}"
CONNECTIONS="${CONNECTIONS:-50}"

echo "=== Scenario 1: No cache (CACHE_TASKS_ENABLED=false) ==="
echo "Restart the API with CACHE_TASKS_ENABLED=false, then press Enter..."
read -r _

npx --yes autocannon \
  -d "${DURATION}" \
  -c "${CONNECTIONS}" \
  -H "x-tenant-id=${TENANT_ID}" \
  "${API_URL}/tasks"

echo ""
echo "=== Scenario 2: With cache (CACHE_TASKS_ENABLED=true) ==="
echo "Restart the API with CACHE_TASKS_ENABLED=true, then press Enter..."
read -r _

npx --yes autocannon \
  -d "${DURATION}" \
  -c "${CONNECTIONS}" \
  -H "x-tenant-id=${TENANT_ID}" \
  "${API_URL}/tasks"

echo ""
echo "Compare req/sec and latency — cache hits should reduce PostgreSQL load."
