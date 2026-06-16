import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PostgresService } from '../../database/postgres.service';
import { JobPublisher } from '../../messaging/job.publisher';
import { JobMessage, JobQueuedResponse, JobStatus, JobType } from '../../messaging/job.types';
import { rootLogger } from '../../common/logger';

export interface BackgroundJobRecord {
  id: string;
  tenant_id: string;
  type: JobType;
  status: JobStatus;
  payload: Record<string, unknown>;
  priority: number;
  retry_count: number;
  error: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}

@Injectable()
export class JobsService {
  private readonly logger = rootLogger.child({ component: 'JobsService' });

  constructor(
    private readonly db: PostgresService,
    private readonly publisher: JobPublisher,
  ) {}

  async enqueue(
    tenantId: string,
    type: JobType,
    payload: Record<string, unknown>,
    requestId?: string,
  ): Promise<JobQueuedResponse> {
    const job = await this.db.withTenant(
      tenantId,
      async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO background_jobs (id, tenant_id, type, status, payload)
           VALUES (gen_random_uuid(), $1, $2, 'pending', $3::jsonb)
           RETURNING id`,
          [tenantId, type, JSON.stringify(payload)],
        );
        return rows[0];
      },
      { tenantId, requestId, operation: 'enqueue_job' },
    );

    await this.publisher.publish(tenantId, type, payload, {
      jobId: job.id,
      requestId,
    });

    return { status: 'queued', jobId: job.id };
  }

  async findOne(
    tenantId: string,
    jobId: string,
    requestId?: string,
  ): Promise<BackgroundJobRecord> {
    return this.db.withTenant(
      tenantId,
      async (client) => {
        const { rows } = await client.query<BackgroundJobRecord>(
          `SELECT id, tenant_id, type, status, payload, priority, retry_count,
                  error, created_at, updated_at, started_at, completed_at
           FROM background_jobs
           WHERE id = $1`,
          [jobId],
        );

        if (rows.length === 0) {
          throw new NotFoundException(`Job ${jobId} not found`);
        }

        return rows[0];
      },
      { tenantId, requestId, operation: 'get_job' },
    );
  }

  async updateStatus(
    tenantId: string,
    jobId: string,
    status: JobStatus,
    meta: {
      error?: string;
      retryCount?: number;
      requestId?: string;
    } = {},
  ): Promise<void> {
    await this.db.withTenant(
      tenantId,
      async (client) => {
        await client.query(
          `UPDATE background_jobs
           SET status = $2,
               error = COALESCE($3, error),
               retry_count = COALESCE($4, retry_count),
               started_at = CASE
                 WHEN $2 = 'processing' AND started_at IS NULL THEN now()
                 ELSE started_at
               END,
               completed_at = CASE
                 WHEN $2 IN ('success', 'failed', 'dlq') THEN now()
                 ELSE completed_at
               END
           WHERE id = $1`,
          [jobId, status, meta.error ?? null, meta.retryCount ?? null],
        );
      },
      { tenantId, requestId: meta.requestId, operation: 'update_job_status' },
    );
  }

  async isAlreadyCompleted(tenantId: string, jobId: string): Promise<boolean> {
    const row = await this.db.withTenant(
      tenantId,
      async (client) => {
        const { rows } = await client.query<{ status: JobStatus }>(
          `SELECT status FROM background_jobs WHERE id = $1`,
          [jobId],
        );
        return rows[0] ?? null;
      },
      { tenantId, operation: 'job_idempotency_check' },
    );

    return row?.status === 'success';
  }

  parseJobMessage(content: Buffer): JobMessage {
    const parsed = JSON.parse(content.toString('utf8')) as JobMessage;
    if (!parsed.id || !parsed.tenantId || !parsed.type) {
      throw new Error('Invalid job message: missing id, tenantId, or type');
    }
    return parsed;
  }
}
