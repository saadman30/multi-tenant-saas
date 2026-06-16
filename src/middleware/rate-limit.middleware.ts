import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { rateLimitConfig } from '../common/config';
import { rootLogger } from '../common/logger';

/** Same exempt paths as TenantMiddleware — bootstrap and health probes skip limits */
const RATE_LIMIT_EXEMPT_PATHS = new Set(['/tenants', '/health']);

@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  private readonly logger = rootLogger.child({ component: 'RateLimitMiddleware' });
  private readonly config = rateLimitConfig();

  constructor(private readonly rateLimit: RateLimitService) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const path = req.baseUrl || req.path;

    if (RATE_LIMIT_EXEMPT_PATHS.has(path)) {
      return next();
    }

    const tenantId = req.ctx?.tenantId;
    if (!tenantId) {
      return next();
    }

    const result = await this.rateLimit.consume(tenantId, req.ctx?.requestId);

    if (!result.allowed) {
      const retryAfter = Math.ceil(this.config.windowMs / 1000);

      this.logger.warn('rate_limit_exceeded', {
        tenantId,
        requestId: req.ctx?.requestId,
        method: req.method,
        path,
        remaining: result.remaining,
      });

      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        retryAfter,
      });
      return;
    }

    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Limit', String(this.config.capacity));
    next();
  }
}
