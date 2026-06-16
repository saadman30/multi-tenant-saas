# Phase 4: Event-Driven Fair-Share Processing with RabbitMQ

> **Goal:** Offload long-running work from HTTP requests into a durable, horizontally scalable job system where no tenant can monopolize worker capacity.

**Prerequisites:**
- [Phase 1 — PostgreSQL RLS Multi-Tenancy](./TUTORIAL.md)
- [Phase 2 — Kubernetes Compute Isolation](./PHASE2-KUBERNETES.md)
- [Phase 3 — Redis Caching & Rate Limiting](./PHASE3-REDIS.md)

---

## Table of Contents

1. [The Problem Phase 4 Solves](#1-the-problem-phase-4-solves)
2. [Architecture Overview](#2-architecture-overview)
3. [Messaging Topology](#3-messaging-topology)
4. [Job Data Contract](#4-job-data-contract)
5. [Local Setup](#5-local-setup)
6. [Producer (NestJS API)](#6-producer-nestjs-api)
7. [Tenant-Partitioned Queues](#7-tenant-partitioned-queues)
8. [Worker Service](#8-worker-service)
9. [Fair-Share Scheduling](#9-fair-share-scheduling)
10. [Job Lifecycle, Retry & DLQ](#10-job-lifecycle-retry--dlq)
11. [Kubernetes Worker Deployment](#11-kubernetes-worker-deployment)
12. [Backpressure & Failure Scenarios](#12-backpressure--failure-scenarios)
13. [Observability](#13-observability)
14. [Load Testing](#14-load-testing)
15. [Configuration Reference](#15-configuration-reference)
16. [File Map](#16-file-map)
17. [Exercises](#17-exercises)

---

## 1. The Problem Phase 4 Solves

Phase 1 answered: **"Can Tenant A see Tenant B's data?"**  
Phase 2 answered: **"Can Tenant A starve Tenant B's compute?"**  
Phase 3 answered: **"Can we serve reads fast and rate-limit abuse?"**  
Phase 4 answers: **"Can long-running work run async without one tenant blocking everyone else?"**

```
Phase 1 (Data)     Phase 2 (Compute)    Phase 3 (Cache)       Phase 4 (Async Jobs)
──────────────     ─────────────────    ───────────────       ────────────────────
PostgreSQL RLS     K8s namespaces       Redis cache-aside     RabbitMQ topic exchange
withTenant()       ResourceQuota          Token bucket          Per-tenant queues
                   HPA                    Multi-pod state       Fair-share scheduler
```

### Without async job processing

| Problem | Symptom |
|---------|---------|
| Export runs inside HTTP request | Timeouts, poor UX, API thread starvation |
| Single shared FIFO queue | MegaCorp's 1M jobs block SmallTenant's 1 job |
| No retry/DLQ | Poison messages loop forever or disappear |
| Worker crash mid-job | Lost work, inconsistent state |

### With RabbitMQ + fair-share (this phase)

| Capability | Benefit |
|------------|---------|
| Topic exchange + tenant queues | Isolation at the queue level |
| Weighted round-robin scheduler | Small tenants never starved |
| Confirm publish + persistent messages | Broker-backed durability |
| Retry with exponential backoff + DLQ | Fault tolerance for poison messages |
| Stateless worker pods | Horizontal scale without duplicate processing |

---

## 2. Architecture Overview

```
Client
  → NestJS API (producer)
    → jobs.exchange (topic)
      → queue.{tenantId} (per-tenant)
        → Worker Pool (K8s, fair-share scheduler)
          → PostgreSQL (withTenant) / external systems
```

### Component separation

| Role | Process | Responsibility |
|------|---------|----------------|
| **Producer** | `npm run start:dev` | Accept HTTP, persist job row, publish to RabbitMQ |
| **Broker** | RabbitMQ | Route, buffer, ack/nack, DLQ |
| **Consumer** | `npm run start:worker` | Fair-share consume, process, update job status |

Workers are **stateless** — the broker is the source of truth. Unacked messages are requeued when a pod crashes.

---

## 3. Messaging Topology

### Exchanges

| Name | Type | Purpose |
|------|------|---------|
| `jobs.exchange` | topic | Route jobs by tenant + type |
| `jobs.dlq.exchange` | topic | Dead-letter routing |

### Routing key format

```
tenant.{tenantId}.job.{jobType}
```

Examples:
- `tenant.<uuid-a>.job.export`
- `tenant.<uuid-b>.job.email`

### Queues

| Queue | Binding | Purpose |
|-------|---------|---------|
| `queue.{tenantId}` | `tenant.{tenantId}.job.*` | Per-tenant partition (fair-share unit) |
| `jobs.dlq.queue` | `jobs.dlq.exchange` / `dlq` | Inspectable poison messages |

---

## 4. Job Data Contract

```typescript
type JobMessage = {
  id: string;           // UUID — idempotency key
  tenantId: string;     // REQUIRED
  type: string;         // export | email | report
  payload: any;         // JSON-safe
  priority?: number;
  createdAt: number;
};
```

Rules:
- `tenantId` is mandatory in every message
- Handlers check `background_jobs.status === 'success'` before re-processing (idempotent)
- Workers call `withTenant(tenantId)` — no HTTP middleware in consumers

---

## 5. Local Setup

```bash
# Start all infrastructure
docker compose up -d

# Verify RabbitMQ UI: http://localhost:15672 (guest/guest)

# Migrate (includes background_jobs table)
npm run db:migrate
npm run db:seed

# Terminal 1 — API (producer)
npm run start:dev

# Terminal 2 — Worker (consumer)
npm run start:worker
```

### Enqueue a job

```bash
export TENANT_ID=<from seed output>

curl -X POST http://localhost:3000/jobs/export \
  -H "x-tenant-id: $TENANT_ID" \
  -H "Content-Type: application/json" \
  -d '{"format":"csv"}'

# Response: {"status":"queued","jobId":"<uuid>"}

curl http://localhost:3000/jobs/<jobId> -H "x-tenant-id: $TENANT_ID"
```

---

## 6. Producer (NestJS API)

### Flow: `POST /jobs/export`

```
HTTP Request (x-tenant-id)
  → JobsController
  → JobsService.enqueue()
       1. INSERT background_jobs (status=pending)
       2. JobPublisher.publish()
            → ensureTenantQueue(tenantId)
            → check queue depth (backpressure)
            → publish to jobs.exchange (persistent + confirm ack)
  → Return { status: "queued", jobId }
```

### Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/jobs/export` | Queue data export job |
| POST | `/jobs/email` | Queue email notification |
| POST | `/jobs/report` | Queue analytics report |
| GET | `/jobs/:id` | Poll job status |

### RabbitMQ service behavior

- Connection management with reconnect on broker disconnect
- Confirm channel for publish acknowledgements
- Graceful degradation: publish retries with delay; `/health` reports broker status

---

## 7. Tenant-Partitioned Queues

**Do not use a single FIFO queue** for multi-tenant fairness.

Each tenant gets `queue.{tenantId}` bound to `jobs.exchange`:

```
jobs.exchange
  ├─ tenant.A.job.* → queue.A
  ├─ tenant.B.job.* → queue.B
  └─ tenant.C.job.* → queue.C
```

Why this matters:
- Prevents queue domination by one tenant's volume
- Enables per-tenant depth monitoring in RabbitMQ UI
- Fair-share scheduler operates on tenant buffers, not one global queue

Queues are created lazily on first publish via `ensureTenantQueue()`.

---

## 8. Worker Service

```
src/worker/
  worker.main.ts          # Separate NestJS bootstrap (port 9090)
  worker.module.ts
  consumer.ts             # Per-tenant RabbitMQ consumers
  job.handler.ts          # Route by type, withTenant() for DB work
  schedulers/
    fair-share.scheduler.ts
  worker-metrics.controller.ts
```

### RabbitMQ ACK behavior

| Event | Behavior |
|-------|----------|
| Job succeeds | `channel.ack(msg)` — message removed from queue |
| Job fails (retries left) | Republish with incremented `x-retry-count`, then `ack` original |
| Job fails (exhausted) | Publish to DLQ, `ack` original |
| Worker crash mid-job | Message **not acked** → RabbitMQ requeues to tenant queue |

Multiple worker pods share consumption — RabbitMQ delivers each message to **one** consumer only.

---

## 9. Fair-Share Scheduling

### Problem

Without fairness, a tenant flooding 1,000,000 jobs monopolizes all workers. A small tenant queuing 1 job during the spike waits indefinitely.

### Solution: Weighted Round-Robin

```
Map<tenantId, JobBuffer>

Round: tenantA → tenantB → tenantC → tenantA → ...
```

Each tenant queue consumer pushes messages into the scheduler buffer. The scheduler processes **one job per tenant turn** before moving to the next.

### Optional weighted fairness

```bash
# MegaCorp gets 5 slots per round, small tenant gets 1
TENANT_WEIGHTS=<megacorp-uuid>:5,<small-uuid>:1
```

---

## 10. Job Lifecycle, Retry & DLQ

```
PENDING → PROCESSING → SUCCESS
                 ↓
              FAILED → RETRY (≤3) → DLQ
```

| State | Where set |
|-------|-----------|
| `pending` | API on enqueue |
| `processing` | Worker on start |
| `success` | Worker on completion |
| `retry` | Worker before republish |
| `dlq` | Worker after max retries |

Retry: exponential backoff (`1s → 2s → 4s`), max 3 attempts (configurable).

DLQ messages are visible in RabbitMQ UI under `jobs.dlq.queue`.

---

## 11. Kubernetes Worker Deployment

```bash
./scripts/k8s/deploy-all.sh   # Now deploys RabbitMQ + pooled-worker
```

| Resource | Namespace | Replicas |
|----------|-----------|----------|
| `rabbitmq` StatefulSet | `platform` | 1 |
| `pooled-api` Deployment | `tenant-pooled` | 2 (HPA → 10) |
| `pooled-worker` Deployment | `tenant-pooled` | 2 (HPA → 10) |

Worker pods run the same image with:
```yaml
command: ["node", "dist/worker/worker.main.js"]
```

Scale workers independently of API:
```bash
kubectl scale deployment/pooled-worker -n tenant-pooled --replicas=5
```

---

## 12. Backpressure & Failure Scenarios

### Backpressure

Before publish, API checks tenant queue depth. If `depth >= RABBITMQ_MAX_QUEUE_DEPTH`, returns `503 Service Unavailable` — protects API latency from unbounded enqueue.

### Scenario 1: Broker down

- API publish fails → retries with delay → `/health` shows `rabbitmq.ok: false`
- Clients receive 503 after retry exhaustion

### Scenario 2: Worker crash mid-job

- Message not acked → RabbitMQ redelivers to another worker
- Idempotency check prevents duplicate side effects if already `success`

### Scenario 3: Tenant flood attack

- Enterprise queue grows, but fair-share scheduler still processes small tenant buffers each round
- Rate limiting (Phase 3) also applies to enqueue endpoints

### Scenario 4: Poison message

- Handler throws repeatedly → retry with backoff → after 3 failures → DLQ
- Inspect in RabbitMQ UI at `jobs.dlq.queue`

---

## 13. Observability

### Structured logs (JSON)

Every job log includes `tenantId`, `jobId`, `type`, `retryCount`, `latencyMs`.

### Prometheus metrics

| Endpoint | Metrics |
|----------|---------|
| API `GET /health/metrics` | `jobs_published_total`, `jobs_backpressure_rejections_total` |
| Worker `GET /metrics` | `jobs_processed_total`, `jobs_queue_depth{tenant_id}`, `jobs_dlq_total`, latency p50/p99 |

Scrape annotations on worker pods for Prometheus/Grafana (see `k8s/observability/`).

---

## 14. Load Testing

### Scenario A + B: Fair-share (no starvation)

```bash
export TENANT_A_ID=<enterprise-tenant-uuid>
export TENANT_B_ID=<small-tenant-uuid>
npm run load:fair-share
```

Floods Tenant A with 500 export jobs, then queues 1 job for Tenant B. **Pass** if Tenant B completes within 30s.

### Scenario C: Worker scaling

```bash
export TENANT_A_ID=<uuid>
bash experiments/load-tests/run-worker-scaling.sh
# Scale workers and re-run; observe jobs_processed_total increase
```

---

## 15. Configuration Reference

| Variable | Default | Description |
|----------|---------|-------------|
| `RABBITMQ_URL` | `amqp://guest:guest@localhost:5672` | Broker connection |
| `RABBITMQ_MAX_QUEUE_DEPTH` | `10000` | Backpressure threshold per tenant |
| `RABBITMQ_PREFETCH_COUNT` | `1` | Consumer prefetch |
| `JOB_MAX_RETRIES` | `3` | Max retry attempts |
| `JOB_RETRY_BASE_DELAY_MS` | `1000` | Exponential backoff base |
| `JOB_DEFAULT_TENANT_WEIGHT` | `1` | Fair-share default weight |
| `TENANT_WEIGHTS` | — | `uuid:weight,...` for weighted fairness |
| `WORKER_METRICS_PORT` | `9090` | Worker HTTP metrics port |

---

## 16. File Map

```
src/
├── messaging/
│   ├── rabbitmq.module.ts
│   ├── rabbitmq.service.ts       # Connection, reconnect, confirm channel
│   ├── queue-setup.service.ts    # Exchanges, DLQ, tenant queues
│   ├── job.publisher.ts          # Publish with ack + backpressure
│   ├── job-metrics.service.ts    # Prometheus counters
│   ├── job.types.ts
│   └── rabbitmq.constants.ts
├── modules/jobs/
│   ├── jobs.module.ts
│   ├── jobs.controller.ts
│   └── jobs.service.ts
├── worker/
│   ├── worker.main.ts
│   ├── worker.module.ts
│   ├── consumer.ts
│   ├── job.handler.ts
│   └── schedulers/fair-share.scheduler.ts
└── database/sql/006_background_jobs.sql

k8s/
├── platform/rabbitmq-statefulset.yaml
└── tenant-pooled/worker-deployment.yaml
    worker-hpa.yaml

experiments/load-tests/
├── run-fair-share.sh
└── run-worker-scaling.sh
```

---

## 17. Exercises

1. Add a `webhook` job type that POSTs to a tenant-configured URL on completion.
2. Implement priority queues: higher `priority` jobs processed first within a tenant's fair-share turn.
3. Add a Grafana dashboard JSON for `jobs_queue_depth` per tenant.
4. Wire Redis to track per-tenant in-flight job counts as a second fairness signal.
5. Demonstrate DLQ replay: consume from `jobs.dlq.queue` and republish after fixing a bug.

---

*Built for learning. Flood one tenant, watch the fair-share scheduler, inspect queues in the RabbitMQ UI, and read worker logs with `tenantId` on every line.*
