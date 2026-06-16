import { Controller, Get } from '@nestjs/common';
import { PostgresService } from '../database/postgres.service';

@Controller('health')
export class HealthController {
  constructor(private readonly db: PostgresService) {}

  @Get()
  async check() {
    const health = await this.db.healthCheck();
    return {
      status: health.ok ? 'ok' : 'degraded',
      rls: health.rls,
      failureInjection: {
        missingTenant: process.env.FAILURE_INJECT_MISSING_TENANT === 'true',
        superuser: process.env.FAILURE_INJECT_SUPERUSER === 'true',
        disableRls: process.env.FAILURE_INJECT_DISABLE_RLS === 'true',
      },
    };
  }
}
