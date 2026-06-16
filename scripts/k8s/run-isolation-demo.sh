#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

if ! command -v k6 >/dev/null 2>&1; then
  echo "Install k6: https://grafana.com/docs/k6/latest/set-up/install-k6/"
  exit 1
fi

SEED_LOGS="$(kubectl logs job/db-seed-k8s -n platform 2>/dev/null || true)"
export TENANT_A_ID="${TENANT_A_ID:-$(echo "$SEED_LOGS" | sed -n 's/TENANT_A_ID=//p' | head -1)}"
export TENANT_B_ID="${TENANT_B_ID:-$(echo "$SEED_LOGS" | sed -n 's/TENANT_B_ID=//p' | head -1)}"
export TENANT_C_ID="${TENANT_C_ID:-$(echo "$SEED_LOGS" | sed -n 's/TENANT_C_ID=//p' | head -1)}"
export MEGACORP_TENANT_ID="${MEGACORP_TENANT_ID:-$(echo "$SEED_LOGS" | sed -n 's/MEGACORP_TENANT_ID=//p' | head -1)}"

export POOLED_URL="${POOLED_URL:-http://localhost:30080}"
export MEGACORP_URL="${MEGACORP_URL:-http://localhost:30081}"

echo "Tenant A:     ${TENANT_A_ID}"
echo "MegaCorp:     ${MEGACORP_TENANT_ID}"
echo "Pooled URL:   ${POOLED_URL}"
echo "MegaCorp URL: ${MEGACORP_URL}"
echo ""
echo "Open two terminals:"
echo "  1) k6 run ${ROOT_DIR}/experiments/load-tests/k6-megacorp-baseline.js"
echo "  2) k6 run ${ROOT_DIR}/experiments/load-tests/k6-pooled-spike.js"
echo ""
echo "Watch in parallel:"
echo "  kubectl get hpa -A -w"
echo "  kubectl top pods -n tenant-pooled"
echo "  kubectl top pods -n tenant-megacorp"
echo ""
read -r -p "Press enter to start MegaCorp baseline load in background..."

k6 run "${ROOT_DIR}/experiments/load-tests/k6-megacorp-baseline.js" &
MEGA_PID=$!
sleep 5

echo "Starting Tenant A spike on pooled API..."
k6 run "${ROOT_DIR}/experiments/load-tests/k6-pooled-spike.js"

wait "${MEGA_PID}" || true
echo "Demo complete. Compare p95 latency and CPU in Grafana."
