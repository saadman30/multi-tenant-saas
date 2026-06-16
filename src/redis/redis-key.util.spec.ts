import { buildRedisKey, buildRateLimitKey } from './redis-key.util';

describe('buildRedisKey', () => {
  it('builds tenant-scoped keys with identifier', () => {
    expect(buildRedisKey('tenant_a', 'user', '123')).toBe('tenant_a:user:123');
    expect(buildRedisKey('tenant_b', 'tasks', 'list')).toBe('tenant_b:tasks:list');
  });

  it('builds tenant-scoped keys without identifier', () => {
    expect(buildRedisKey('tenant_a', 'rate_limit')).toBe('tenant_a:rate_limit');
  });
});

describe('buildRateLimitKey', () => {
  it('uses dedicated rate_limit namespace', () => {
    expect(buildRateLimitKey('aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee')).toBe(
      'rate_limit:aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee',
    );
  });
});
