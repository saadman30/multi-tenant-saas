# Multi-Tenant SaaS with PostgreSQL RLS

A learning project demonstrating **shared-database multi-tenancy** enforced by **PostgreSQL Row-Level Security (RLS)** — not application-level `WHERE tenant_id = ?` filters.

## Quick Start

```bash
# 1. Start PostgreSQL, Redis, and RabbitMQ
docker compose up -d

# 2. Install dependencies
npm install
cp .env.example .env

# 3. Run migrations (as postgres superuser)
npm run db:migrate

# 4. Optional: seed demo data
npm run db:seed

# 5. Start API
npm run start:dev

# 6. Start worker (separate terminal, Phase 4)
npm run start:worker

# 7. Run security demonstrations
npm run db:demo
```

## API Usage

All tenant-scoped endpoints require the `x-tenant-id` header (UUID).

```bash
# Create tenants (no header required)
curl -X POST http://localhost:3000/tenants -H 'Content-Type: application/json' -d '{"name":"Acme Corp"}'
curl http://localhost:3000/tenants

# Tenant-scoped operations
export TENANT_ID=<uuid-from-above>

curl -X POST http://localhost:3000/users \
  -H "x-tenant-id: $TENANT_ID" \
  -H 'Content-Type: application/json' \
  -d '{"email":"alice@acme.com","name":"Alice"}'

curl http://localhost:3000/tasks -H "x-tenant-id: $TENANT_ID"

# Async jobs (Phase 4 — requires worker running)
curl -X POST http://localhost:3000/jobs/export \
  -H "x-tenant-id: $TENANT_ID" \
  -H "Content-Type: application/json" \
  -d '{"format":"csv"}'
```

RabbitMQ management UI: http://localhost:15672 (guest/guest)

## Project Structure

```
src/
├── modules/           # Feature modules (tenants, users, tasks, jobs)
├── messaging/         # RabbitMQ producer (Phase 4)
├── worker/            # Fair-share consumer (Phase 4)
├── database/        # Connection pool, withTenant(), SQL migrations
├── middleware/        # Tenant extraction & validation
├── common/            # Config, logging, DTOs, exception filter
├── health.controller.ts
├── app.module.ts
└── main.ts

docs/
├── TUTORIAL.md            # Phase 1: PostgreSQL RLS multi-tenancy
├── PHASE2-KUBERNETES.md   # Phase 2: compute isolation & orchestration
├── PHASE3-REDIS.md        # Phase 3: caching & rate limiting
└── PHASE4-RABBITMQ.md     # Phase 4: async jobs & fair-share workers

k8s/                       # Kubernetes manifests (namespaces, HPA, quotas, netpol)
experiments/               # Load tests (k6) and failure injection
scripts/k8s/               # Kind setup and isolation demo scripts
Dockerfile                 # Production multi-stage image
```

## Tests

```bash
npm test              # Unit tests (tenant middleware)
npm run test:e2e      # Integration + security tests (requires DB)
```

## Failure Injection (Learning)

Set in `.env` to deliberately break things:

| Flag | Effect |
|------|--------|
| `FAILURE_INJECT_MISSING_TENANT=true` | Skips `SET LOCAL` — simulates pool leak |
| `FAILURE_INJECT_SUPERUSER=true` | App connects as `postgres` — bypasses RLS |
| `FAILURE_INJECT_DISABLE_RLS=true` | Documented in tutorial (manual SQL) |

## Phase 2: Kubernetes Compute Isolation

Deploy the same API to a local Kind cluster with **pooled** (standard) and **dedicated** (enterprise) compute tiers:

```bash
brew install kind kubectl helm k6   # macOS tooling
./scripts/k8s/setup-kind.sh       # create cluster + build image
./scripts/k8s/deploy-all.sh       # deploy postgres, pooled-api, megacorp-api
./scripts/k8s/install-metrics-server.sh
curl http://localhost:30080/health   # pooled (Tenant A/B/C)
curl http://localhost:30081/health   # MegaCorp dedicated tier
```

## Read Next

| Phase | Guide |
|-------|-------|
| **Phase 1** — Data isolation (RLS) | **[docs/TUTORIAL.md](./docs/TUTORIAL.md)** |
| **Phase 2** — Compute isolation (K8s) | **[docs/PHASE2-KUBERNETES.md](./docs/PHASE2-KUBERNETES.md)** |
| **Phase 3** — Cache & rate limiting | **[docs/PHASE3-REDIS.md](./docs/PHASE3-REDIS.md)** |
| **Phase 4** — Async jobs (RabbitMQ) | **[docs/PHASE4-RABBITMQ.md](./docs/PHASE4-RABBITMQ.md)** |
