#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

apply_dir() {
  echo "==> kubectl apply -f $1"
  kubectl apply -f "$1"
}

echo "==> Platform (PostgreSQL)"
apply_dir "${ROOT_DIR}/k8s/platform/namespace.yaml"
apply_dir "${ROOT_DIR}/k8s/platform/postgres-secret.yaml"
apply_dir "${ROOT_DIR}/k8s/platform/postgres-service.yaml"
apply_dir "${ROOT_DIR}/k8s/platform/postgres-statefulset.yaml"
apply_dir "${ROOT_DIR}/k8s/platform/networkpolicy-postgres.yaml"

echo "==> Platform (RabbitMQ)"
apply_dir "${ROOT_DIR}/k8s/platform/rabbitmq-secret.yaml"
apply_dir "${ROOT_DIR}/k8s/platform/rabbitmq-statefulset.yaml"
kubectl rollout status statefulset/rabbitmq -n platform --timeout=180s

echo "==> Waiting for postgres"
kubectl rollout status statefulset/postgres -n platform --timeout=180s

echo "==> Database migrate"
kubectl delete job db-migrate db-seed-k8s -n platform --ignore-not-found
apply_dir "${ROOT_DIR}/k8s/platform/db-migrate-job.yaml"
kubectl wait --for=condition=complete job/db-migrate -n platform --timeout=180s
kubectl logs job/db-migrate -n platform

echo "==> Database seed (Tenant A/B/C + MegaCorp)"
apply_dir "${ROOT_DIR}/k8s/platform/db-seed-job.yaml"
kubectl wait --for=condition=complete job/db-seed-k8s -n platform --timeout=120s
kubectl logs job/db-seed-k8s -n platform

echo "==> Pooled tenant namespace"
apply_dir "${ROOT_DIR}/k8s/tenant-pooled"
kubectl rollout status deployment/pooled-api -n tenant-pooled --timeout=180s
kubectl rollout status deployment/pooled-worker -n tenant-pooled --timeout=180s

echo "==> Enterprise tenant namespace"
apply_dir "${ROOT_DIR}/k8s/tenant-megacorp"
kubectl rollout status deployment/megacorp-api -n tenant-megacorp --timeout=180s

echo ""
echo "Deployments ready."
echo "Pooled API:    http://localhost:30080/health"
echo "MegaCorp API:  http://localhost:30081/health"
echo ""
echo "Tenant IDs from seed job:"
kubectl logs job/db-seed-k8s -n platform | grep '_ID='
