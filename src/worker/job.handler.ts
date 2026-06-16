import { Injectable } from '@nestjs/common';
import { PostgresService } from '../database/postgres.service';
import { rootLogger } from '../common/logger';
import { JobMessage } from '../messaging/job.types';
import { JobsService } from '../modules/jobs/jobs.service';

/**
 * Routes jobs by type and enforces idempotency.
 * Handlers run inside withTenant() — workers have no HTTP middleware.
 */
@Injectable()
export class JobHandler {
  private readonly logger = rootLogger.child({ component: 'JobHandler' });

  constructor(
    private readonly db: PostgresService,
    private readonly jobsService: JobsService,
  ) {}

  async handle(job: JobMessage, requestId?: string): Promise<void> {
    if (await this.jobsService.isAlreadyCompleted(job.tenantId, job.id)) {
      this.logger.info('job_idempotent_skip', {
        jobId: job.id,
        tenantId: job.tenantId,
      });
      return;
    }

    await this.jobsService.updateStatus(job.tenantId, job.id, 'processing', {
      requestId,
    });

    switch (job.type) {
      case 'export':
        await this.handleExport(job, requestId);
        break;
      case 'email':
        await this.handleEmail(job, requestId);
        break;
      case 'report':
        await this.handleReport(job, requestId);
        break;
      default:
        throw new Error(`Unknown job type: ${job.type as string}`);
    }

    await this.jobsService.updateStatus(job.tenantId, job.id, 'success', {
      requestId,
    });
  }

  private async handleExport(job: JobMessage, requestId?: string): Promise<void> {
    const format = String(job.payload.format ?? 'csv');

    await this.db.withTenant(
      job.tenantId,
      async (client) => {
        const { rows } = await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM tasks`,
        );
        const taskCount = parseInt(rows[0]?.count ?? '0', 10);

        this.logger.info('export_job_completed', {
          jobId: job.id,
          tenantId: job.tenantId,
          format,
          taskCount,
          requestId,
        });

        // Simulated long-running export work
        await this.simulateWork(50);
      },
      { tenantId: job.tenantId, requestId, operation: 'job_export' },
    );
  }

  private async handleEmail(job: JobMessage, requestId?: string): Promise<void> {
    const to = String(job.payload.to ?? '');
    const subject = String(job.payload.subject ?? '');

    this.logger.info('email_job_completed', {
      jobId: job.id,
      tenantId: job.tenantId,
      to,
      subject,
      requestId,
    });

    await this.simulateWork(30);
  }

  private async handleReport(job: JobMessage, requestId?: string): Promise<void> {
    const reportType = String(job.payload.reportType ?? 'summary');

    await this.db.withTenant(
      job.tenantId,
      async (client) => {
        const { rows } = await client.query<{ status: string; count: string }>(
          `SELECT status, COUNT(*)::text AS count
           FROM tasks
           GROUP BY status`,
        );

        this.logger.info('report_job_completed', {
          jobId: job.id,
          tenantId: job.tenantId,
          reportType,
          breakdown: rows,
          requestId,
        });

        await this.simulateWork(80);
      },
      { tenantId: job.tenantId, requestId, operation: 'job_report' },
    );
  }

  private simulateWork(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
