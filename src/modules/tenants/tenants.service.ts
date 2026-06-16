import { Injectable } from '@nestjs/common';
import { PostgresService } from '../../database/postgres.service';
import { CreateTenantDto } from '../../common/dto';

export interface Tenant {
  id: string;
  name: string;
  created_at: Date;
}

@Injectable()
export class TenantsService {
  constructor(private readonly db: PostgresService) {}

  async create(dto: CreateTenantDto, requestId?: string): Promise<Tenant> {
    return this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<Tenant>(
        `INSERT INTO tenants (name) VALUES ($1) RETURNING id, name, created_at`,
        [dto.name],
      );
      return rows[0];
    }, { requestId, operation: 'create_tenant' });
  }

  async findAll(requestId?: string): Promise<Tenant[]> {
    return this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<Tenant>(
        `SELECT id, name, created_at FROM tenants ORDER BY created_at`,
      );
      return rows;
    }, { requestId, operation: 'list_tenants' });
  }
}
