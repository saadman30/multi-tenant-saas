export interface DatabaseConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

export const databaseConfig = (): DatabaseConfig => {
  const injectSuperuser = process.env.FAILURE_INJECT_SUPERUSER === 'true';

  return {
    host: process.env.DATABASE_HOST || 'localhost',
    port: parseInt(process.env.DATABASE_PORT || '5432', 10),
    database: process.env.DATABASE_NAME || 'multi_tenant_saas',
    user: injectSuperuser
      ? process.env.DATABASE_ADMIN_USER || 'postgres'
      : process.env.DATABASE_USER || 'app_role',
    password: injectSuperuser
      ? process.env.DATABASE_ADMIN_PASSWORD || 'postgres'
      : process.env.DATABASE_PASSWORD || 'app_role_password',
  };
};

export const TENANT_HEADER = 'x-tenant-id';
export const REQUEST_ID_HEADER = 'x-request-id';

export interface RedisConfig {
  host: string;
  port: number;
  password: string;
  db: number;
  connectTimeoutMs: number;
}

export const redisConfig = (): RedisConfig => ({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD || '',
  db: parseInt(process.env.REDIS_DB || '0', 10),
  connectTimeoutMs: parseInt(process.env.REDIS_CONNECT_TIMEOUT_MS || '5000', 10),
});

export interface CacheConfig {
  tasksEnabled: boolean;
  tasksTtlSeconds: number;
}

export const cacheConfig = (): CacheConfig => ({
  tasksEnabled: process.env.CACHE_TASKS_ENABLED !== 'false',
  tasksTtlSeconds: parseInt(process.env.CACHE_TASKS_TTL_SECONDS || '90', 10),
});

export type RateLimitFailMode = 'open' | 'closed';

export interface RateLimitConfig {
  capacity: number;
  windowMs: number;
  failMode: RateLimitFailMode;
}

export const rateLimitConfig = (): RateLimitConfig => ({
  capacity: parseInt(process.env.RATE_LIMIT_CAPACITY || '100', 10),
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
  failMode:
    process.env.RATE_LIMIT_FAIL_MODE === 'closed' ? 'closed' : 'open',
});

export interface RabbitMQConfig {
  url: string;
  reconnectDelayMs: number;
  maxReconnectAttempts: number;
  publishMaxRetries: number;
  publishRetryDelayMs: number;
  maxQueueDepth: number;
  prefetchCount: number;
  maxJobRetries: number;
  retryBaseDelayMs: number;
  defaultTenantWeight: number;
}

export const rabbitmqConfig = (): RabbitMQConfig => ({
  url: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
  reconnectDelayMs: parseInt(process.env.RABBITMQ_RECONNECT_DELAY_MS || '2000', 10),
  maxReconnectAttempts: parseInt(process.env.RABBITMQ_MAX_RECONNECT_ATTEMPTS || '0', 10),
  publishMaxRetries: parseInt(process.env.RABBITMQ_PUBLISH_MAX_RETRIES || '3', 10),
  publishRetryDelayMs: parseInt(process.env.RABBITMQ_PUBLISH_RETRY_DELAY_MS || '500', 10),
  maxQueueDepth: parseInt(process.env.RABBITMQ_MAX_QUEUE_DEPTH || '10000', 10),
  prefetchCount: parseInt(process.env.RABBITMQ_PREFETCH_COUNT || '1', 10),
  maxJobRetries: parseInt(process.env.JOB_MAX_RETRIES || '3', 10),
  retryBaseDelayMs: parseInt(process.env.JOB_RETRY_BASE_DELAY_MS || '1000', 10),
  defaultTenantWeight: parseInt(process.env.JOB_DEFAULT_TENANT_WEIGHT || '1', 10),
});

/**
 * Optional weighted fairness: TENANT_WEIGHTS=uuid1:5,uuid2:1
 * Higher weight = more scheduling slots per round (enterprise SLA).
 */
export function parseTenantWeights(): Map<string, number> {
  const raw = process.env.TENANT_WEIGHTS || '';
  const weights = new Map<string, number>();

  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const [tenantId, weightStr] = trimmed.split(':');
    const weight = parseInt(weightStr, 10);
    if (tenantId && Number.isFinite(weight) && weight > 0) {
      weights.set(tenantId, weight);
    }
  }

  return weights;
}

export interface WorkerConfig {
  metricsPort: number;
  tenantRefreshIntervalMs: number;
}

export const workerConfig = (): WorkerConfig => ({
  metricsPort: parseInt(process.env.WORKER_METRICS_PORT || '9090', 10),
  tenantRefreshIntervalMs: parseInt(
    process.env.WORKER_TENANT_REFRESH_INTERVAL_MS || '30000',
    10,
  ),
});
