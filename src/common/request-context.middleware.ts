import { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { REQUEST_ID_HEADER } from './config';

export interface RequestContext {
  requestId: string;
  tenantId?: string;
  startTime: number;
}

declare global {
  namespace Express {
    interface Request {
      ctx: RequestContext;
    }
  }
}

export function requestContextMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const requestId =
    (req.headers[REQUEST_ID_HEADER] as string) || randomUUID();

  req.ctx = {
    requestId,
    startTime: Date.now(),
  };

  res.setHeader(REQUEST_ID_HEADER, requestId);
  next();
}
