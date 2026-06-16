#!/usr/bin/env node
/**
 * Seeds tenants for Kubernetes compute-isolation demos.
 * Creates Tenant A, B, C (pooled) and MegaCorp (dedicated).
 * Prints IDs for load-test scripts.
 */
const { Client } = require('pg');

const config = {
  host: process.env.DATABASE_HOST || 'postgres.platform.svc.cluster.local',
  port: parseInt(process.env.DATABASE_PORT || '5432', 10),
  database: process.env.DATABASE_NAME || 'multi_tenant_saas',
  user: process.env.DATABASE_ADMIN_USER || 'postgres',
  password: process.env.DATABASE_ADMIN_PASSWORD || 'postgres',
};

async function upsertTenant(client, name) {
  const existing = await client.query(
    'SELECT id FROM tenants WHERE name = $1',
    [name],
  );
  if (existing.rows.length > 0) {
    return existing.rows[0].id;
  }
  const inserted = await client.query(
    'INSERT INTO tenants (name) VALUES ($1) RETURNING id',
    [name],
  );
  return inserted.rows[0].id;
}

async function seed() {
  const client = new Client(config);
  await client.connect();

  await client.query('BEGIN');
  try {
    const tenantA = await upsertTenant(client, 'Tenant A');
    const tenantB = await upsertTenant(client, 'Tenant B');
    const tenantC = await upsertTenant(client, 'Tenant C');
    const megaCorp = await upsertTenant(client, 'MegaCorp');

    await client.query('COMMIT');

    console.log('K8s seed complete.');
    console.log('TENANT_A_ID=' + tenantA);
    console.log('TENANT_B_ID=' + tenantB);
    console.log('TENANT_C_ID=' + tenantC);
    console.log('MEGACORP_TENANT_ID=' + megaCorp);
    console.log('');
    console.log('Export these for load tests:');
    console.log(`export TENANT_A_ID=${tenantA}`);
    console.log(`export TENANT_B_ID=${tenantB}`);
    console.log(`export TENANT_C_ID=${tenantC}`);
    console.log(`export MEGACORP_TENANT_ID=${megaCorp}`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
