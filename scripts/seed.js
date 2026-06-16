#!/usr/bin/env node
/**
 * Seeds two tenants with users and tasks for security demonstrations.
 */
const { Client } = require('pg');

require('dotenv').config?.();

const config = {
  host: process.env.DATABASE_HOST || 'localhost',
  port: parseInt(process.env.DATABASE_PORT || '5432', 10),
  database: process.env.DATABASE_NAME || 'multi_tenant_saas',
  user: process.env.DATABASE_ADMIN_USER || 'postgres',
  password: process.env.DATABASE_ADMIN_PASSWORD || 'postgres',
};

async function seed() {
  const client = new Client(config);
  await client.connect();

  await client.query('BEGIN');
  try {
    const tenantA = await client.query(
      `INSERT INTO tenants (name) VALUES ('Tenant A') RETURNING id`,
    );
    const tenantB = await client.query(
      `INSERT INTO tenants (name) VALUES ('Tenant B') RETURNING id`,
    );

    const idA = tenantA.rows[0].id;
    const idB = tenantB.rows[0].id;

    await client.query(
      `INSERT INTO users (tenant_id, email, name) VALUES
        ($1, 'a1@tenant-a.com', 'User A1'),
        ($1, 'a2@tenant-a.com', 'User A2'),
        ($2, 'b1@tenant-b.com', 'User B1'),
        ($2, 'b2@tenant-b.com', 'User B2')`,
      [idA, idB],
    );

    await client.query(
      `INSERT INTO tasks (tenant_id, title, description, status) VALUES
        ($1, 'Task A1', 'Tenant A task 1', 'open'),
        ($1, 'Task A2', 'Tenant A task 2', 'in_progress'),
        ($2, 'Task B1', 'Tenant B task 1', 'open'),
        ($2, 'Task B2', 'Tenant B task 2', 'done')`,
      [idA, idB],
    );

    await client.query('COMMIT');

    console.log('Seed complete.');
    console.log('Tenant A ID:', idA);
    console.log('Tenant B ID:', idB);
    console.log('\nUse these IDs as x-tenant-id header in API requests.');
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
