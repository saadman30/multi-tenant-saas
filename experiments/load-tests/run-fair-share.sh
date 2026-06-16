#!/usr/bin/env bash
# Fair-share load test: enterprise flood + small tenant single job.
# Requires: API running, worker running, RabbitMQ up, seeded tenants.
set -euo pipefail

API_URL="${API_URL:-http://localhost:3000}"
ENTERPRISE_JOBS="${ENTERPRISE_JOBS:-500}"
SMALL_TENANT_WAIT_SEC="${SMALL_TENANT_WAIT_SEC:-30}"

if [[ -z "${TENANT_A_ID:-}" || -z "${TENANT_B_ID:-}" ]]; then
  echo "Set TENANT_A_ID and TENANT_B_ID (from npm run db:seed output)"
  exit 1
fi

echo "==> Scenario A: Enterprise tenant floods ${ENTERPRISE_JOBS} export jobs"
for i in $(seq 1 "$ENTERPRISE_JOBS"); do
  curl -s -o /dev/null -X POST "${API_URL}/jobs/export" \
    -H "Content-Type: application/json" \
    -H "x-tenant-id: ${TENANT_A_ID}" \
    -d '{"format":"csv"}' &
  if (( i % 50 == 0 )); then
    wait
    echo "  queued ${i}/${ENTERPRISE_JOBS}"
  fi
done
wait

echo "==> Scenario B: Small tenant queues 1 job during flood"
START=$(date +%s%3N)
RESP=$(curl -s -X POST "${API_URL}/jobs/export" \
  -H "Content-Type: application/json" \
  -H "x-tenant-id: ${TENANT_B_ID}" \
  -d '{"format":"csv"}')
JOB_ID=$(echo "$RESP" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>console.log(JSON.parse(d).jobId))")
echo "  small tenant jobId=${JOB_ID}"

echo "==> Polling small tenant job status (max ${SMALL_TENANT_WAIT_SEC}s)"
for _ in $(seq 1 "$SMALL_TENANT_WAIT_SEC"); do
  STATUS=$(curl -s "${API_URL}/jobs/${JOB_ID}" -H "x-tenant-id: ${TENANT_B_ID}" \
    | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>console.log(JSON.parse(d).status))")
  if [[ "$STATUS" == "success" ]]; then
    END=$(date +%s%3N)
    ELAPSED=$((END - START))
    echo "PASS: small tenant job completed in ${ELAPSED}ms while enterprise queue is flooded"
    exit 0
  fi
  sleep 1
done

echo "FAIL: small tenant job not completed within ${SMALL_TENANT_WAIT_SEC}s (status=${STATUS})"
exit 1
