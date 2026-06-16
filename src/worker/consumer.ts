import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Channel, ConsumeMessage } from 'amqplib';
import { rabbitmqConfig, workerConfig } from '../common/config';
import { rootLogger } from '../common/logger';
import { JobMetricsService } from '../messaging/job-metrics.service';
import { BufferedJob } from '../messaging/job.types';
import {
  JOBS_DLQ_EXCHANGE,
  JOBS_DLQ_ROUTING_KEY,
  JOBS_EXCHANGE,
  buildRoutingKey,
  buildTenantQueueName,
} from '../messaging/rabbitmq.constants';
import { QueueSetupService } from '../messaging/queue-setup.service';
import { RabbitMQService } from '../messaging/rabbitmq.service';
import { JobsService } from '../modules/jobs/jobs.service';
import { PostgresService } from '../database/postgres.service';
import { JobHandler } from './job.handler';
import { FairShareScheduler } from './schedulers/fair-share.scheduler';

/**
 * Stateless RabbitMQ consumer pool.
 *
 * Workers scale horizontally — no local memory dependency for job ownership.
 * The broker is the source of truth: unacked messages are requeued on crash.
 * Fair-share scheduling happens in-process but buffers are fed from per-tenant queues.
 */
@Injectable()
export class WorkerConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = rootLogger.child({ component: 'WorkerConsumer' });
  private refreshTimer: NodeJS.Timeout | null = null;
  private activeConsumers = new Map<string, { channel: Channel; tag: string }>();

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly queueSetup: QueueSetupService,
    private readonly scheduler: FairShareScheduler,
    private readonly jobHandler: JobHandler,
    private readonly jobsService: JobsService,
    private readonly metrics: JobMetricsService,
    private readonly db: PostgresService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.queueSetup.setupTopology();
    this.scheduler.setProcessor((job) => this.processBufferedJob(job));
    await this.refreshTenantConsumers();
    this.refreshTimer = setInterval(
      () => void this.refreshTenantConsumers(),
      workerConfig().tenantRefreshIntervalMs,
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
    }

    for (const { channel, tag } of this.activeConsumers.values()) {
      try {
        await channel.cancel(tag);
        await channel.close();
      } catch {
        // ignore shutdown errors
      }
    }
    this.activeConsumers.clear();
  }

  private async refreshTenantConsumers(): Promise<void> {
    const tenants = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM tenants ORDER BY created_at`,
      );
      return rows.map((r) => r.id);
    });

    for (const tenantId of tenants) {
      if (this.activeConsumers.has(tenantId)) {
        this.scheduler.registerTenant(tenantId);
        continue;
      }

      await this.startConsumerForTenant(tenantId);
    }
  }

  private async startConsumerForTenant(tenantId: string): Promise<void> {
    const queueName = await this.queueSetup.ensureTenantQueue(tenantId);
    const channel = await this.rabbitmq.createConsumerChannel();
    const config = rabbitmqConfig();

    await channel.prefetch(config.prefetchCount);
    this.scheduler.registerTenant(tenantId);

    const { consumerTag } = await channel.consume(
      queueName,
      (msg) => {
        if (!msg) {
          return;
        }
        this.onMessage(tenantId, channel, msg);
      },
      { noAck: false },
    );

    this.activeConsumers.set(tenantId, { channel, tag: consumerTag });
    this.logger.info('tenant_consumer_started', { tenantId, queueName });
  }

  private onMessage(tenantId: string, channel: Channel, msg: ConsumeMessage): void {
    try {
      const job = this.jobsService.parseJobMessage(msg.content);
      const retryCount = this.getRetryCount(msg);

      const buffered: BufferedJob = {
        message: job,
        raw: msg.content,
        deliveryTag: msg.fields.deliveryTag,
        channelIndex: 0,
        retryCount,
      };

      // Attach channel reference for ack/nack in processor
      (buffered as BufferedJob & { _channel: Channel })._channel = channel;
      (buffered as BufferedJob & { _originalMsg: ConsumeMessage })._originalMsg = msg;

      this.scheduler.enqueue(tenantId, buffered);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.error('message_parse_failed', { tenantId, error });
      channel.nack(msg, false, false);
    }
  }

  private async processBufferedJob(job: BufferedJob): Promise<void> {
    const extended = job as BufferedJob & {
      _channel: Channel;
      _originalMsg: ConsumeMessage;
    };
    const channel = extended._channel;
    const msg = extended._originalMsg;
    const config = rabbitmqConfig();
    const start = Date.now();
    const { tenantId } = job.message;

    try {
      await this.jobHandler.handle(job.message, `worker-${job.message.id}`);

      channel.ack(msg);
      const latencyMs = Date.now() - start;
      this.metrics.recordJobProcessed(tenantId, latencyMs, true);
      this.metrics.setQueueDepth(
        tenantId,
        await this.queueSetup.getQueueDepth(buildTenantQueueName(tenantId)),
      );

      this.logger.info('job_processed', {
        jobId: job.message.id,
        tenantId,
        type: job.message.type,
        latencyMs,
        retryCount: job.retryCount,
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const nextRetry = job.retryCount + 1;

      this.logger.error('job_processing_failed', {
        jobId: job.message.id,
        tenantId,
        error,
        retryCount: job.retryCount,
        nextRetry,
      });

      if (nextRetry <= config.maxJobRetries) {
        await this.retryJob(job, nextRetry, error);
        channel.ack(msg);
        this.metrics.incrementRetries();
        await this.jobsService.updateStatus(tenantId, job.message.id, 'retry', {
          error,
          retryCount: nextRetry,
        });
      } else {
        await this.sendToDlq(job, error);
        channel.ack(msg);
        await this.jobsService.updateStatus(tenantId, job.message.id, 'dlq', {
          error,
          retryCount: nextRetry,
        });
        this.metrics.incrementDlq();
      }

      this.metrics.recordJobProcessed(tenantId, Date.now() - start, false);
    }
  }

  private async retryJob(
    job: BufferedJob,
    retryCount: number,
    error: string,
  ): Promise<void> {
    const config = rabbitmqConfig();
    const delayMs = config.retryBaseDelayMs * 2 ** (retryCount - 1);

    await new Promise((resolve) => setTimeout(resolve, delayMs));

    const channel = await this.rabbitmq.getConfirmChannel();
    const routingKey = buildRoutingKey(job.message.tenantId, job.message.type);

    await this.queueSetup.publishWithConfirm(
      channel,
      JOBS_EXCHANGE,
      routingKey,
      job.raw,
      {
        persistent: true,
        contentType: 'application/json',
        headers: {
          'x-tenant-id': job.message.tenantId,
          'x-job-id': job.message.id,
          'x-job-type': job.message.type,
          'x-retry-count': retryCount,
          'x-last-error': error,
        },
      },
    );

    this.logger.warn('job_requeued_for_retry', {
      jobId: job.message.id,
      tenantId: job.message.tenantId,
      retryCount,
      delayMs,
    });
  }

  private async sendToDlq(job: BufferedJob, error: string): Promise<void> {
    await this.queueSetup.publishToDlq(job.raw, {
      'x-tenant-id': job.message.tenantId,
      'x-job-id': job.message.id,
      'x-job-type': job.message.type,
      'x-retry-count': job.retryCount,
      'x-last-error': error,
    });

    this.logger.error('job_sent_to_dlq', {
      jobId: job.message.id,
      tenantId: job.message.tenantId,
      error,
    });
  }

  private getRetryCount(msg: ConsumeMessage): number {
    const header = msg.properties.headers?.['x-retry-count'];
    if (typeof header === 'number') {
      return header;
    }
    if (typeof header === 'string') {
      return parseInt(header, 10) || 0;
    }
    return 0;
  }
}
