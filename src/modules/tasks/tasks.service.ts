import { Injectable, NotFoundException } from '@nestjs/common';
import { PostgresService } from '../../database/postgres.service';
import { RedisService } from '../../redis/redis.service';
import { buildRedisKey } from '../../redis/redis-key.util';
import { cacheConfig } from '../../common/config';
import { CreateTaskDto, UpdateTaskDto } from '../../common/dto';
import { rootLogger } from '../../common/logger';

export interface Task {
  id: string;
  tenant_id: string;
  title: string;
  description: string | null;
  status: string;
  created_at: Date;
  updated_at: Date;
}

@Injectable()
export class TasksService {
  private readonly logger = rootLogger.child({ component: 'TasksService' });
  private readonly cacheConfig = cacheConfig();

  constructor(
    private readonly db: PostgresService,
    private readonly redis: RedisService,
  ) {}

  private tasksListKey(tenantId: string): string {
    return buildRedisKey(tenantId, 'tasks', 'list');
  }

  private async invalidateTasksList(tenantId: string, requestId?: string): Promise<void> {
    const key = this.tasksListKey(tenantId);
    try {
      await this.redis.del(key);
      this.logger.info('cache_invalidate', { tenantId, requestId, key });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.warn('cache_invalidate_failed', { tenantId, requestId, key, error });
    }
  }

  async create(
    tenantId: string,
    dto: CreateTaskDto,
    requestId?: string,
  ): Promise<Task> {
    const task = await this.db.withTenant(
      tenantId,
      async (client) => {
        const { rows } = await client.query<Task>(
          `INSERT INTO tasks (tenant_id, title, description, status)
           VALUES ($1, $2, $3, COALESCE($4, 'open'))
           RETURNING id, tenant_id, title, description, status, created_at, updated_at`,
          [tenantId, dto.title, dto.description ?? null, dto.status ?? null],
        );
        return rows[0];
      },
      { requestId, tenantId, operation: 'create_task' },
    );

    await this.invalidateTasksList(tenantId, requestId);
    return task;
  }

  async findAll(tenantId: string, requestId?: string): Promise<Task[]> {
    const cacheKey = this.tasksListKey(tenantId);

    if (this.cacheConfig.tasksEnabled) {
      try {
        const cached = await this.redis.get(cacheKey);
        if (cached !== null) {
          this.logger.info('cache_hit', { tenantId, requestId, key: cacheKey });
          return JSON.parse(cached) as Task[];
        }
        this.logger.info('cache_miss', { tenantId, requestId, key: cacheKey });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.logger.warn('cache_read_failed', { tenantId, requestId, key: cacheKey, error });
      }
    }

    const tasks = await this.db.withTenant(
      tenantId,
      async (client) => {
        const { rows } = await client.query<Task>(
          `SELECT id, tenant_id, title, description, status, created_at, updated_at
           FROM tasks
           ORDER BY created_at DESC`,
        );
        return rows;
      },
      { requestId, tenantId, operation: 'list_tasks' },
    );

    if (this.cacheConfig.tasksEnabled) {
      try {
        await this.redis.set(
          cacheKey,
          JSON.stringify(tasks),
          this.cacheConfig.tasksTtlSeconds,
        );
        this.logger.info('cache_set', {
          tenantId,
          requestId,
          key: cacheKey,
          ttlSeconds: this.cacheConfig.tasksTtlSeconds,
          itemCount: tasks.length,
        });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.logger.warn('cache_write_failed', { tenantId, requestId, key: cacheKey, error });
      }
    }

    return tasks;
  }

  async findOne(
    tenantId: string,
    id: string,
    requestId?: string,
  ): Promise<Task> {
    return this.db.withTenant(
      tenantId,
      async (client) => {
        const { rows } = await client.query<Task>(
          `SELECT id, tenant_id, title, description, status, created_at, updated_at
           FROM tasks WHERE id = $1`,
          [id],
        );
        if (!rows[0]) {
          throw new NotFoundException(`Task not found: ${id}`);
        }
        return rows[0];
      },
      { requestId, tenantId, operation: 'get_task' },
    );
  }

  async update(
    tenantId: string,
    id: string,
    dto: UpdateTaskDto,
    requestId?: string,
  ): Promise<Task> {
    const task = await this.db.withTenant(
      tenantId,
      async (client) => {
        const fields: string[] = [];
        const values: unknown[] = [];
        let idx = 1;

        if (dto.title !== undefined) {
          fields.push(`title = $${idx++}`);
          values.push(dto.title);
        }
        if (dto.description !== undefined) {
          fields.push(`description = $${idx++}`);
          values.push(dto.description);
        }
        if (dto.status !== undefined) {
          fields.push(`status = $${idx++}`);
          values.push(dto.status);
        }

        if (fields.length === 0) {
          return this.findOne(tenantId, id, requestId);
        }

        values.push(id);
        const { rows } = await client.query<Task>(
          `UPDATE tasks SET ${fields.join(', ')}
           WHERE id = $${idx}
           RETURNING id, tenant_id, title, description, status, created_at, updated_at`,
          values,
        );

        if (!rows[0]) {
          throw new NotFoundException(`Task not found: ${id}`);
        }
        return rows[0];
      },
      { requestId, tenantId, operation: 'update_task' },
    );

    await this.invalidateTasksList(tenantId, requestId);
    return task;
  }

  async remove(
    tenantId: string,
    id: string,
    requestId?: string,
  ): Promise<{ deleted: boolean }> {
    const result = await this.db.withTenant(
      tenantId,
      async (client) => {
        const { rowCount } = await client.query(
          `DELETE FROM tasks WHERE id = $1`,
          [id],
        );
        if (!rowCount) {
          throw new NotFoundException(`Task not found: ${id}`);
        }
        return { deleted: true };
      },
      { requestId, tenantId, operation: 'delete_task' },
    );

    await this.invalidateTasksList(tenantId, requestId);
    return result;
  }
}
