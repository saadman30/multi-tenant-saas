#!/usr/bin/env bash
set -euo pipefail

echo "==> Installing metrics-server (required for HPA CPU metrics)"
kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml

echo "==> Patching metrics-server for Kind (insecure kubelet TLS)"
kubectl patch deployment metrics-server -n kube-system --type='json' -p='[
  {"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"},
  {"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-preferred-address-types=InternalIP"}
]'

kubectl rollout status deployment/metrics-server -n kube-system --timeout=120s
kubectl top nodes || true
