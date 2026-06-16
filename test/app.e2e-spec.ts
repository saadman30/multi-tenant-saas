import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { PostgresService } from '../src/database/postgres.service';
import { TENANT_HEADER } from '../src/common/config';

describe('Multi-tenant API (e2e)', () => {
  let app: INestApplication;
  let db: PostgresService;
  let tenantAId: string;
  let tenantBId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    db = app.get(PostgresService);

    const tenantA = await request(app.getHttpServer())
      .post('/tenants')
      .send({ name: 'E2E Tenant A' });
    tenantAId = tenantA.body.id;

    const tenantB = await request(app.getHttpServer())
      .post('/tenants')
      .send({ name: 'E2E Tenant B' });
    tenantBId = tenantB.body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('CRUD', () => {
    let taskId: string;

    it('POST /users creates user under tenant', async () => {
      const res = await request(app.getHttpServer())
        .post('/users')
        .set(TENANT_HEADER, tenantAId)
        .send({ email: 'e2e@test.com', name: 'E2E User' })
        .expect(201);

      expect(res.body.tenant_id).toBe(tenantAId);
    });

    it('POST /tasks creates task', async () => {
      const res = await request(app.getHttpServer())
        .post('/tasks')
        .set(TENANT_HEADER, tenantAId)
        .send({ title: 'E2E Task', description: 'test' })
        .expect(201);

      taskId = res.body.id;
      expect(res.body.tenant_id).toBe(tenantAId);
    });

    it('GET /tasks returns only tenant tasks', async () => {
      await request(app.getHttpServer())
        .post('/tasks')
        .set(TENANT_HEADER, tenantBId)
        .send({ title: 'Tenant B Task' });

      const resA = await request(app.getHttpServer())
        .get('/tasks')
        .set(TENANT_HEADER, tenantAId)
        .expect(200);

      expect(resA.body.every((t: { tenant_id: string }) => t.tenant_id === tenantAId)).toBe(true);
    });

    it('PATCH /tasks/:id updates task', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/tasks/${taskId}`)
        .set(TENANT_HEADER, tenantAId)
        .send({ status: 'done' })
        .expect(200);

      expect(res.body.status).toBe('done');
    });

    it('DELETE /tasks/:id removes task', async () => {
      await request(app.getHttpServer())
        .delete(`/tasks/${taskId}`)
        .set(TENANT_HEADER, tenantAId)
        .expect(200);
    });
  });

  describe('Security — RLS cross-tenant attacks', () => {
    let tenantATaskId: string;

    beforeAll(async () => {
      const res = await request(app.getHttpServer())
        .post('/tasks')
        .set(TENANT_HEADER, tenantAId)
        .send({ title: 'Security Test Task' });
      tenantATaskId = res.body.id;
    });

    it('Tenant B cannot GET Tenant A task by id', async () => {
      await request(app.getHttpServer())
        .get(`/tasks/${tenantATaskId}`)
        .set(TENANT_HEADER, tenantBId)
        .expect(404);
    });

    it('Tenant B cannot DELETE Tenant A task', async () => {
      await request(app.getHttpServer())
        .delete(`/tasks/${tenantATaskId}`)
        .set(TENANT_HEADER, tenantBId)
        .expect(404);

      const stillThere = await request(app.getHttpServer())
        .get(`/tasks/${tenantATaskId}`)
        .set(TENANT_HEADER, tenantAId)
        .expect(200);

      expect(stillThere.body.id).toBe(tenantATaskId);
    });

    it('RLS blocks cross-tenant UPDATE at database level', async () => {
      await expect(
        db.withTenant(tenantAId, async (client) => {
          await client.query(
            `UPDATE tasks SET tenant_id = $1 WHERE id = $2`,
            [tenantBId, tenantATaskId],
          );
        }),
      ).rejects.toThrow();
    });

    it('SELECT * without tenant context returns zero rows', async () => {
      const count = await db.withoutTenant(async (client) => {
        const { rows } = await client.query(
          'SELECT count(*)::int AS cnt FROM tasks',
        );
        return rows[0].cnt as number;
      });
      expect(count).toBe(0);
    });

    it('Tenant B DELETE FROM tasks only affects own rows', async () => {
      await db.withTenant(tenantBId, async (client) => {
        await client.query('DELETE FROM tasks');
      });

      const resA = await request(app.getHttpServer())
        .get('/tasks')
        .set(TENANT_HEADER, tenantAId)
        .expect(200);

      expect(resA.body.some((t: { id: string }) => t.id === tenantATaskId)).toBe(true);
    });
  });

  describe('Missing tenant header', () => {
    it('returns 400 without x-tenant-id', async () => {
      await request(app.getHttpServer()).get('/tasks').expect(400);
    });
  });
});
