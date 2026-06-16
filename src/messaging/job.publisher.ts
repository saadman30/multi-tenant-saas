import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { rabbitmqConfig } from '../common/config';
import { rootLogger } from '../common/logger';
import { JobMessage, JobType } from './job.types';
import { JOBS_EXCHANGE, buildRoutingKey } from './rabbitmq.constants';
import { QueueSetupService } from './queue-setup.service';
import { RabbitMQService } from './rabbitmq.service';
import { JobMetricsService } from './job-metrics.service';

@Injectable()
export class JobPublisher {
  private readonly logger = rootLogger.child({ component: 'JobPublisher' });

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly queueSetup: QueueSetupService,
    private readonly metrics: JobMetricsService,
  ) {}

  async publish(
    tenantId: string,
    type: JobType,
    payload: Record<string, unknown>,
    options: { jobId?: string; priority?: number; requestId?: string } = {},
  ): Promise<JobMessage> {
    const config = rabbitmqConfig();
    const queueName = await this.queueSetup.ensureTenantQueue(tenantId);

    const depth = await this.queueSetup.getQueueDepth(queueName);
    this.metrics.setQueueDepth(tenantId, depth);

    if (depth >= config.maxQueueDepth) {
      this.metrics.incrementBackpressureRejections(tenantId);
      this.logger.warn('publish_backpressure_rejected', {
        tenantId,
        queueName,
        depth,
        maxQueueDepth: config.maxQueueDepth,
        requestId: options.requestId,
      });
      throw new ServiceUnavailableException(
        'Job queue is overloaded for this tenant. Try again later.',
      );
    }

    const job: JobMessage = {
      id: options.jobId || randomUUID(),
      tenantId,
      type,
      payload,
      priority: options.priority,
      createdAt: Date.now(),
    };

    const routingKey = buildRoutingKey(tenantId, type);
    const body = Buffer.from(JSON.stringify(job));

    await this.publishWithRetry(tenantId, routingKey, body, job, options.requestId);

    this.metrics.incrementJobsPublished(tenantId, type);
    this.logger.info('job_published', {
      jobId: job.id,
      tenantId,
      type,
      routingKey,
      requestId: options.requestId,
    });

    return job;
  }

  private async publishWithRetry(
    tenantId: string,
    routingKey: string,
    body: Buffer,
    job: JobMessage,
    requestId?: string,
  ): Promise<void> {
    const config = rabbitmqConfig();
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= config.publishMaxRetries; attempt += 1) {
      try {
        if (!this.rabbitmq.isConnected()) {
          throw new Error('RabbitMQ broker is not connected');
        }

        const channel = await this.rabbitmq.getConfirmChannel();
        await this.queueSetup.publishWithConfirm(
          channel,
          JOBS_EXCHANGE,
          routingKey,
          body,
          {
            persistent: true,
            contentType: 'application/json',
            headers: {
              'x-tenant-id': tenantId,
              'x-job-id': job.id,
              'x-job-type': job.type,
              'x-retry-count': 0,
            },
          },
        );
        return;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        this.logger.warn('publish_retry', {
          attempt,
          maxAttempts: config.publishMaxRetries,
          tenantId,
          jobId: job.id,
          error: lastError.message,
          requestId,
        });

        if (attempt < config.publishMaxRetries) {
          await this.sleep(config.publishRetryDelayMs * attempt);
        }
      }
    }

    this.metrics.incrementPublishFailures(tenantId);
    throw new ServiceUnavailableException(
      `Failed to publish job after ${config.publishMaxRetries} attempts: ${lastError?.message}`,
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
