import { TasksService, Task } from './tasks.service';
import { PostgresService } from '../../database/postgres.service';
import { RedisService } from '../../redis/redis.service';

const TENANT_A = 'aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee';
const TENANT_B = 'bbbbbbbb-bbbb-4ccc-dddd-eeeeeeeeeeee';

const sampleTasks: Task[] = [
  {
    id: 'task-1',
    tenant_id: TENANT_A,
    title: 'Task 1',
    description: null,
    status: 'open',
    created_at: new Date('2025-01-01'),
    updated_at: new Date('2025-01-01'),
  },
];

describe('TasksService cache', () => {
  let service: TasksService;
  let db: jest.Mocked<Pick<PostgresService, 'withTenant'>>;
  let redis: jest.Mocked<Pick<RedisService, 'get' | 'set' | 'del'>>;

  beforeEach(() => {
    process.env.CACHE_TASKS_ENABLED = 'true';

    db = { withTenant: jest.fn() };
    redis = {
      get: jest.fn(),
      set: jest.fn(),
      del: jest.fn(),
    };

    service = new TasksService(
      db as unknown as PostgresService,
      redis as unknown as RedisService,
    );
  });

  afterEach(() => {
    delete process.env.CACHE_TASKS_ENABLED;
  });

  it('returns cached tasks on cache hit without querying the database', async () => {
    redis.get.mockResolvedValue(JSON.stringify(sampleTasks));

    const result = await service.findAll(TENANT_A, 'req-1');

    expect(result).toEqual(sampleTasks);
    expect(redis.get).toHaveBeenCalledWith(`${TENANT_A}:tasks:list`);
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('queries the database on cache miss and stores the result', async () => {
    redis.get.mockResolvedValue(null);
    db.withTenant.mockImplementation(async (_tenantId, fn) => fn({} as any));

    const query = jest.fn().mockResolvedValue({ rows: sampleTasks });
    db.withTenant.mockImplementation(async (_tenantId, fn) =>
      fn({ query } as any),
    );

    const result = await service.findAll(TENANT_A, 'req-2');

    expect(result).toEqual(sampleTasks);
    expect(db.withTenant).toHaveBeenCalled();
    expect(redis.set).toHaveBeenCalledWith(
      `${TENANT_A}:tasks:list`,
      JSON.stringify(sampleTasks),
      expect.any(Number),
    );
  });

  it('invalidates the tasks list cache on create', async () => {
    db.withTenant.mockImplementation(async (_tenantId, fn) =>
      fn({
        query: jest.fn().mockResolvedValue({ rows: [sampleTasks[0]] }),
      } as any),
    );

    await service.create(TENANT_A, { title: 'New' }, 'req-3');

    expect(redis.del).toHaveBeenCalledWith(`${TENANT_A}:tasks:list`);
  });

  it('keeps tenant caches isolated', async () => {
    redis.get.mockResolvedValue(JSON.stringify(sampleTasks));

    await service.findAll(TENANT_A);
    await service.findAll(TENANT_B);

    expect(redis.get).toHaveBeenNthCalledWith(1, `${TENANT_A}:tasks:list`);
    expect(redis.get).toHaveBeenNthCalledWith(2, `${TENANT_B}:tasks:list`);
  });
});
