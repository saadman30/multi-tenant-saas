import { Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';
import { buildRateLimitKey } from '../redis/redis-key.util';
import { rateLimitConfig } from '../common/config';
import { rootLogger } from '../common/logger';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
}

/**
 * Distributed token-bucket rate limiter backed by Redis.
 *
 * Why in-memory rate limiting FAILS in Kubernetes:
 * - Each pod maintains its own counter in process memory.
 * - Traffic is load-balanced across pods, so each pod only sees a fraction
 *   of requests and allows more than the global limit.
 * - There is no shared state between replicas — a tenant can send 100 req/min
 *   to each of N pods and consume N × limit total throughput.
 *
 * Redis centralizes token state so every pod reads/writes the same bucket
 * for a given tenant, regardless of which pod handles the request.
 */
const TOKEN_BUCKET_SCRIPT = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local requested = tonumber(ARGV[4])

local tokens = tonumber(redis.call('HGET', key, 'tokens'))
local last_refill = tonumber(redis.call('HGET', key, 'last_refill'))

if tokens == nil then
  tokens = capacity
  last_refill = now
end

local elapsed = math.max(0, now - last_refill)
local refill = elapsed * (capacity / window_ms)
tokens = math.min(capacity, tokens + refill)

local allowed = 0
if tokens >= requested then
  tokens = tokens - requested
  allowed = 1
end

redis.call('HSET', key, 'tokens', tokens, 'last_refill', now)
redis.call('PEXPIRE', key, window_ms * 2)

return {allowed, math.floor(tokens)}
`;

@Injectable()
export class RateLimitService {
  private readonly logger = rootLogger.child({ component: 'RateLimitService' });
  private readonly config = rateLimitConfig();

  constructor(private readonly redis: RedisService) {}

  async consume(tenantId: string, requestId?: string): Promise<RateLimitResult> {
    const key = buildRateLimitKey(tenantId);
    const now = Date.now();

    try {
      const raw = (await this.redis.eval(
        TOKEN_BUCKET_SCRIPT,
        1,
        key,
        this.config.capacity,
        this.config.windowMs,
        now,
        1,
      )) as [number, number];

      const allowed = raw[0] === 1;
      const remaining = raw[1];

      this.logger.info(allowed ? 'rate_limit_allowed' : 'rate_limit_blocked', {
        tenantId,
        requestId,
        remaining,
        capacity: this.config.capacity,
      });

      return { allowed, remaining };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.error('rate_limit_redis_error', {
        tenantId,
        requestId,
        error,
        failMode: this.config.failMode,
      });

      if (this.config.failMode === 'closed') {
        return { allowed: false, remaining: 0 };
      }

      return { allowed: true, remaining: this.config.capacity };
    }
  }
}
