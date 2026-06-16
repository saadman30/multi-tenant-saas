import { Injectable, NotFoundException } from '@nestjs/common';
import { PostgresService } from '../../database/postgres.service';
import { CreateTaskDto, UpdateTaskDto } from '../../common/dto';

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
  constructor(private readonly db: PostgresService) {}

  async create(
    tenantId: string,
    dto: CreateTaskDto,
    requestId?: string,
  ): Promise<Task> {
    return this.db.withTenant(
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
  }

  async findAll(tenantId: string, requestId?: string): Promise<Task[]> {
    return this.db.withTenant(
      tenantId,
      async (client) => {
        // Scenario E: developer forgets tenant filter — RLS still protects
        const { rows } = await client.query<Task>(
          `SELECT id, tenant_id, title, description, status, created_at, updated_at
           FROM tasks
           ORDER BY created_at DESC`,
        );
        return rows;
      },
      { requestId, tenantId, operation: 'list_tasks' },
    );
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
    return this.db.withTenant(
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
  }

  async remove(
    tenantId: string,
    id: string,
    requestId?: string,
  ): Promise<{ deleted: boolean }> {
    return this.db.withTenant(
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
  }
}
