import { RateLimitService } from './rate-limit.service';
import { RedisService } from '../redis/redis.service';

const TENANT_A = 'aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee';
const TENANT_B = 'bbbbbbbb-bbbb-4ccc-dddd-eeeeeeeeeeee';

describe('RateLimitService', () => {
  let service: RateLimitService;
  let redis: jest.Mocked<Pick<RedisService, 'eval'>>;

  beforeEach(() => {
    process.env.RATE_LIMIT_CAPACITY = '100';
    process.env.RATE_LIMIT_WINDOW_MS = '60000';
    process.env.RATE_LIMIT_FAIL_MODE = 'open';

    redis = { eval: jest.fn() };
    service = new RateLimitService(redis as unknown as RedisService);
  });

  afterEach(() => {
    delete process.env.RATE_LIMIT_CAPACITY;
    delete process.env.RATE_LIMIT_WINDOW_MS;
    delete process.env.RATE_LIMIT_FAIL_MODE;
  });

  it('allows requests when tokens remain', async () => {
    redis.eval.mockResolvedValue([1, 99]);

    const result = await service.consume(TENANT_A, 'req-1');

    expect(result).toEqual({ allowed: true, remaining: 99 });
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      `rate_limit:${TENANT_A}`,
      100,
      60000,
      expect.any(Number),
      1,
    );
  });

  it('blocks the 101st request when bucket is empty', async () => {
    redis.eval.mockResolvedValue([0, 0]);

    const result = await service.consume(TENANT_A, 'req-101');

    expect(result).toEqual({ allowed: false, remaining: 0 });
  });

  it('uses separate Redis keys per tenant', async () => {
    redis.eval.mockResolvedValue([1, 50]);

    await service.consume(TENANT_A);
    await service.consume(TENANT_B);

    expect(redis.eval).toHaveBeenNthCalledWith(
      1,
      expect.any(String),
      1,
      `rate_limit:${TENANT_A}`,
      expect.anything(),
      expect.anything(),
      expect.anything(),
      1,
    );
    expect(redis.eval).toHaveBeenNthCalledWith(
      2,
      expect.any(String),
      1,
      `rate_limit:${TENANT_B}`,
      expect.anything(),
      expect.anything(),
      expect.anything(),
      1,
    );
  });

  it('fails open when Redis is unavailable', async () => {
    redis.eval.mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await service.consume(TENANT_A);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(100);
  });

  it('fails closed when configured and Redis is unavailable', async () => {
    process.env.RATE_LIMIT_FAIL_MODE = 'closed';
    service = new RateLimitService(redis as unknown as RedisService);
    redis.eval.mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await service.consume(TENANT_A);

    expect(result).toEqual({ allowed: false, remaining: 0 });
  });
});
