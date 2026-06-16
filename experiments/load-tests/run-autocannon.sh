#!/usr/bin/env bash
# autocannon load against pooled API — memory/connection pressure patterns.
set -euo pipefail

POOLED_URL="${POOLED_URL:-http://localhost:30080}"
TENANT_A_ID="${TENANT_A_ID:?export TENANT_A_ID first}"

npx --yes autocannon \
  -d 180 \
  -c 100 \
  -p 10 \
  -H "x-tenant-id=${TENANT_A_ID}" \
  "${POOLED_URL}/tasks"
