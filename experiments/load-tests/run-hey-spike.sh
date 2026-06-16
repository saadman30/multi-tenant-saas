#!/usr/bin/env bash
# Sustained load against pooled API for a single tenant using hey.
set -euo pipefail

POOLED_URL="${POOLED_URL:-http://localhost:30080}"
TENANT_A_ID="${TENANT_A_ID:?export TENANT_A_ID first}"

echo "Spiking ${POOLED_URL}/tasks as Tenant A (${TENANT_A_ID})"
hey -z 3m -c 50 -q 20 \
  -H "x-tenant-id: ${TENANT_A_ID}" \
  "${POOLED_URL}/tasks"
