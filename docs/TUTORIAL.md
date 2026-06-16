# PostgreSQL Row-Level Security Multi-Tenancy — Complete Tutorial

> **Goal:** Understand how production SaaS companies enforce tenant isolation at the database layer — so that even `SELECT * FROM tasks` cannot leak cross-tenant data.

---

## Table of Contents

1. [Multi-Tenant Architecture Patterns](#1-multi-tenant-architecture-patterns)
2. [Why Shared Database + RLS Is Popular](#2-why-shared-database--rls-is-popular)
3. [Project Architecture](#3-project-architecture)
4. [Database Design](#4-database-design)
5. [PostgreSQL RLS From First Principles](#5-postgresql-rls-from-first-principles)
6. [Session Variables & Tenant Context](#6-session-variables--tenant-context)
7. [RLS Policies (Complete SQL)](#7-rls-policies-complete-sql)
8. [Database Role Design](#8-database-role-design)
9. [Connection Pooling & The Leak Problem](#9-connection-pooling--the-leak-problem)
10. [NestJS Request Flow](#10-nestjs-request-flow)
11. [The `withTenant()` Pattern](#11-the-withtenant-pattern)
12. [Security Demonstrations](#12-security-demonstrations)
13. [Failure Injection](#13-failure-injection)
14. [Observability](#14-observability)
15. [Step-by-Step Build Order](#15-step-by-step-build-order)
16. [Production: How Real Companies Do It](#16-production-how-real-companies-do-it)
17. [When RLS Is Not Enough](#17-when-rls-is-not-enough)

---

## 1. Multi-Tenant Architecture Patterns

A **tenant** is an isolated customer organization (Company A, Company B). All patterns trade off **isolation**, **cost**, **complexity**, and **scalability**.

### Pattern A: Database-per-Tenant

```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐
│  App Server │────▶│  Database A  │     │  Database B  │
│             │────▶│  (Tenant A)  │     │  (Tenant B)  │
└─────────────┘     └──────────────┘     └──────────────┘
```

| Pros | Cons |
|------|------|
| Strongest isolation | Highest cost (N databases) |
| Easy per-tenant backup/restore | Connection pool × N |
| Regulatory compliance friendly | Schema migrations × N |
| No cross-tenant bugs possible | Operational nightmare at scale |

**When to use:** Enterprise customers paying for dedicated infra, strict compliance (HIPAA dedicated instances), or very large tenants.

---

### Pattern B: Schema-per-Tenant

```
┌─────────────┐     ┌────────────────────────────────────┐
│  App Server │────▶│         PostgreSQL Database         │
│             │     │  ┌─────────────┐  ┌─────────────┐  │
│             │     │  │ schema_a    │  │ schema_b    │  │
│             │     │  │  tasks      │  │  tasks      │  │
│             │     │  │  users      │  │  users      │  │
│             │     │  └─────────────┘  └─────────────┘  │
└─────────────┘     └────────────────────────────────────┘
```

| Pros | Cons |
|------|------|
| Good isolation | `search_path` management |
| Single DB to operate | Thousands of schemas = catalog bloat |
| Per-tenant schema customization possible | Migrations must run per schema |
| Cheaper than DB-per-tenant | Connection must set `search_path` (pool risk!) |

**When to use:** Medium isolation needs, per-tenant customization, hundreds—not millions—of tenants.

---

### Pattern C: Shared Database + Row-Level Security (This Project)

```
┌─────────────┐     ┌────────────────────────────────────┐
│  App Server │────▶│         PostgreSQL Database         │
│             │     │  ┌────────────────────────────────┐ │
│ SET tenant  │     │  │  public.tasks (all tenants)    │ │
│ context     │     │  │  RLS filters rows per session  │ │
│             │     │  └────────────────────────────────┘ │
└─────────────┘     └────────────────────────────────────┘
```

| Pros | Cons |
|------|------|
| Lowest infra cost | Requires deep PostgreSQL knowledge |
| Single schema, simple migrations | Pool + session variable discipline |
| Defense in depth (DB enforces isolation) | Superuser bypasses RLS |
| Works at very large tenant counts | Complex policies on many tables |

**When to use:** B2B SaaS with many small-to-medium tenants (GitLab, Supabase, PostHog patterns).

---

## 2. Why Shared Database + RLS Is Popular

```
Application Layer          Database Layer
─────────────────         ─────────────────────────────
Developer writes:         PostgreSQL rewrites query:
                          
SELECT * FROM tasks;  →   SELECT * FROM tasks
                          WHERE tenant_id = current_tenant()
                          -- injected by RLS policy
```

**Three reasons SaaS companies adopt RLS:**

1. **Defense in depth** — Application bugs cannot leak data. A forgotten `WHERE tenant_id = ?` is harmless.
2. **Operational simplicity** — One database, one migration path, one backup strategy.
3. **Cost efficiency** — Thousands of tenants on one PostgreSQL instance.

The application still sets tenant context (`SET LOCAL app.current_tenant`), but **security does not depend on the application writing correct filters**.

---

## 3. Project Architecture

```
HTTP Request
     │
     ▼
┌────────────────────────┐
│ requestContextMiddleware│  ← assigns x-request-id
└───────────┬────────────┘
            ▼
┌────────────────────────┐
│   TenantMiddleware      │  ← reads x-tenant-id, validates UUID + exists
└───────────┬────────────┘
            ▼
┌────────────────────────┐
│   Controller            │  ← HTTP layer only
└───────────┬────────────┘
            ▼
┌────────────────────────┐
│   Service               │  ← business logic, raw SQL
└───────────┬────────────┘
            ▼
┌────────────────────────┐
│ PostgresService         │
│   .withTenant(id, fn)   │  ← BEGIN → SET LOCAL → queries → COMMIT
└───────────┬────────────┘
            ▼
┌────────────────────────┐
│   pg Pool               │  ← connection checkout / release
└───────────┬────────────┘
            ▼
┌────────────────────────┐
│   PostgreSQL + RLS      │  ← enforces tenant_id = app_current_tenant_id()
└────────────────────────┘
```

### Folder Responsibilities

| Folder | Responsibility |
|--------|----------------|
| `src/modules/tenants/` | Tenant CRUD (bootstrap, no tenant header) |
| `src/modules/users/` | User management scoped by RLS |
| `src/modules/tasks/` | Task CRUD — deliberately omits `WHERE tenant_id` in SQL |
| `src/database/` | Pool lifecycle, `withTenant()`, SQL migration files |
| `src/database/sql/` | Ordered migrations: schema → roles → RLS → monitoring |
| `src/middleware/` | Extract `x-tenant-id`, validate, attach to request context |
| `src/common/` | Config, structured JSON logging, DTOs, global exception filter |
| `scripts/` | `migrate.js`, `seed.js`, `security-demo.js` |
| `test/` | E2E integration + security attack scenarios |

---

## 4. Database Design

### Schema

```sql
-- tenants: isolation boundary
CREATE TABLE tenants (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- users: scoped to one tenant
CREATE TABLE users (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)   -- same email OK across tenants
);

-- tasks: scoped to one tenant
CREATE TABLE tasks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT,
  status      TEXT NOT NULL DEFAULT 'open'
              CHECK (status IN ('open', 'in_progress', 'done')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### Design Decisions

| Decision | Rationale |
|----------|-----------|
| `UUID` primary keys | No sequential ID leakage across tenants; safe to expose in APIs |
| `tenant_id` on every tenant-owned table | Required for RLS policies; FK ensures referential integrity |
| `UNIQUE (tenant_id, email)` | Emails unique per tenant, not globally |
| `ON DELETE CASCADE` | Deleting a tenant removes all child data |
| `TIMESTAMPTZ` | Timezone-aware timestamps for global SaaS |
| `CHECK` on status | Database-level enum validation without PG enum type |
| Index on `tenant_id` | RLS policies filter by `tenant_id` — index supports this |

### Migrations

Migrations run in order via `scripts/migrate.js`:

```
001_extensions.sql   → pgcrypto for UUIDs
002_tables.sql       → schema
003_roles.sql        → least-privilege roles
004_rls_policies.sql → RLS enable + policies
005_monitoring.sql   → rls_status view
```

**Why migrations use `postgres` superuser:** Creating roles and `FORCE ROW LEVEL SECURITY` requires elevated privileges. The **application never connects as postgres**.

---

## 5. PostgreSQL RLS From First Principles

### Enabling RLS

```sql
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks FORCE ROW LEVEL SECURITY;
```

#### What happens internally?

1. PostgreSQL sets `relrowsecurity = true` on the table's `pg_class` entry.
2. `FORCE ROW LEVEL SECURITY` means **even the table owner** is subject to RLS (unless they have `BYPASSRLS`).
3. Every query touching `tasks` passes through the **RLS policy engine** before returning rows.

```
User Query:  SELECT * FROM tasks;

PostgreSQL internally:
  1. Parse query
  2. Plan query
  3. For each RLS policy on tasks (for current role, command type):
       Append policy expression as implicit WHERE / WITH CHECK
  4. Execute modified plan
  5. Return only permitted rows
```

### Policy Evaluation

Policies are defined **per table**, **per command** (`SELECT`, `INSERT`, `UPDATE`, `DELETE`), **per role**.

```sql
CREATE POLICY tasks_select_tenant ON tasks
  FOR SELECT
  TO app_role
  USING (tenant_id = app_current_tenant_id());
```

When `app_role` runs `SELECT * FROM tasks`, PostgreSQL effectively executes:

```sql
SELECT * FROM tasks
WHERE tenant_id = app_current_tenant_id();
-- ^^^ appended by RLS, invisible to the developer
```

### USING vs WITH CHECK

| Clause | Applies to | Purpose |
|--------|-----------|---------|
| `USING (...)` | `SELECT`, `UPDATE`, `DELETE` | Which **existing rows** are visible/modifiable |
| `WITH CHECK (...)` | `INSERT`, `UPDATE` | Which **new/modified row values** are allowed |

#### Example: UPDATE policy

```sql
CREATE POLICY tasks_update_tenant ON tasks
  FOR UPDATE
  TO app_role
  USING (tenant_id = app_current_tenant_id())      -- can only touch own rows
  WITH CHECK (tenant_id = app_current_tenant_id()); -- cannot change tenant_id away
```

**Scenario D** — Tenant A tries to steal a row:

```sql
-- Session: app.current_tenant = 'tenant-a-uuid'
UPDATE tasks SET tenant_id = 'tenant-b-uuid' WHERE title = 'Task A1';
```

1. `USING` — row has `tenant_id = tenant-a` ✓ (row is visible)
2. `WITH CHECK` — new row would have `tenant_id = tenant-b` ✗ (fails policy)
3. **Update rejected** — zero rows modified

#### Example: INSERT without WITH CHECK

```sql
-- BAD: missing WITH CHECK
CREATE POLICY bad_insert ON tasks FOR INSERT TO app_role USING (true);
-- Attacker could INSERT with arbitrary tenant_id!
```

Always use `WITH CHECK` on `INSERT` and `UPDATE`.

### What if no policy matches?

With RLS enabled and no applicable policy → **zero rows** returned (SELECT) or **operation denied** (INSERT/UPDATE/DELETE).

This is the safe default.

---

## 6. Session Variables & Tenant Context

### Setting tenant context

```sql
SET LOCAL app.current_tenant = '550e8400-e29b-41d4-a716-446655440000';
```

Reading it:

```sql
SELECT current_setting('app.current_tenant', true);
-- true = return NULL if unset (instead of ERROR)
```

Wrapped in a helper function:

```sql
CREATE FUNCTION app_current_tenant_id() RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.current_tenant', true), '')::UUID;
$$ LANGUAGE sql STABLE;
```

### Where values are stored

Session variables live in the **backend process memory** attached to a **specific database connection** (session). They are **not** stored in tables.

```
┌──────────────────────────────────────┐
│  PostgreSQL Backend Process          │
│  ┌────────────────────────────────┐  │
│  │ Connection #7 (session state)  │  │
│  │  app.current_tenant = '...'   │  │
│  │  transaction status: IN_TX    │  │
│  └────────────────────────────────┘  │
└──────────────────────────────────────┘
```

### Scope: SET vs SET LOCAL

| Command | Scope | Survives COMMIT? | Survives connection release to pool? |
|---------|-------|------------------|--------------------------------------|
| `SET app.current_tenant = '...'` | Session | **Yes** | **Yes — DANGEROUS** |
| `SET LOCAL app.current_tenant = '...'` | Transaction | **No** | **No — SAFE** |

**Always use `SET LOCAL` inside a transaction** for tenant context.

### Performance implications

- `current_setting()` is evaluated per policy check — negligible for typical workloads.
- Mark helper functions `STABLE` so the planner can optimize repeated calls within a statement.
- Index `tenant_id` — RLS adds `tenant_id = X` to every query; the index matters.

### Limitations

- Custom variables (`app.*`) are **not validated** by PostgreSQL — your app must set valid UUIDs.
- No built-in audit trail when context changes.
- Session variables don't work across logical replication subscribers independently.
- Background jobs must set their own context — no HTTP middleware to do it for them.

---

## 7. RLS Policies (Complete SQL)

See `src/database/sql/004_rls_policies.sql`. Key policies for `tasks`:

```sql
-- SELECT: only rows matching current tenant
CREATE POLICY tasks_select_tenant ON tasks
  FOR SELECT TO app_role, readonly_role
  USING (tenant_id = app_current_tenant_id());

-- INSERT: new rows must belong to current tenant
CREATE POLICY tasks_insert_tenant ON tasks
  FOR INSERT TO app_role
  WITH CHECK (tenant_id = app_current_tenant_id());

-- UPDATE: can only touch own rows AND cannot reassign tenant_id
CREATE POLICY tasks_update_tenant ON tasks
  FOR UPDATE TO app_role
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());

-- DELETE: can only delete own rows
CREATE POLICY tasks_delete_tenant ON tasks
  FOR DELETE TO app_role
  USING (tenant_id = app_current_tenant_id());
```

### Clause-by-clause

| Part | Meaning |
|------|---------|
| `tasks_select_tenant` | Policy name (for `DROP POLICY`, debugging) |
| `ON tasks` | Target table |
| `FOR SELECT` | Applies only to SELECT statements |
| `TO app_role` | Only this role is affected (postgres superuser bypasses unless FORCED) |
| `USING (...)` | Row visibility filter — appended as WHERE |
| `WITH CHECK (...)` | New row validation — appended on INSERT/UPDATE |

---

## 8. Database Role Design

```
postgres (superuser)
  │
  ├── admin_role    — migrations, DDL, monitoring (NOT app runtime)
  ├── app_role      — application API (subject to RLS)
  └── readonly_role — analytics, reporting (subject to RLS)
```

```sql
CREATE ROLE app_role WITH LOGIN PASSWORD '...' NOINHERIT;
GRANT SELECT, INSERT, UPDATE, DELETE ON tasks TO app_role;
-- NO BYPASSRLS — critical
```

### Least privilege

| Role | Can do | Cannot do |
|------|--------|-----------|
| `app_role` | CRUD on app tables | Bypass RLS, create roles, drop tables |
| `readonly_role` | SELECT only | INSERT/UPDATE/DELETE |
| `postgres` | Everything | Should **never** be app connection string |

### Why BYPASSRLS is dangerous

```sql
-- If app_role had BYPASSRLS:
SELECT * FROM tasks;  -- returns ALL tenants' data
```

Superusers and roles with `BYPASSRLS` attribute **ignore all RLS policies**. Production apps connect as a role **without** this attribute.

### Why FORCE ROW LEVEL SECURITY

```sql
ALTER TABLE tasks FORCE ROW LEVEL SECURITY;
```

Even the table **owner** (often `postgres` after migration) is subject to RLS. Without `FORCE`, table owners bypass policies.

---

## 9. Connection Pooling & The Leak Problem

### How pg Pool works

```
                    ┌─── Connection 1 (idle)
                    ├─── Connection 2 (in use → Tenant A)
Pool (max: 20) ─────├─── Connection 3 (idle)
                    └─── Connection 7 (idle, STALE TENANT!)
```

1. `pool.connect()` — checkout exclusive connection
2. Run queries
3. `client.release()` — return to pool (connection is **reused**, not destroyed)

### The dangerous scenario

```
Timeline:
─────────────────────────────────────────────────────────
Request 1 (Tenant A) uses Connection #7
  SET app.current_tenant = 'tenant-a';        ← session-scoped SET
  SELECT * FROM tasks;                         → Tenant A rows
  client.release()                             → Connection #7 back in pool
                                               → STILL has tenant-a set!

Request 2 (Tenant B) gets Connection #7
  (no SET — developer forgot!)
  SELECT * FROM tasks;                         → Tenant A rows!!! LEAK!
```

### Why this is dangerous

- **Silent data leak** — no error, wrong data returned
- **Intermittent** — only happens when same connection is reused
- **Nearly impossible to debug** in production without correlation IDs

### Production-safe solutions

| Solution | How |
|----------|-----|
| **SET LOCAL in transaction** (this project) | Auto-cleared on COMMIT/ROLLBACK |
| **DISCARD ALL on release** | `client.release()` hook resets session state |
| **SET ROLE per request** | Switch DB role + tenant context together |
| **Per-tenant pool** | Separate pool per tenant (expensive, rare) |
| **PgBouncer transaction mode** | Connection returned after each transaction |

Our `withTenant()` implementation:

```typescript
const client = await this.pool.connect();
try {
  await client.query('BEGIN');
  await client.query(`SET LOCAL app.current_tenant = $1`, [tenantId]);
  const result = await fn(client);
  await client.query('COMMIT');
  return result;
} catch (err) {
  await client.query('ROLLBACK');
  throw err;
} finally {
  client.release();
}
```

---

## 10. NestJS Request Flow

### Step-by-step lifecycle

```
1. HTTP request arrives
   POST /tasks
   Headers: x-tenant-id: 550e8400-...
           x-request-id: abc-123 (optional)

2. requestContextMiddleware
   → req.ctx = { requestId, startTime }

3. TenantMiddleware
   → Read x-tenant-id header
   → Validate UUID format
   → Query tenants table (without tenant context) to verify exists
   → req.ctx.tenantId = tenantId

4. TasksController.create()
   → Passes tenantId to TasksService

5. PostgresService.withTenant(tenantId, callback)
   → pool.connect()
   → BEGIN
   → SET LOCAL app.current_tenant = tenantId
   → INSERT INTO tasks (...)  -- RLS WITH CHECK enforces tenant_id
   → COMMIT
   → client.release()

6. Response returned with x-request-id header
```

### Middleware code (simplified)

```typescript
// src/middleware/tenant.middleware.ts
const tenantId = req.headers['x-tenant-id'];
if (!tenantId) throw new BadRequestException('Missing x-tenant-id');
// validate UUID + tenant exists in DB
req.ctx.tenantId = tenantId;
```

### Exempt routes

`POST /tenants` and `GET /tenants` don't require `x-tenant-id` — you can't have a tenant context before tenants exist.

---

## 11. The `withTenant()` Pattern

Every tenant-scoped database operation **must** go through `withTenant()`:

```typescript
await db.withTenant(tenantId, async (client) => {
  return client.query('SELECT * FROM tasks');
});
```

### Six guarantees

| Step | Guarantee |
|------|-----------|
| 1. `pool.connect()` | Exclusive connection ownership |
| 2. `BEGIN` | Transaction boundary |
| 3. `SET LOCAL` | Tenant context scoped to transaction |
| 4. Callback | Your raw SQL runs under RLS |
| 5. `COMMIT` / `ROLLBACK` | Atomicity; LOCAL vars cleared |
| 6. `client.release()` | Connection returned clean |

### Anti-patterns

```typescript
// WRONG: pool.query() bypasses tenant context
await pool.query('SELECT * FROM tasks');

// WRONG: SET without LOCAL outside transaction
await client.query(`SET app.current_tenant = $1`, [tenantId]);

// WRONG: forgetting release()
const client = await pool.connect();
await client.query('BEGIN');
// ... never released → pool exhaustion
```

---

## 12. Security Demonstrations

Run: `npm run db:demo`

### Scenario A & B: Isolated SELECT *

```sql
-- Tenant A session
SET LOCAL app.current_tenant = 'tenant-a-uuid';
SELECT * FROM tasks;
-- Returns: Task A1, Task A2

-- Tenant B session
SET LOCAL app.current_tenant = 'tenant-b-uuid';
SELECT * FROM tasks;
-- Returns: Task B1, Task B2
```

**Why:** RLS `USING (tenant_id = app_current_tenant_id())` is appended to every SELECT.

### Scenario C: Tenant A runs SELECT * without filter

Application code in `TasksService.findAll()`:

```typescript
// Intentionally NO WHERE tenant_id = $1
const { rows } = await client.query(
  `SELECT * FROM tasks ORDER BY created_at DESC`
);
```

Only Tenant A rows appear because RLS operates at the database layer.

### Scenario D: Cross-tenant UPDATE blocked

```sql
UPDATE tasks SET tenant_id = 'tenant-b-uuid' WHERE title = 'Task A1';
-- ERROR: new row violates row-level security policy
```

`WITH CHECK` rejects the new `tenant_id` value.

### Scenario E: Developer forgets tenant filter

This is the **core value proposition** of RLS. Application-level filtering is a convenience; RLS is the security boundary.

---

## 13. Failure Injection

### Missing tenant context

```bash
# In .env:
FAILURE_INJECT_MISSING_TENANT=true
```

`withTenant()` skips `SET LOCAL`. Result:

```sql
SELECT count(*) FROM tasks;
-- Returns 0 (app_current_tenant_id() = NULL, no rows match)
```

**How app should fail:** Middleware rejects requests without `x-tenant-id`. Database returns zero rows as last resort — never all rows.

### Wrong database role (superuser)

```bash
FAILURE_INJECT_SUPERUSER=true
```

App connects as `postgres`. Result:

```sql
SELECT * FROM tasks;
-- Returns ALL tenants' data — RLS bypassed!
```

**Why dangerous:** Superusers have `BYPASSRLS`. This simulates the #1 production RLS mistake.

### Disabled RLS

```sql
-- Manual test (DO NOT do in production):
ALTER TABLE tasks DISABLE ROW LEVEL SECURITY;
SELECT * FROM tasks;  -- ALL data visible to app_role
```

**Detection:**

```sql
SELECT * FROM rls_status;
-- rls_enabled should be true for all tenant tables
```

Set up monitoring alerts when `rls_enabled = false`.

---

## 14. Observability

Multi-tenant systems need **stronger observability** because bugs affect multiple customers silently.

### What we log (structured JSON)

```json
{
  "level": "info",
  "message": "tenant_transaction_committed",
  "timestamp": "2026-06-16T12:00:00.000Z",
  "service": "multi-tenant-saas",
  "requestId": "abc-123",
  "tenantId": "550e8400-e29b-41d4-a716-446655440000",
  "operation": "list_tasks",
  "durationMs": 4
}
```

### Why each field matters

| Field | Purpose |
|-------|---------|
| `requestId` | Trace a single request across services |
| `tenantId` | Identify which customer is affected in incidents |
| `operation` | Pinpoint which query path failed |
| `durationMs` | Detect slow queries per tenant (noisy neighbor) |

### Headers

- `x-request-id` — client can provide or server generates UUID
- `x-tenant-id` — tenant context (also in logs, never log PII from body)

---

## 15. Step-by-Step Build Order

Build in this order to understand each layer before adding the next:

### Phase 1: Infrastructure
1. `docker-compose.yml` — PostgreSQL 16
2. `001_extensions.sql` + `002_tables.sql`
3. `scripts/migrate.js`
4. Verify: `\dt` shows tables

### Phase 2: Roles & Security
5. `003_roles.sql` — create `app_role`, grants
6. `.env` — app connects as `app_role`, NOT `postgres`
7. Verify: `\du` shows roles

### Phase 3: RLS
8. `004_rls_policies.sql`
9. `npm run db:demo` — manual SQL tests
10. Understand USING vs WITH CHECK

### Phase 4: Application Core
11. `PostgresService` with `withTenant()`
12. `TenantMiddleware`
13. `requestContextMiddleware` + logger

### Phase 5: API
14. Tenants module (no tenant header)
15. Users module
16. Tasks module (no `WHERE tenant_id` in SQL!)

### Phase 6: Hardening
17. `005_monitoring.sql` — `rls_status` view
18. Failure injection env flags
19. Unit + E2E security tests

### Phase 7: Production Study
20. Read Section 16 below
21. Experiment with failure injection flags

---

## 16. Production: How Real Companies Do It

### GitLab

- **Shared database** with `tenant_id` / namespace isolation
- Application-level scoping **plus** database constraints
- Dedicated cells and organization-level isolation for largest customers
- Path toward isolated infrastructure for enterprise tier

### Supabase

- **Shared PostgreSQL** per project; RLS is a **first-class feature**
- Policies written in SQL, exposed via PostgREST
- `auth.uid()` and `auth.jwt()` replace our `app.current_tenant`
- Strong advocacy: **always enable RLS** on public tables

### PostHog

- Started shared-database; moved toward **clickhouse** for analytics scale
- PostgreSQL for transactional metadata with team/org scoping
- Hybrid: RLS for some paths, application scoping for others at scale

### Common production patterns

```
┌─────────────────────────────────────────────────────────┐
│                    Load Balancer                         │
└────────────────────────┬────────────────────────────────┘
                         ▼
┌─────────────────────────────────────────────────────────┐
│              App Servers (stateless)                     │
│  JWT → tenant_id → withTenant() → SET LOCAL              │
└────────────────────────┬────────────────────────────────┘
                         ▼
┌─────────────────────────────────────────────────────────┐
│              PgBouncer (transaction pooling)               │
└────────────────────────┬────────────────────────────────┘
                         ▼
┌─────────────────────────────────────────────────────────┐
│         PostgreSQL (RLS, app_role, no superuser)         │
└─────────────────────────────────────────────────────────┘
```

---

## 17. When RLS Is Not Enough

### Move to schema-per-tenant when:

- Tenants need **different table schemas** (custom fields per customer)
- Regulatory requirement for stronger logical separation
- One tenant's query volume impacts others despite RLS (catalog lock contention)
- ~100–5,000 tenants with customization needs

### Move to database-per-tenant when:

- **Dedicated compliance** (government, healthcare isolated instances)
- Tenant is **very large** (noisy neighbor at DB level)
- Customer contract requires **physical isolation**
- Need independent backup/restore/PITR per customer

### Tradeoff summary

| Factor | Shared + RLS | Schema-per-tenant | DB-per-tenant |
|--------|-------------|-------------------|---------------|
| Cost | $ | $$ | $$$$ |
| Isolation | Good (policy-based) | Better | Best |
| Migration complexity | Low | Medium | High |
| Max tenants | Millions | Thousands | Hundreds |
| Pool risk | Session vars | search_path | Connection routing |
| Compliance | SOC2 typical | HIPAA possible | HIPAA ideal |

### When RLS becomes insufficient alone

- **Cross-tenant analytics** — need to aggregate without session context
- **Background workers** — must reliably set context (easy to forget)
- **Superuser tooling** — migrations, admin consoles bypass RLS
- **Complex joins** across tenant-scoped and global tables — policy complexity explodes
- **Performance at extreme scale** — single table billions of rows (partitioning + RLS helps but has limits)

---

## Common Mistakes Engineers Make

| Mistake | Consequence | Fix |
|---------|-------------|-----|
| `SET` instead of `SET LOCAL` | Tenant leak via pool | Always `SET LOCAL` in transaction |
| App connects as superuser | RLS completely bypassed | Dedicated `app_role` |
| No `WITH CHECK` on INSERT | Insert into other tenant | Always `WITH CHECK (tenant_id = ...)` |
| `pool.query()` for tenant data | No tenant context set | Always `withTenant()` |
| Trusting app `WHERE` clause | False sense of security | RLS as security boundary |
| No `FORCE ROW LEVEL SECURITY` | Table owner bypasses policies | Always FORCE |
| Missing monitoring for RLS disabled | Silent exposure after bad migration | Alert on `rls_status` |
| Logging without tenant_id | Cannot debug multi-tenant incidents | Structured logging with tenant |

---

## Exercises

1. Add a `comments` table with RLS policies. Don't add `WHERE tenant_id` in application SQL.
2. Write a test that proves `SET` (not `LOCAL`) leaks across pooled connections.
3. Add a `DISCARD ALL` on `client.release()` as defense-in-depth.
4. Implement JWT-based tenant extraction instead of `x-tenant-id` header.
5. Query `pg_policies` to list all active policies at runtime in `/health`.

---

## Continue to Phase 2

Phase 1 secured **data** with PostgreSQL RLS. Phase 2 secures **compute** with Kubernetes namespaces, quotas, HPA, and network policies.

**[docs/PHASE2-KUBERNETES.md](./PHASE2-KUBERNETES.md)** — compute isolation, noisy neighbor experiments, and production orchestration patterns.

## Continue to Phase 3

Phase 3 adds **Redis caching** and **distributed per-tenant rate limiting** on top of the RLS + Kubernetes foundation.

**[docs/PHASE3-REDIS.md](./PHASE3-REDIS.md)** — cache-aside pattern, token bucket rate limiting, multi-pod safety, and load tests.

## Continue to Phase 4

Phase 4 adds **async background jobs** with **RabbitMQ** and **fair-share scheduling** so no tenant can monopolize worker capacity.

**[docs/PHASE4-RABBITMQ.md](./PHASE4-RABBITMQ.md)** — topic exchange, per-tenant queues, weighted round-robin workers, retry/DLQ, and load tests.

---

*Built for learning. Run the code, break it with failure injection flags, read the logs, and inspect `pg_policies` in psql.*
