import {
  Injectable,
  NestMiddleware,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { PostgresService } from '../database/postgres.service';
import { TENANT_HEADER } from '../common/config';
import { rootLogger } from '../common/logger';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Routes that don't require tenant context */
const TENANT_EXEMPT_PATHS = new Set(['/tenants', '/health']);

@Injectable()
export class TenantMiddleware implements NestMiddleware {
  private readonly logger = rootLogger.child({ component: 'TenantMiddleware' });

  constructor(private readonly db: PostgresService) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const path = req.baseUrl || req.path;

    if (TENANT_EXEMPT_PATHS.has(path)) {
      return next();
    }

    const tenantId = req.headers[TENANT_HEADER] as string | undefined;

    if (!tenantId) {
      this.logger.warn('missing_tenant_header', {
        requestId: req.ctx?.requestId,
        path,
      });
      throw new BadRequestException(
        `Missing required header: ${TENANT_HEADER}`,
      );
    }

    if (!UUID_REGEX.test(tenantId)) {
      throw new BadRequestException('Invalid tenant ID format (expected UUID)');
    }

    const exists = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query(
        'SELECT id FROM tenants WHERE id = $1',
        [tenantId],
      );
      return rows.length > 0;
    }, { requestId: req.ctx?.requestId, operation: 'validate_tenant' });

    if (!exists) {
      throw new NotFoundException(`Tenant not found: ${tenantId}`);
    }

    req.ctx.tenantId = tenantId;

    this.logger.info('tenant_context_set', {
      requestId: req.ctx.requestId,
      tenantId,
      method: req.method,
      path,
    });

    next();
  }
}
