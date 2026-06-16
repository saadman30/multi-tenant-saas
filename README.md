# Multi-Tenant SaaS with PostgreSQL RLS

A learning project demonstrating **shared-database multi-tenancy** enforced by **PostgreSQL Row-Level Security (RLS)** — not application-level `WHERE tenant_id = ?` filters.

## Quick Start

```bash
# 1. Start PostgreSQL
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

# 6. Run security demonstrations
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
```

## Project Structure

```
src/
├── modules/           # Feature modules (tenants, users, tasks)
├── database/        # Connection pool, withTenant(), SQL migrations
├── middleware/        # Tenant extraction & validation
├── common/            # Config, logging, DTOs, exception filter
├── health.controller.ts
├── app.module.ts
└── main.ts

docs/
└── TUTORIAL.md        # Full learning guide (start here)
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

## Read Next

**[docs/TUTORIAL.md](./docs/TUTORIAL.md)** — complete step-by-step guide covering architecture, RLS internals, connection pooling risks, and production patterns.
