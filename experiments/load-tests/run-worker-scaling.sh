#!/usr/bin/env bash
# Worker scaling smoke test — queue jobs then check worker metrics throughput.
set -euo pipefail

API_URL="${API_URL:-http://localhost:3000}"
WORKER_METRICS_URL="${WORKER_METRICS_URL:-http://localhost:9090}"
JOBS="${JOBS:-200}"

if [[ -z "${TENANT_A_ID:-}" ]]; then
  echo "Set TENANT_A_ID"
  exit 1
fi

echo "==> Queue ${JOBS} jobs"
for i in $(seq 1 "$JOBS"); do
  curl -s -o /dev/null -X POST "${API_URL}/jobs/report" \
    -H "Content-Type: application/json" \
    -H "x-tenant-id: ${TENANT_A_ID}" \
    -d '{"reportType":"summary"}' &
  if (( i % 25 == 0 )); then wait; fi
done
wait

echo "==> Worker metrics snapshot"
curl -s "${WORKER_METRICS_URL}/metrics" | grep -E 'jobs_(processed|succeeded)_total' || true

echo "Done. Scale workers with: kubectl scale deployment/pooled-worker -n tenant-pooled --replicas=5"
