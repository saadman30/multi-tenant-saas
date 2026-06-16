#!/usr/bin/env bash
set -euo pipefail

CLUSTER_NAME="${CLUSTER_NAME:-multi-tenant-saas}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

echo "==> Creating Kind cluster: ${CLUSTER_NAME}"
kind create cluster --name "${CLUSTER_NAME}" --config "${ROOT_DIR}/k8s/kind/cluster.yaml"

echo "==> Cluster nodes"
kubectl get nodes -o wide

echo "==> Building API image"
docker build -t multi-tenant-saas-api:latest "${ROOT_DIR}"

echo "==> Loading image into Kind"
kind load docker-image multi-tenant-saas-api:latest --name "${CLUSTER_NAME}"

echo "Kind cluster ready."
echo "Next: ${ROOT_DIR}/scripts/k8s/deploy-all.sh"
