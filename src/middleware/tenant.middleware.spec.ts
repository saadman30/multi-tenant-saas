import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TenantMiddleware } from '../middleware/tenant.middleware';
import { PostgresService } from '../database/postgres.service';
import { TENANT_HEADER } from '../common/config';

function mockRequest(overrides: Partial<{
  headers: Record<string, string>;
  path: string;
  baseUrl: string;
  ctx: { requestId: string };
}> = {}) {
  return {
    headers: overrides.headers ?? {},
    path: overrides.path ?? '/users',
    baseUrl: overrides.baseUrl ?? '',
    ctx: overrides.ctx ?? { requestId: 'req-1', startTime: Date.now() },
    method: 'GET',
  } as any;
}

function mockResponse() {
  const res: any = {};
  res.setHeader = jest.fn();
  return res;
}

describe('TenantMiddleware', () => {
  let middleware: TenantMiddleware;
  let db: jest.Mocked<Pick<PostgresService, 'withoutTenant'>>;

  beforeEach(() => {
    db = { withoutTenant: jest.fn() };
    middleware = new TenantMiddleware(db as unknown as PostgresService);
  });

  it('skips tenant validation for /tenants', async () => {
    const next = jest.fn();
    await middleware.use(
      mockRequest({ path: '/tenants', baseUrl: '/tenants' }),
      mockResponse(),
      next,
    );
    expect(next).toHaveBeenCalled();
    expect(db.withoutTenant).not.toHaveBeenCalled();
  });

  it('throws when x-tenant-id is missing', async () => {
    const next = jest.fn();
    await expect(
      middleware.use(mockRequest(), mockResponse(), next),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws when tenant id is not a UUID', async () => {
    const next = jest.fn();
    await expect(
      middleware.use(
        mockRequest({ headers: { [TENANT_HEADER]: 'not-a-uuid' } }),
        mockResponse(),
        next,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws when tenant does not exist', async () => {
    db.withoutTenant.mockResolvedValue(false);
    const next = jest.fn();
    const tenantId = 'aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee';

    await expect(
      middleware.use(
        mockRequest({ headers: { [TENANT_HEADER]: tenantId } }),
        mockResponse(),
        next,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('sets tenantId on request context when valid', async () => {
    db.withoutTenant.mockResolvedValue(true);
    const next = jest.fn();
    const tenantId = 'aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee';
    const req = mockRequest({ headers: { [TENANT_HEADER]: tenantId } });

    await middleware.use(req, mockResponse(), next);

    expect(req.ctx.tenantId).toBe(tenantId);
    expect(next).toHaveBeenCalled();
  });
});
