import { Controller, Get } from '@nestjs/common';
import { PostgresService } from './database/postgres.service';
import { RedisService } from './redis/redis.service';
import { cacheConfig, rateLimitConfig } from './common/config';

@Controller('health')
export class HealthController {
  constructor(
    private readonly db: PostgresService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  async check() {
    const health = await this.db.healthCheck();
    const redisOk = await this.redis.ping();
    const cache = cacheConfig();
    const rateLimit = rateLimitConfig();

    return {
      status: health.ok && redisOk ? 'ok' : 'degraded',
      rls: health.rls,
      redis: { ok: redisOk },
      cache: {
        tasksEnabled: cache.tasksEnabled,
        tasksTtlSeconds: cache.tasksTtlSeconds,
      },
      rateLimit: {
        capacity: rateLimit.capacity,
        windowMs: rateLimit.windowMs,
        failMode: rateLimit.failMode,
      },
      failureInjection: {
        missingTenant: process.env.FAILURE_INJECT_MISSING_TENANT === 'true',
        superuser: process.env.FAILURE_INJECT_SUPERUSER === 'true',
        disableRls: process.env.FAILURE_INJECT_DISABLE_RLS === 'true',
      },
    };
  }
}
