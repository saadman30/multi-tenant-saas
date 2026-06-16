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
