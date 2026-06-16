# Phase 3: Redis Caching & Distributed Rate Limiting

> **Goal:** Add a shared Redis layer for high-performance caching and per-tenant distributed rate limiting — without breaking the tenant isolation guarantees from Phase 1.

**Prerequisites:**
- [Phase 1 — PostgreSQL RLS Multi-Tenancy](./TUTORIAL.md)
- [Phase 2 — Kubernetes Compute Isolation](./PHASE2-KUBERNETES.md)

---

## Table of Contents

1. [The Problem Phase 3 Solves](#1-the-problem-phase-3-solves)
2. [Architecture Overview](#2-architecture-overview)
3. [Tenant-Safe Key Design](#3-tenant-safe-key-design)
4. [Local Setup](#4-local-setup)
5. [Redis Module](#5-redis-module)
6. [Cache-Aside Pattern (GET /tasks)](#6-cache-aside-pattern-get-tasks)
7. [Cache Invalidation](#7-cache-invalidation)
8. [Distributed Rate Limiting](#8-distributed-rate-limiting)
9. [Multi-Pod Kubernetes Safety](#9-multi-pod-kubernetes-safety)
10. [Failure Handling](#10-failure-handling)
11. [Observability](#11-observability)
12. [Load Testing](#12-load-testing)
13. [Configuration Reference](#13-configuration-reference)
14. [File Map](#14-file-map)
15. [Exercises](#15-exercises)

---

## 1. The Problem Phase 3 Solves

Phase 1 answered: **"Can Tenant A see Tenant B's data?"**  
Phase 2 answered: **"Can Tenant A starve Tenant B's compute?"**  
Phase 3 answers: **"Can we serve reads fast and protect the API from abuse — across multiple pods?"**

```
Phase 1 (Data)           Phase 2 (Compute)         Phase 3 (Performance + Protection)
────────────────         ─────────────────         ──────────────────────────────────
PostgreSQL RLS           K8s namespaces            Redis cache-aside
SET LOCAL tenant_id      ResourceQuota             Per-tenant token bucket
app_role                 HPA / network policies    Shared state across pods
```

### Without Redis

| Problem | Symptom |
|---------|---------|
| Every `GET /tasks` hits PostgreSQL | High DB CPU, slow p99 latency under read load |
| In-memory rate limiter per pod | 3 pods × 100 req/min = 300 req/min effective limit |
| No shared cache | Cold pods after scale-up hammer the database |

### With Redis (this phase)

| Capability | Benefit |
|------------|---------|
| Cache-aside on `GET /tasks` | Repeat reads served from memory (~sub-ms) |
| Tenant-prefixed keys | No cross-tenant cache leakage |
| Lua token bucket in Redis | One global limit per tenant across all pods |
| Configurable fail-open/closed | Learning vs production trade-off when Redis is down |

---

## 2. Architecture Overview

```
                    ┌─────────────────────────────────────────┐
                    │           Kubernetes Cluster            │
                    │  ┌─────────┐ ┌─────────┐ ┌─────────┐   │
  Client ──────────▶│  │  Pod 1  │ │  Pod 2  │ │  Pod 3  │   │
  x-tenant-id       │  └────┬────┘ └────┬────┘ └────┬────┘   │
                    │       │           │           │         │
                    │       └───────────┼───────────┘         │
                    │                   │                     │
                    └───────────────────┼─────────────────────┘
                                        │
                          ┌─────────────┴─────────────┐
                          │                           │
                    ┌─────▼─────┐             ┌───────▼───────┐
                    │   Redis   │             │  PostgreSQL   │
                    │  (shared) │             │  (RLS, Phase1)│
                    └───────────┘             └───────────────┘
```

### Request flow (tenant-scoped routes)

```
HTTP Request
  → requestContextMiddleware   (requestId)
  → TenantMiddleware           (validate x-tenant-id, set req.ctx.tenantId)
  → RateLimitMiddleware        (token bucket via Redis Lua script)
  → Controller → Service
       ├─ Cache HIT  → return from Redis
       └─ Cache MISS → PostgreSQL (withTenant) → SET Redis with TTL
```

---

## 3. Tenant-Safe Key Design

**Rule:** Every Redis key MUST include the tenant identifier. No exceptions for application data.

### Standard format

```
{tenantId}:{resource}:{identifier}
```

| Key | Purpose |
|-----|---------|
| `{tenantId}:tasks:list` | Cached result of `GET /tasks` |
| `{tenantId}:user:123` | Example per-entity cache (future) |

### Rate limit namespace (operational exception)

Rate limit keys use a dedicated prefix for monitoring and SCAN patterns:

```
rate_limit:{tenantId}
```

### Enforcement

All keys go through helpers in `src/redis/redis-key.util.ts`:

```typescript
buildRedisKey(tenantId, 'tasks', 'list')  // → "uuid:tasks:list"
buildRateLimitKey(tenantId)               // → "rate_limit:uuid"
```

**Never** construct raw key strings inline in services or middleware.

---

## 4. Local Setup

### Start infrastructure

```bash
docker compose up -d
```

`docker-compose.yml` now includes:

| Service | Port | Notes |
|---------|------|-------|
| `postgres` | 5432 | Phase 1 database |
| `redis` | 6379 | AOF persistence enabled |

### Install dependencies

```bash
npm install
```

### Environment

Copy and extend `.env.example`:

```bash
cp .env.example .env
```

Key Phase 3 variables:

```env
REDIS_HOST=localhost
REDIS_PORT=6379
CACHE_TASKS_ENABLED=true
CACHE_TASKS_TTL_SECONDS=90
RATE_LIMIT_CAPACITY=100
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_FAIL_MODE=open
```

### Run

```bash
npm run db:migrate
npm run start:dev
```

### Verify

```bash
curl http://localhost:3000/health
```

Expected `redis.ok: true` when Redis is reachable.

---

## 5. Redis Module

**Location:** `src/redis/`

| File | Responsibility |
|------|----------------|
| `redis.module.ts` | Global NestJS module (singleton client) |
| `redis.service.ts` | Connection lifecycle, get/set/del/eval |
| `redis-key.util.ts` | Tenant-safe key builders |

### Design decisions

| Practice | Implementation |
|----------|----------------|
| Singleton client | One `ioredis` instance per process — TCP connection reuse |
| Lazy connect | `lazyConnect: true` + explicit `connect()` in `onModuleInit` |
| Exponential backoff | `retryStrategy` caps at 5s, stops after 10 attempts |
| Graceful shutdown | `quit()` in `onModuleDestroy` |
| Atomic rate limiting | `EVAL` with Lua script (no race between pods) |

---

## 6. Cache-Aside Pattern (GET /tasks)

**Implementation:** `src/modules/tasks/tasks.service.ts` → `findAll()`

```
1. buildRedisKey(tenantId, 'tasks', 'list')
2. redis.get(key)
3. HIT  → JSON.parse → return (no DB call)
4. MISS → db.withTenant() → SELECT from tasks
5. redis.set(key, JSON.stringify(rows), TTL)
6. return rows
```

### Storage rules

- Always `JSON.stringify` / `JSON.parse`
- Always set TTL (`CACHE_TASKS_TTL_SECONDS`, default 90s)
- Always tenant-prefixed keys
- Cache failures are logged and bypassed — requests still succeed via PostgreSQL

### Disable cache (load test baseline)

```env
CACHE_TASKS_ENABLED=false
```

---

## 7. Cache Invalidation

Mutations invalidate the list cache for the affected tenant only:

| Endpoint | Invalidates |
|----------|-------------|
| `POST /tasks` | `{tenantId}:tasks:list` |
| `PATCH /tasks/:id` | `{tenantId}:tasks:list` |
| `DELETE /tasks/:id` | `{tenantId}:tasks:list` |

`findOne` is not cached in this phase — list invalidation is sufficient for the demo API.

### Log events

| Event | When |
|-------|------|
| `cache_hit` | Redis returned data |
| `cache_miss` | Key not found |
| `cache_set` | Data written with TTL |
| `cache_invalidate` | Key deleted after mutation |

---

## 8. Distributed Rate Limiting

**Implementation:** `src/rate-limit/rate-limit.service.ts` + `src/middleware/rate-limit.middleware.ts`

### Token bucket parameters (defaults)

| Parameter | Value |
|-----------|-------|
| Capacity | 100 tokens |
| Window | 60 seconds |
| Consumption | 1 token per request |

### Lua script (atomic)

The script runs entirely inside Redis:

1. Read current tokens + last refill timestamp
2. Refill based on elapsed time
3. Consume token if available
4. Persist state + TTL
5. Return `[allowed, remaining]`

### Middleware behavior

| Condition | Response |
|-----------|----------|
| Allowed | `next()` + `X-RateLimit-Remaining` header |
| Blocked | `429` with `{ "error": "RATE_LIMIT_EXCEEDED", "retryAfter": 60 }` |
| Exempt paths | `/health`, `/tenants` skip rate limiting |

---

## 9. Multi-Pod Kubernetes Safety

### Why in-memory rate limiting fails

```
                    Load Balancer
                         │
           ┌─────────────┼─────────────┐
           ▼             ▼             ▼
        Pod A          Pod B          Pod C
     counter=80      counter=80      counter=80   ← each thinks 80 is fine
```

Each pod tracks its own counter. A tenant sending 100 requests to each pod gets **300 requests/min** through — not 100.

### Redis as shared state

```
        Pod A ──┐
        Pod B ──┼──▶ Redis: rate_limit:{tenantId}  ← single source of truth
        Pod C ──┘
```

All pods read/write the same bucket. The limit is enforced globally regardless of which pod handles the request.

The same principle applies to caching: a cache write on Pod A is visible to Pod B on the next read.

---

## 10. Failure Handling

| `RATE_LIMIT_FAIL_MODE` | Redis down behavior |
|------------------------|---------------------|
| `open` (default) | Allow traffic — API stays up, limits not enforced |
| `closed` | Block traffic — `allowed: false`, requests get 429 |

Cache layer always fails open: Redis errors log a warning and fall through to PostgreSQL.

**Production guidance:** Use `closed` in production when rate limiting is a security/compliance requirement. Use `open` in dev/staging to avoid Redis outages taking down the API.

---

## 11. Observability

Structured JSON logs include `tenantId` on all cache and rate-limit events.

### Cache events

```json
{"level":"info","message":"cache_hit","tenantId":"...","key":"...:tasks:list","component":"TasksService"}
{"level":"info","message":"cache_miss","tenantId":"...","key":"...:tasks:list"}
{"level":"info","message":"cache_set","tenantId":"...","ttlSeconds":90,"itemCount":5}
```

### Rate limit events

```json
{"level":"info","message":"rate_limit_allowed","tenantId":"...","remaining":87}
{"level":"warn","message":"rate_limit_exceeded","tenantId":"...","path":"/tasks"}
```

### Health endpoint

`GET /health` reports Redis connectivity, cache config, and rate limit settings.

---

## 12. Load Testing

Scripts live in `experiments/load-tests/`.

### Prerequisites

```bash
# Create a tenant and export its ID
curl -X POST http://localhost:3000/tenants -H 'Content-Type: application/json' -d '{"name":"Load Test Co"}'
export TENANT_ID=<uuid-from-response>
```

### Scenario 1 & 2 — Cache benchmark

```bash
npm run load:cache
# Or with k6:
k6 run -e TENANT_ID=$TENANT_ID experiments/load-tests/k6-phase3-cache.js
```

Run once with `CACHE_TASKS_ENABLED=false`, then `true`. Compare throughput and latency.

### Scenario 3 — Rate limit burst

```bash
npm run load:rate-limit
# Or with k6:
k6 run -e TENANT_ID=$TENANT_ID experiments/load-tests/k6-phase3-rate-limit.js
```

Expect 429 responses after the bucket is exhausted. Check logs for `rate_limit_blocked`.

### Multi-pod verification

Scale the deployment to 2+ replicas and repeat the rate limit test — the effective limit stays at 100/min, not 100 × replicas.

---

## 13. Configuration Reference

| Variable | Default | Description |
|----------|---------|-------------|
| `REDIS_HOST` | `localhost` | Redis hostname |
| `REDIS_PORT` | `6379` | Redis port |
| `REDIS_PASSWORD` | _(empty)_ | Auth password |
| `REDIS_DB` | `0` | Logical database index |
| `REDIS_CONNECT_TIMEOUT_MS` | `5000` | Connection timeout |
| `CACHE_TASKS_ENABLED` | `true` | Enable task list caching |
| `CACHE_TASKS_TTL_SECONDS` | `90` | List cache TTL |
| `RATE_LIMIT_CAPACITY` | `100` | Tokens per window |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Refill window (ms) |
| `RATE_LIMIT_FAIL_MODE` | `open` | `open` or `closed` when Redis is down |

---

## 14. File Map

| Path | Purpose |
|------|---------|
| `docker-compose.yml` | Postgres + Redis |
| `src/redis/` | Redis client module + key utilities |
| `src/rate-limit/` | Token bucket service |
| `src/middleware/rate-limit.middleware.ts` | Per-request rate limit gate |
| `src/modules/tasks/tasks.service.ts` | Cache-aside + invalidation |
| `src/common/config.ts` | Redis, cache, rate limit config |
| `src/health.controller.ts` | Redis health probe |
| `experiments/load-tests/run-cache-benchmark.sh` | autocannon cache A/B |
| `experiments/load-tests/run-rate-limit-burst.sh` | autocannon burst test |
| `experiments/load-tests/k6-phase3-*.js` | k6 alternatives |

---

## 15. Exercises

1. Add caching to `GET /tasks/:id` with key `{tenantId}:tasks:{id}` and invalidate on PATCH/DELETE.
2. Implement version-based cache keys (`{tenantId}:tasks:list:v{N}`) to avoid delete-on-write races.
3. Add a Redis Sentinel or Cluster compose profile for HA experimentation.
4. Wire Prometheus metrics for `cache_hit_total`, `cache_miss_total`, `rate_limit_blocked_total`.
5. Deploy Redis as a Kubernetes `Deployment` + `Service` and point `REDIS_HOST` at it from the API pods.
6. Switch `RATE_LIMIT_FAIL_MODE=closed` and stop Redis — confirm 429 responses. Switch back to `open` and confirm traffic resumes.

---

## What Comes Next

Phase 3 optimized **read latency** and **API protection**. Natural follow-ons:

- Ingress controllers & TLS (external traffic)
- Redis HA (Sentinel / Cluster)
- Cache warming on deploy
- Per-tenant rate limit tiers (enterprise vs standard)

**Phase 1 secured the data. Phase 2 secured the compute. Phase 3 secures performance and abuse resistance.**

## Continue to Phase 4

Phase 4 adds **async background jobs** with RabbitMQ and fair-share worker scheduling.

**[docs/PHASE4-RABBITMQ.md](./PHASE4-RABBITMQ.md)** — topic exchange, per-tenant queues, weighted round-robin, retry/DLQ, and load tests.

---

*Built for learning. Toggle `CACHE_TASKS_ENABLED`, burst the API with autocannon, stop Redis and observe fail-open vs fail-closed behavior.*
