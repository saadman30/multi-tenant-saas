import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { databaseConfig } from '../common/config';
import { rootLogger } from '../common/logger';

export type DbClient = PoolClient;

export interface QueryMeta {
  requestId?: string;
  tenantId?: string;
  operation?: string;
}

@Injectable()
export class PostgresService implements OnModuleInit, OnModuleDestroy {
  private pool!: Pool;
  private readonly logger = rootLogger.child({ component: 'PostgresService' });

  onModuleInit(): void {
    const config = databaseConfig();
    this.pool = new Pool({
      host: config.host,
      port: config.port,
      database: config.database,
      user: config.user,
      password: config.password,
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });

    this.pool.on('error', (err) => {
      this.logger.error('pool_background_error', { error: err.message });
    });

    this.logger.info('pool_initialized', {
      host: config.host,
      database: config.database,
      user: config.user,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
    this.logger.info('pool_closed');
  }

  /**
   * Production-safe tenant-scoped transaction.
   *
   * 1. CHECKOUT connection from pool (exclusive ownership)
   * 2. BEGIN transaction
   * 3. SET LOCAL app.current_tenant (transaction-scoped, auto-cleared on COMMIT/ROLLBACK)
   * 4. Execute callback
   * 5. COMMIT or ROLLBACK
   * 6. RELEASE connection back to pool
   *
   * SET LOCAL is critical: a plain SET would persist on the pooled
   * connection and leak tenant context to the next request.
   */
  async withTenant<T>(
    tenantId: string,
    fn: (client: DbClient) => Promise<T>,
    meta: QueryMeta = {},
  ): Promise<T> {
    if (!tenantId) {
      throw new Error(
        'Tenant context is required. Missing x-tenant-id header or invalid tenant.',
      );
    }

    if (process.env.FAILURE_INJECT_MISSING_TENANT === 'true') {
      return this.withoutTenant(fn, meta);
    }

    const client = await this.pool.connect();
    const start = Date.now();

    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL app.current_tenant = $1`, [tenantId]);

      const result = await fn(client);

      await client.query('COMMIT');

      this.logger.info('tenant_transaction_committed', {
        ...meta,
        tenantId,
        durationMs: Date.now() - start,
      });

      return result;
    } catch (err) {
      await client.query('ROLLBACK');

      this.logger.error('tenant_transaction_rolled_back', {
        ...meta,
        tenantId,
        durationMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      });

      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Bootstrap operations (e.g. POST /tenants) that don't need tenant context.
   * Still uses a transaction for consistency.
   */
  async withoutTenant<T>(
    fn: (client: DbClient) => Promise<T>,
    meta: QueryMeta = {},
  ): Promise<T> {
    const client = await this.pool.connect();
    const start = Date.now();

    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');

      this.logger.info('transaction_committed', {
        ...meta,
        durationMs: Date.now() - start,
      });

      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
    meta: QueryMeta = {},
  ): Promise<QueryResult<R>> {
    const start = Date.now();
    const result = await this.pool.query<R>(text, params);

    this.logger.info('pool_query', {
      ...meta,
      durationMs: Date.now() - start,
      rowCount: result.rowCount,
    });

    return result;
  }

  /** Health check — verifies connectivity and RLS monitoring view */
  async healthCheck(): Promise<{ ok: boolean; rls: QueryResultRow[] }> {
    const client = await this.pool.connect();
    try {
      await client.query('SELECT 1');
      const rls = await client.query('SELECT * FROM rls_status');
      return { ok: true, rls: rls.rows };
    } finally {
      client.release();
    }
  }
}
