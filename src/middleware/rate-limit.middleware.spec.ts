import { RateLimitMiddleware } from './rate-limit.middleware';
import { RateLimitService } from '../rate-limit/rate-limit.service';

function mockRequest(overrides: Partial<{
  headers: Record<string, string>;
  path: string;
  baseUrl: string;
  ctx: { requestId: string; tenantId?: string };
  method: string;
}> = {}) {
  return {
    headers: overrides.headers ?? {},
    path: overrides.path ?? '/tasks',
    baseUrl: overrides.baseUrl ?? '',
    ctx: overrides.ctx ?? { requestId: 'req-1', startTime: Date.now() },
    method: overrides.method ?? 'GET',
  } as any;
}

function mockResponse() {
  const res: any = {
    statusCode: 200,
  };
  res.status = jest.fn().mockImplementation((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn();
  return res;
}

describe('RateLimitMiddleware', () => {
  let middleware: RateLimitMiddleware;
  let rateLimit: jest.Mocked<Pick<RateLimitService, 'consume'>>;

  beforeEach(() => {
    rateLimit = { consume: jest.fn() };
    middleware = new RateLimitMiddleware(
      rateLimit as unknown as RateLimitService,
    );
  });

  it('skips rate limiting for /health', async () => {
    const next = jest.fn();
    await middleware.use(
      mockRequest({ path: '/health', baseUrl: '/health' }),
      mockResponse(),
      next,
    );
    expect(next).toHaveBeenCalled();
    expect(rateLimit.consume).not.toHaveBeenCalled();
  });

  it('continues when request is allowed', async () => {
    rateLimit.consume.mockResolvedValue({ allowed: true, remaining: 42 });
    const next = jest.fn();
    const res = mockResponse();
    const tenantId = 'aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee';

    await middleware.use(
      mockRequest({ ctx: { requestId: 'req-1', tenantId, startTime: Date.now() } }),
      res,
      next,
    );

    expect(next).toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', '42');
  });

  it('returns 429 when rate limit is exceeded', async () => {
    rateLimit.consume.mockResolvedValue({ allowed: false, remaining: 0 });
    const next = jest.fn();
    const res = mockResponse();
    const tenantId = 'aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee';

    await middleware.use(
      mockRequest({ ctx: { requestId: 'req-1', tenantId, startTime: Date.now() } }),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith({
      error: 'RATE_LIMIT_EXCEEDED',
      retryAfter: 60,
    });
  });
});
