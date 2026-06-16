#!/usr/bin/env bash
# Phase 3 — burst traffic to verify per-tenant rate limiting (100 req/min default).
set -euo pipefail

API_URL="${API_URL:-http://localhost:3000}"
TENANT_ID="${TENANT_ID:?export TENANT_ID (UUID) first}"

echo "Sending 150 concurrent requests — expect ~50 x 429 responses (limit=100/min burst)"
echo "Tenant: ${TENANT_ID}"
echo ""

npx --yes autocannon \
  -d 5 \
  -c 150 \
  -p 1 \
  -H "x-tenant-id=${TENANT_ID}" \
  "${API_URL}/tasks"

echo ""
echo "Check server logs for rate_limit_blocked events."
echo "For multi-pod verification, port-forward two replicas and repeat — limits stay global."
