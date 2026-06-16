#!/usr/bin/env node
/**
 * Security demonstration script — runs scenarios A–E from the tutorial.
 */
const { Client, Pool } = require('pg');

require('dotenv').config?.();

const base = {
  host: process.env.DATABASE_HOST || 'localhost',
  port: parseInt(process.env.DATABASE_PORT || '5432', 10),
  database: process.env.DATABASE_NAME || 'multi_tenant_saas',
};

async function getTenantIds(admin) {
  const { rows } = await admin.query(
    `SELECT id, name FROM tenants ORDER BY name`,
  );
  return rows;
}

async function withTenant(pool, tenantId, fn) {
  const client = await pool.connect();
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
}

async function demo() {
  const admin = new Client({
    ...base,
    user: process.env.DATABASE_ADMIN_USER || 'postgres',
    password: process.env.DATABASE_ADMIN_PASSWORD || 'postgres',
  });
  await admin.connect();

  const tenants = await getTenantIds(admin);
  if (tenants.length < 2) {
    console.error('Run npm run db:seed first.');
    process.exit(1);
  }

  const [tenantA, tenantB] = tenants;
  const pool = new Pool({
    ...base,
    user: process.env.DATABASE_USER || 'app_role',
    password: process.env.DATABASE_PASSWORD || 'app_role_password',
  });

  console.log('\n=== Scenario A & B: Tenant isolation on SELECT * ===\n');

  const tasksA = await withTenant(pool, tenantA.id, (c) =>
    c.query('SELECT id, title, tenant_id FROM tasks'),
  );
  console.log(`Tenant A sees ${tasksA.rows.length} tasks (no WHERE clause):`);
  tasksA.rows.forEach((r) => console.log(`  - ${r.title}`));

  const tasksB = await withTenant(pool, tenantB.id, (c) =>
    c.query('SELECT id, title, tenant_id FROM tasks'),
  );
  console.log(`\nTenant B sees ${tasksB.rows.length} tasks (no WHERE clause):`);
  tasksB.rows.forEach((r) => console.log(`  - ${r.title}`));

  console.log('\n=== Scenario D: Cross-tenant UPDATE blocked ===\n');

  try {
    await withTenant(pool, tenantA.id, (c) =>
      c.query(`UPDATE tasks SET tenant_id = $1 WHERE title = 'Task A1'`, [
        tenantB.id,
      ]),
    );
    console.log('UNEXPECTED: cross-tenant update succeeded');
  } catch (err) {
    console.log('Blocked as expected:', err.message.split('\n')[0]);
  }

  console.log('\n=== Missing tenant context: zero rows returned ===\n');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT count(*)::int AS cnt FROM tasks');
    console.log(`Without app.current_tenant: ${rows[0].cnt} tasks visible`);
    await client.query('COMMIT');
  } finally {
    client.release();
  }

  console.log('\n=== RLS status check ===\n');
  const { rows: rls } = await admin.query('SELECT * FROM rls_status');
  console.table(rls);

  await admin.end();
  await pool.end();
}

demo().catch((err) => {
  console.error(err);
  process.exit(1);
});
