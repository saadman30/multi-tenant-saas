#!/usr/bin/env node
/**
 * Runs SQL migrations in order using the admin (postgres) connection.
 * Migrations must run as superuser to create roles and RLS policies.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

require('dotenv').config?.();

const config = {
  host: process.env.DATABASE_HOST || 'localhost',
  port: parseInt(process.env.DATABASE_PORT || '5432', 10),
  database: process.env.DATABASE_NAME || 'multi_tenant_saas',
  user: process.env.DATABASE_ADMIN_USER || 'postgres',
  password: process.env.DATABASE_ADMIN_PASSWORD || 'postgres',
};

const SQL_DIR = path.join(__dirname, '../src/database/sql');

async function migrate() {
  const client = new Client(config);
  await client.connect();

  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const files = fs
    .readdirSync(SQL_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const { rows } = await client.query(
      'SELECT 1 FROM schema_migrations WHERE filename = $1',
      [file],
    );
    if (rows.length > 0) {
      console.log(`skip  ${file}`);
      continue;
    }

    const sql = fs.readFileSync(path.join(SQL_DIR, file), 'utf8');
    console.log(`apply ${file}`);
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1)',
        [file],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }

  await client.end();
  console.log('Migrations complete.');
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
