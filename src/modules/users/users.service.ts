import { Injectable, NotFoundException } from '@nestjs/common';
import { PostgresService } from '../../database/postgres.service';
import { CreateUserDto } from '../../common/dto';

export interface User {
  id: string;
  tenant_id: string;
  email: string;
  name: string;
  created_at: Date;
}

@Injectable()
export class UsersService {
  constructor(private readonly db: PostgresService) {}

  async create(
    tenantId: string,
    dto: CreateUserDto,
    requestId?: string,
  ): Promise<User> {
    return this.db.withTenant(
      tenantId,
      async (client) => {
        const { rows } = await client.query<User>(
          `INSERT INTO users (tenant_id, email, name)
           VALUES ($1, $2, $3)
           RETURNING id, tenant_id, email, name, created_at`,
          [tenantId, dto.email, dto.name],
        );
        return rows[0];
      },
      { requestId, tenantId, operation: 'create_user' },
    );
  }

  async findAll(tenantId: string, requestId?: string): Promise<User[]> {
    return this.db.withTenant(
      tenantId,
      async (client) => {
        // Intentionally no WHERE tenant_id — RLS enforces isolation
        const { rows } = await client.query<User>(
          `SELECT id, tenant_id, email, name, created_at FROM users ORDER BY created_at`,
        );
        return rows;
      },
      { requestId, tenantId, operation: 'list_users' },
    );
  }

  async findOne(
    tenantId: string,
    id: string,
    requestId?: string,
  ): Promise<User> {
    return this.db.withTenant(
      tenantId,
      async (client) => {
        const { rows } = await client.query<User>(
          `SELECT id, tenant_id, email, name, created_at FROM users WHERE id = $1`,
          [id],
        );
        if (!rows[0]) {
          throw new NotFoundException(`User not found: ${id}`);
        }
        return rows[0];
      },
      { requestId, tenantId, operation: 'get_user' },
    );
  }
}
