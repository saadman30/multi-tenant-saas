import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { rootLogger } from './logger';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const message =
      exception instanceof HttpException
        ? exception.getResponse()
        : exception instanceof Error
          ? exception.message
          : 'Internal server error';

    const logger = rootLogger.child({
      requestId: request.ctx?.requestId,
      tenantId: request.ctx?.tenantId,
    });

    logger.error('request_failed', {
      method: request.method,
      path: request.path,
      status,
      error: typeof message === 'string' ? message : JSON.stringify(message),
    });

    response.status(status).json({
      statusCode: status,
      message: typeof message === 'string' ? message : (message as object),
      requestId: request.ctx?.requestId,
      timestamp: new Date().toISOString(),
    });
  }
}
