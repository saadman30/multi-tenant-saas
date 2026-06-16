import { Controller, Get, Header } from '@nestjs/common';
import { PostgresService } from './database/postgres.service';
import { RedisService } from './redis/redis.service';
import { RabbitMQService } from './messaging/rabbitmq.service';
import { JobMetricsService } from './messaging/job-metrics.service';
import { cacheConfig, rateLimitConfig, rabbitmqConfig } from './common/config';

@Controller('health')
export class HealthController {
  constructor(
    private readonly db: PostgresService,
    private readonly redis: RedisService,
    private readonly rabbitmq: RabbitMQService,
    private readonly jobMetrics: JobMetricsService,
  ) {}

  @Get()
  async check() {
    const health = await this.db.healthCheck();
    const redisOk = await this.redis.ping();
    const rabbitmqOk = await this.rabbitmq.ping();
    const cache = cacheConfig();
    const rateLimit = rateLimitConfig();
    const mq = rabbitmqConfig();

    return {
      status: health.ok && redisOk && rabbitmqOk ? 'ok' : 'degraded',
      rls: health.rls,
      redis: { ok: redisOk },
      rabbitmq: {
        ok: rabbitmqOk,
        maxQueueDepth: mq.maxQueueDepth,
        maxJobRetries: mq.maxJobRetries,
      },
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

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  getMetrics() {
    return this.jobMetrics.toPrometheusText();
  }
}
