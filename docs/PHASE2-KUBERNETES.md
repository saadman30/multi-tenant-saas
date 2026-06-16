# Phase 2: Compute Isolation & Kubernetes Orchestration

> **Goal:** Learn how production SaaS platforms isolate **compute** resources — not just data — so Tenant A cannot consume all cluster capacity and degrade service for Tenant B.

**Prerequisite:** Complete [Phase 1 — PostgreSQL RLS Multi-Tenancy](./TUTORIAL.md).

---

## Table of Contents

1. [The Problem Phase 2 Solves](#1-the-problem-phase-2-solves)
2. [Why Kubernetes Exists](#2-why-kubernetes-exists)
3. [Kubernetes Architecture](#3-kubernetes-architecture)
4. [Request Flow Through the Cluster](#4-request-flow-through-the-cluster)
5. [Local Cluster Setup (Kind vs Minikube)](#5-local-cluster-setup-kind-vs-minikube)
6. [Containerization Review](#6-containerization-review)
7. [Namespace Design](#7-namespace-design)
8. [Deployment Strategy](#8-deployment-strategy)
9. [Requests, Limits & cgroups](#9-requests-limits--cgroups)
10. [Resource Quotas & LimitRanges](#10-resource-quotas--limitranges)
11. [Horizontal Pod Autoscaler](#11-horizontal-pod-autoscaler)
12. [Network Policies](#12-network-policies)
13. [Noisy Neighbor Simulation](#13-noisy-neighbor-simulation)
14. [Observability (Prometheus & Grafana)](#14-observability-prometheus--grafana)
15. [Failure Injection Exercises](#15-failure-injection-exercises)
16. [Tenant Isolation Demonstration](#16-tenant-isolation-demonstration)
17. [Production: How Real Companies Do It](#17-production-how-real-companies-do-it)
18. [Step-by-Step Implementation Roadmap](#18-step-by-step-implementation-roadmap)

---

## 1. The Problem Phase 2 Solves

Phase 1 answered: **"Can Tenant A see Tenant B's data?"**  
Phase 2 answers: **"Can Tenant A consume all CPU/memory and starve Tenant B?"**

```
Phase 1 (Data)                    Phase 2 (Compute)
─────────────────                 ─────────────────────────
PostgreSQL RLS                    Kubernetes namespaces
SET LOCAL tenant_id               ResourceQuota per namespace
app_role (no bypass)              requests/limits per pod
Connection pool discipline        HPA, network policies
```

### Business scenario in this project

| Tier | Tenants | Model | Namespace |
|------|---------|-------|-----------|
| **Standard** | Company A, B, C | Shared pods (pooled) | `tenant-pooled` |
| **Enterprise** | MegaCorp | Dedicated pods (silo) | `tenant-megacorp` |

Both tiers share the **same PostgreSQL database** (RLS still enforces data isolation). Compute is split at the orchestration layer — mirroring how many SaaS companies operate.

### Isolation spectrum (cost vs protection)

```
Cost ───────────────────────────────────────────────▶ Isolation

Shared pods    Dedicated pods    Dedicated NS    Dedicated nodes    Dedicated cluster
(pooled)       (same NS)         (silo)          (taints)           (single-tenant)
     ▲               ▲                ▲                 ▲                    ▲
  This project   uncommon        MegaCorp tier    large enterprise     regulated / gov
  pooled tier
```

---

## 2. Why Kubernetes Exists

### Containers alone are insufficient

Docker (or any container runtime) solves **packaging** and **process isolation**:

- Consistent artifact from laptop → CI → production
- Filesystem and PID namespace isolation
- Fast start/stop

Docker does **not** solve:

| Problem | Why it matters |
|---------|----------------|
| **Scheduling** | Which machine runs which container when 50 services compete for 10 nodes? |
| **Self-healing** | Container exits — who restarts it? On which node? |
| **Scaling** | Traffic 10× — who adds replicas and load-balances? |
| **Service discovery** | Pod IP changes on restart — how do callers find it? |
| **Rolling updates** | Zero-downtime deploy without manual choreography |
| **Resource governance** | Prevent one service from starving others on the same host |
| **Multi-tenant operations** | Quotas, RBAC, network boundaries at org scale |

**Orchestration** is the control plane that continuously reconciles *desired state* (YAML manifests) with *actual state* (running containers).

### The Noisy Neighbor Problem

On a shared node, Linux processes compete for CPU, memory, disk I/O, and network bandwidth. Without limits:

1. Tenant A's traffic spike → pooled API pods consume 100% CPU
2. kubelet, CoreDNS, metrics-server on same node slow down
3. Other pods on pooled deployment queue — latency rises for Tenant B and C
4. Without namespace quotas, HPA may scale pooled pods until the **node** is exhausted
5. Enterprise pods on **different nodes/namespaces** with dedicated quotas remain healthy

Kubernetes addresses this with **requests** (scheduling guarantees), **limits** (runtime caps), **ResourceQuota** (namespace ceilings), and **HPA** (elastic scaling within quotas).

---

## 3. Kubernetes Architecture

```
┌──────────────────────────────── CONTROL PLANE ────────────────────────────────┐
│                                                                                │
│   ┌─────────────┐    ┌──────────────┐    ┌─────────────────┐                  │
│   │ API Server  │◀──▶│    etcd      │    │ Controller Mgr  │                  │
│   │ (REST)      │    │ (state store)│    │ (reconcile loop)│                  │
│   └──────┬──────┘    └──────────────┘    └────────┬────────┘                  │
│          │                                         │                           │
│          │              ┌──────────────┐           │                           │
│          └─────────────▶│  Scheduler   │◀──────────┘                           │
│                         │ (bind pods)  │                                       │
│                         └──────────────┘                                       │
└────────────────────────────────────────────────────────────────────────────────┘
           │                          │
           │ kubectl / controllers    │ assign Pod → Node
           ▼                          ▼
┌──────────────────── WORKER NODE ─────────────────────────────────────────────┐
│                                                                                │
│   ┌─────────┐   ┌─────────┐   ┌─────────┐   ┌─────────┐                         │
│   │ Kubelet │   │  Pod    │   │  Pod    │   │ kube-   │                         │
│   │         │──▶│ pooled  │   │megacorp │   │ proxy   │                         │
│   └─────────┘   │  -api   │   │  -api   │   └────┬────┘                         │
│                 └─────────┘   └─────────┘        │ Service VIP / NodePort       │
└──────────────────────────────────────────────────┼─────────────────────────────┘
                                                   ▼
                                            Client traffic
```

### Component responsibilities

| Component | Production problem it solves |
|-----------|------------------------------|
| **API Server** | Single authenticated entry point; validates and persists all cluster changes |
| **etcd** | Consistent, durable cluster state (what should be running) |
| **Scheduler** | Places pods on nodes with enough *allocatable* CPU/memory based on **requests** |
| **Controller Manager** | Runs controllers (Deployment, ReplicaSet, HPA) that fix drift — crashed pod → new pod |
| **Kubelet** | Agent on each node; starts/stops containers; reports health; enforces limits via cgroup |
| **kube-proxy** | Implements Service abstraction — stable virtual IP → dynamic pod endpoints |
| **Pod** | Smallest deployable unit; one or more containers sharing network namespace |
| **Deployment** | Declarative rolling updates for stateless apps; owns ReplicaSets |
| **Service** | Stable DNS name + load balancing across pod replicas |

---

## 4. Request Flow Through the Cluster

Example: `GET http://localhost:30080/tasks` with `x-tenant-id` (Tenant A, pooled tier)

```
 Client (k6/curl)
       │
       ▼
 NodePort :30080  ──▶  Service pooled-api (tenant-pooled)
       │                      │
       │                      ▼ kube-proxy iptables/IPVS
       │               Round-robin to ready endpoints
       │                      │
       ▼                      ▼
              Pod pooled-api-xxx (container :3000)
                      │
                      ▼ NestJS tenant middleware
                      ▼ withTenant() → PostgreSQL (platform namespace)
                      ▼ RLS filters rows (Phase 1)
```

**MegaCorp path** is identical structurally but hits `tenant-megacorp` → `megacorp-api` Service on NodePort `:30081` — separate Deployment, separate HPA, separate ResourceQuota.

---

## 5. Local Cluster Setup (Kind vs Minikube)

### Option A: Kind (recommended for this project)

| Pros | Cons |
|------|------|
| Multi-node clusters in Docker (realistic scheduling) | Runs inside Docker — nested networking quirks |
| Fast create/destroy; great for CI | No built-in LoadBalancer (use NodePort/ingress) |
| `kind load docker-image` — no registry needed | etcd/API on single control-plane container |
| Matches cloud K8s semantics closely | |

### Option B: Minikube

| Pros | Cons |
|------|------|
| Mature addon ecosystem (`minikube addons enable metrics-server`) | Single-node default — weaker noisy-neighbor demos |
| Built-in tunnel for LoadBalancer | Heavier VM/driver setup on some platforms |
| Good for beginners | Less representative of multi-node production |

### Install & create cluster (Kind)

```bash
# macOS
brew install kind kubectl helm k6

# Create cluster (1 control-plane + 2 workers)
./scripts/k8s/setup-kind.sh
```

**Expected output (abbreviated):**

```
Creating cluster "multi-tenant-saas" ...
 ✓ Ensuring node image (kindest/node:v1.32.0) 🖼
 ✓ Preparing nodes 📦 📦 📦
 ✓ Writing configuration 📜
 ✓ Starting control-plane 🕹️
 ✓ Joining worker nodes 🚜
Set kubectl context to "kind-multi-tenant-saas"

NAME                              STATUS   ROLES           AGE   VERSION
multi-tenant-saas-control-plane   Ready    control-plane   1m    v1.32.x
multi-tenant-saas-worker          Ready    <none>          1m    v1.32.x
multi-tenant-saas-worker2         Ready    <none>          1m    v1.32.x
```

### Verify cluster

```bash
kubectl cluster-info
kubectl get nodes -o wide
kubectl get pods -A
```

### Minikube alternative

```bash
minikube start --cpus=4 --memory=8192 --nodes=2
minikube addons enable metrics-server
eval $(minikube docker-env)
docker build -t multi-tenant-saas-api:latest .
# Use minikube service pooled-api -n tenant-pooled after deploy
```

---

## 6. Containerization Review

Production Dockerfile: [`Dockerfile`](../Dockerfile)

### Layer-by-layer

| Stage / Layer | Purpose |
|---------------|---------|
| `FROM node:22-alpine AS builder` | Small build image; compile TypeScript |
| `npm ci` / `npm install` | Reproducible dependency install |
| `npm run build` | Compile to `dist/` |
| `npm prune --omit=dev` | Strip devDependencies from runtime |
| `FROM node:22-alpine AS production` | Fresh image — no compiler/toolchain leakage |
| `dumb-init` | Correct PID 1 signal handling (zombie reaping) |
| `adduser nestjs` (UID 1001) | **Non-root** — matches `runAsUser` in manifests |
| `COPY --from=builder` | Only runtime artifacts — minimal attack surface |
| `HEALTHCHECK` | Local/docker health; K8s uses its own probes |
| `USER nestjs` | Process never runs as root |
| `ENTRYPOINT dumb-init` | Forwards SIGTERM for graceful shutdown |

Build and load:

```bash
docker build -t multi-tenant-saas-api:latest .
kind load docker-image multi-tenant-saas-api:latest --name multi-tenant-saas
```

---

## 7. Namespace Design

```
┌─────────────────────────────────────────────────────────────────┐
│                        Kubernetes Cluster                        │
│  ┌──────────────┐  ┌──────────────────┐  ┌───────────────────┐ │
│  │   platform   │  │  tenant-pooled   │  │ tenant-megacorp   │ │
│  │  PostgreSQL  │  │  pooled-api (×N) │  │ megacorp-api (×N) │ │
│  │  migrate job │  │  HPA 2→10        │  │  HPA 2→20         │ │
│  │              │  │  strict quota    │  │  higher quota     │ │
│  └──────┬───────┘  └────────┬─────────┘  └─────────┬─────────┘ │
│         │                   │                       │           │
│         └───────────────────┴───────────────────────┘           │
│                    NetworkPolicy: DB ingress only               │
│                    from tenant namespaces                       │
└─────────────────────────────────────────────────────────────────┘
```

### What namespaces isolate

| Boundary | Mechanism |
|----------|-----------|
| **Resource accounting** | ResourceQuota sums requests/limits per namespace |
| **RBAC** | Roles bind to namespace — `pooled-api` SA cannot read `tenant-megacorp` secrets |
| **Network** | NetworkPolicy default-deny + explicit allow lists |
| **Blast radius** | Misconfigured pooled deploy cannot delete MegaCorp resources |
| **Observability** | Labels (`tenancy=pooled` vs `tenancy=dedicated`) for dashboard filters |

Manifests: [`k8s/tenant-pooled/`](../k8s/tenant-pooled/), [`k8s/tenant-megacorp/`](../k8s/tenant-megacorp/)

---

## 8. Deployment Strategy

### Shared deployment (`pooled-api`)

- **One Deployment** serves Tenant A, B, C
- Tenant routing via `x-tenant-id` header (Phase 1 middleware)
- 2 replicas minimum; HPA scales to 10 under CPU pressure
- Smaller per-pod resources — many small tenants share efficiently

### Dedicated deployment (`megacorp-api`)

- **Separate Deployment** in `tenant-megacorp`
- Same container image — different env (`DEPLOYMENT_TIER=dedicated`, `CUSTOMER=megacorp`)
- Larger per-pod requests/limits; HPA ceiling 20
- Higher namespace ResourceQuota — contractual SLA headroom

Deploy everything:

```bash
./scripts/k8s/deploy-all.sh
curl http://localhost:30080/health   # pooled
curl http://localhost:30081/health   # megacorp
```

---

## 9. Requests, Limits & cgroups

```yaml
resources:
  requests:
    cpu: 250m      # 0.25 CPU cores — scheduling reservation
    memory: 256Mi  # guaranteed memory on node
  limits:
    cpu: 500m      # throttled beyond this (CFS quota)
    memory: 512Mi  # OOMKilled beyond this
```

### Requests — scheduler perspective

The scheduler sums **requests** across all pods on a node and only places a new pod if:

```
sum(existing pod requests) + new pod requests ≤ node allocatable
```

Without requests, the scheduler is blind — pods pile onto the same node until the kernel struggles.

### Limits — kubelet / Linux cgroups

| Resource | cgroup mechanism | Exceeding limit |
|----------|------------------|-----------------|
| **CPU** | CFS bandwidth (`cpu.max`) | Throttling — process slows, not killed |
| **Memory** | memory limit | **OOMKilled** (exit 137) — pod restart |
| **Ephemeral storage** | optional | Eviction |

### Why pooled uses 250m/256Mi requests and 500m/512Mi limits

- **Requests** keep 2 replicas schedulable on modest Kind workers while leaving room for system pods
- **Limits** cap any single replica during Tenant A spike — protects node stability
- **2:1 CPU limit/request ratio** — allows burst without permanent reservation waste

MegaCorp uses **500m/512Mi → 1 CPU/1Gi** — enterprise tier pays for guaranteed larger slice.

---

## 10. Resource Quotas & LimitRanges

### Pooled namespace (`tenant-pooled`)

[`k8s/tenant-pooled/resourcequota.yaml`](../k8s/tenant-pooled/resourcequota.yaml)

```yaml
hard:
  pods: "12"
  requests.cpu: "3"
  requests.memory: 3Gi
  limits.cpu: "6"
  limits.memory: 6Gi
```

**Why strict:** Standard tier is cost-sensitive. Quota prevents runaway HPA or misconfiguration from consuming the entire cluster.

### Enterprise namespace (`tenant-megacorp`)

```yaml
hard:
  pods: "24"
  requests.cpu: "8"
  limits.cpu: "16"
```

**Business reasoning:** MegaCorp's contract includes higher throughput and faster scale-out. Quota is a **ceiling**, not a target — it prevents infinite spend while allowing 20-replica HPA.

### LimitRange

Applies **defaults** when a pod spec omits resources — prevents "bestEffort" pods that evade quota accounting and cause noisy neighbors.

### Admission controller behavior

When you `kubectl apply` a Deployment that exceeds quota:

1. API server receives request
2. `ResourceQuota` admission plugin sums **requested** resources in namespace
3. If `hard` limit exceeded → **HTTP 403 Forbidden** — object rejected
4. No partial scheduling — nothing lands on nodes

**Try it:**

```bash
kubectl apply -f experiments/failure/quota-violation.yaml
# Error: exceeded quota: pooled-compute-quota, requested: pods=20, used: pods=2, limited: pods=12
```

---

## 11. Horizontal Pod Autoscaler

| Deployment | Min | Max | CPU target | Scale-down stabilization |
|------------|-----|-----|------------|--------------------------|
| `pooled-api` | 2 | 10 | 70% | 300s (avoid flapping) |
| `megacorp-api` | 2 | 20 | 60% | 600s (enterprise stability) |

### Prerequisites

```bash
./scripts/k8s/install-metrics-server.sh
kubectl top pods -n tenant-pooled
```

### How scaling decisions work

1. metrics-server scrapes kubelet Summary API every ~15s
2. HPA controller compares **average CPU utilization** across pods vs target
3. If above target → increases replicas (subject to ResourceQuota!)
4. `scaleUp.stabilizationWindowSeconds: 0` — fast response to spikes
5. `scaleDown` waits — prevents removing pods during brief lulls

```bash
kubectl get hpa -A -w
```

---

## 12. Network Policies

Network policies implement **default deny** with explicit allows.

**Pooled pods may:**
- Receive ingress from same namespace
- Egress DNS (kube-system) + PostgreSQL (platform:5432)

**Pooled pods may NOT:**
- Reach `megacorp-api` pods directly (no egress rule to `tenant-megacorp`)

**Verify isolation:**

```bash
# From pooled pod — should fail/timeout
kubectl exec -n tenant-pooled deploy/pooled-api -- \
  wget -qO- --timeout=3 http://megacorp-api.tenant-megacorp.svc.cluster.local/health

# MegaCorp still works via its own NodePort
curl http://localhost:30081/health
```

> **Note:** Kind uses Calico/Cilium depending on version. If policies don't enforce, install a supporting CNI. Kind 0.20+ includes default networking; for strict policy testing consider `kind create cluster` with Calico manifest.

---

## 13. Noisy Neighbor Simulation

### Setup tenant IDs

```bash
kubectl logs job/db-seed-k8s -n platform | grep '_ID='
export TENANT_A_ID=<uuid>
export MEGACORP_TENANT_ID=<uuid>
```

### k6 (recommended — dual scenario)

```bash
# Terminal 1: MegaCorp steady baseline
k6 run experiments/load-tests/k6-megacorp-baseline.js

# Terminal 2: Tenant A spike on pooled API
k6 run experiments/load-tests/k6-pooled-spike.js
```

Or use the orchestrated script:

```bash
./scripts/k8s/run-isolation-demo.sh
```

### hey

```bash
chmod +x experiments/load-tests/run-hey-spike.sh
./experiments/load-tests/run-hey-spike.sh
```

### autocannon

```bash
./experiments/load-tests/run-autocannon.sh
```

### Expected behavior

| Signal | Pooled (`tenant-pooled`) | Enterprise (`tenant-megacorp`) |
|--------|--------------------------|--------------------------------|
| CPU | Rises; HPA adds replicas (up to quota) | Stable; separate deployment |
| Latency p95 | Increases under spike | Stays near baseline |
| Pod restarts | Possible if limits hit | Unaffected |
| Node pressure | Shared workers may show high % | MegaCorp pods isolated by NS quota |

```bash
kubectl top pods -n tenant-pooled
kubectl top pods -n tenant-megacorp
kubectl get hpa -A
```

---

## 14. Observability (Prometheus & Grafana)

### Install kube-prometheus-stack

```bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update

kubectl create namespace observability

helm install kube-prometheus prometheus-community/kube-prometheus-stack \
  -n observability \
  -f k8s/observability/prometheus-values.yaml
```

Grafana: `http://localhost:30300` (admin / `changeme`)

```bash
kubectl port-forward -n observability svc/kube-prometheus-grafana 30300:80
```

### Dashboards to build / import

| Panel | Query concept | Noisy neighbor signal |
|-------|---------------|----------------------|
| CPU by namespace | `sum(rate(container_cpu_usage_seconds_total{namespace=~"tenant-.*"}[5m])) by (namespace)` | Pooled spikes; MegaCorp flat |
| Memory working set | `container_memory_working_set_bytes` | OOM risk in pooled |
| Pod count | `kube_deployment_status_replicas` | HPA scaling only in pressured NS |
| Restarts | `kube_pod_container_status_restarts_total` | OOMKilled replicas |
| Request rate | Ingress metric or app metric | Correlate tenant spike |

### Detecting noisy neighbors

1. **CPU throttling** — `container_cpu_cfs_throttled_seconds_total` rising for pooled pods
2. **HPA at max** — `pooled-api` pinned at 10 replicas while latency still high → need quota increase or dedicated tier
3. **Cross-namespace comparison** — MegaCorp p95 stable while pooled p95 degrades → compute isolation working

---

## 15. Failure Injection Exercises

### Pod crash — self-healing

```bash
kubectl get pods -n tenant-pooled
kubectl delete pod -n tenant-pooled <pooled-api-pod-name>
kubectl get pods -n tenant-pooled -w   # new pod appears; Deployment reconciles
curl http://localhost:30080/health     # still OK via Service
```

### Memory exhaustion — OOMKilled

```bash
kubectl apply -f experiments/failure/oom-demo.yaml
kubectl describe pod oom-demo -n tenant-pooled
# Last State: Terminated, Reason: OOMKilled, Exit Code: 137
```

**Why:** Container exceeded `limits.memory`. Kernel OOM killer terminates the process. If this were your API container without adequate limits, Kubernetes restarts it — potentially causing restart loops.

### CPU starvation — throttling

```bash
kubectl apply -f experiments/failure/cpu-starvation.yaml
kubectl top pod cpu-starvation-demo -n tenant-pooled
# CPU usage capped near limit; stress runs slower than requested
```

### Namespace quota violation

```bash
kubectl apply -f experiments/failure/quota-violation.yaml
# Admission rejection — deployment never created
kubectl describe resourcequota pooled-compute-quota -n tenant-pooled
```

---

## 16. Tenant Isolation Demonstration

**Prove these five statements:**

| # | Statement | How to verify |
|---|-----------|---------------|
| 1 | Tenant A traffic spike occurs | k6 `tenant_a_spike` scenario |
| 2 | Shared namespace experiences pressure | `kubectl top pods -n tenant-pooled`; rising latency |
| 3 | Resource limits protect node | Node not NotReady; system pods healthy |
| 4 | Enterprise namespace unaffected | `kubectl top pods -n tenant-megacorp` stable CPU |
| 5 | MegaCorp pods operate normally | k6 megacorp `http_req_failed < 2%`; health OK |

```bash
./scripts/k8s/run-isolation-demo.sh
```

Screenshot Grafana side-by-side: pooled CPU/latency spike vs flat megacorp panels.

---

## 17. Production: How Real Companies Do It

### Isolation models

| Model | Example companies / patterns | When |
|-------|------------------------------|------|
| **Shared pods** | Early-stage B2B SaaS, internal tools | Many small tenants; cost priority |
| **Dedicated pods, shared NS** | Rare — hard to operate | Usually avoided |
| **Dedicated namespace (silo)** | Salesforce Hyperforce, Shopify Plus | Large accounts, compliance |
| **Dedicated nodes (taints)** | AWS noisy-neighbor mitigation for large clients | Predictable performance |
| **Dedicated cluster** | GovCloud, healthcare, banking | Regulatory isolation |

### Cloud provider patterns

- **AWS:** EKS namespaces + ResourceQuota; large clients → separate accounts (Organizations)
- **GCP:** GKE Autopilot enforces pod-level resources; Anthos for multi-cluster
- **Azure:** AKS + Azure Policy for quota enforcement

### Cost vs isolation tradeoff

```
                    ┌─────────────────────────────────────┐
                    │  Revenue from tenant must justify │
                    │  incremental infra cost           │
                    └─────────────────────────────────────┘
   Shared pods ◀─── 80% of tenants, 20% revenue ───▶ Dedicated cluster
```

**Rule of thumb:** Start pooled. Move tenants to silo when SLAs, revenue, or compliance demand it — not before.

---

## 18. Step-by-Step Implementation Roadmap

| Step | Action | Command / path |
|------|--------|----------------|
| 1 | Install tooling | `brew install kind kubectl helm k6` |
| 2 | Create Kind cluster | `./scripts/k8s/setup-kind.sh` |
| 3 | Deploy platform + DB | `kubectl apply -f k8s/platform/` |
| 4 | Run migrations & seed | Jobs in `k8s/platform/db-migrate-job.yaml` |
| 5 | Deploy pooled tier | `kubectl apply -f k8s/tenant-pooled/` |
| 6 | Deploy enterprise tier | `kubectl apply -f k8s/tenant-megacorp/` |
| 7 | Install metrics-server | `./scripts/k8s/install-metrics-server.sh` |
| 8 | Verify health endpoints | `curl :30080/health` and `:30081/health` |
| 9 | Install observability | Helm `kube-prometheus-stack` |
| 10 | Run isolation demo | `./scripts/k8s/run-isolation-demo.sh` |
| 11 | Failure exercises | `experiments/failure/*.yaml` |
| 12 | Teardown | `kind delete cluster --name multi-tenant-saas` |

### Manifest index

| Deliverable | Location |
|-------------|----------|
| Kind cluster config | `k8s/kind/cluster.yaml` |
| Namespaces | `k8s/tenant-pooled/namespace.yaml`, `k8s/tenant-megacorp/namespace.yaml` |
| Deployments | `k8s/tenant-pooled/deployment.yaml`, `k8s/tenant-megacorp/deployment.yaml` |
| Services | `k8s/tenant-*/service.yaml` |
| ResourceQuota | `k8s/tenant-*/resourcequota.yaml` |
| LimitRange | `k8s/tenant-*/limitrange.yaml` |
| HPA | `k8s/tenant-*/hpa.yaml` |
| NetworkPolicy | `k8s/tenant-*/networkpolicy.yaml` |
| Load tests | `experiments/load-tests/` |
| Failure injection | `experiments/failure/` |
| Observability values | `k8s/observability/prometheus-values.yaml` |
| Production Dockerfile | `Dockerfile` |

---

## What Phase 3 Might Cover

- Ingress controllers & TLS termination
- External Secrets Operator / Vault
- PodDisruptionBudgets & topology spread
- Cluster autoscaling (Karpenter, Cluster Autoscaler)
- GitOps (Argo CD / Flux)
- Service mesh (mTLS between services)

**Phase 1 secured the data. Phase 2 secures the compute. Together they form the foundation of production multi-tenant SaaS infrastructure.**
