import { Injectable, OnModuleInit } from '@nestjs/common';
import type { ConfirmChannel, Options } from 'amqplib';
import {
  JOBS_DLQ_EXCHANGE,
  JOBS_DLQ_QUEUE,
  JOBS_DLQ_ROUTING_KEY,
  JOBS_EXCHANGE,
  buildRoutingKey,
  buildTenantQueueName,
} from './rabbitmq.constants';
import { RabbitMQService } from './rabbitmq.service';
import { rootLogger } from '../common/logger';

@Injectable()
export class QueueSetupService implements OnModuleInit {
  private readonly logger = rootLogger.child({ component: 'QueueSetupService' });

  constructor(private readonly rabbitmq: RabbitMQService) {}

  async onModuleInit(): Promise<void> {
    await this.setupTopology();
  }

  async setupTopology(): Promise<void> {
    if (!this.rabbitmq.isConnected()) {
      this.logger.warn('rabbitmq_topology_deferred', {
        reason: 'broker not connected yet',
      });
      return;
    }

    const channel = await this.rabbitmq.getConfirmChannel();

    await channel.assertExchange(JOBS_EXCHANGE, 'topic', { durable: true });
    await channel.assertExchange(JOBS_DLQ_EXCHANGE, 'topic', { durable: true });

    await channel.assertQueue(JOBS_DLQ_QUEUE, { durable: true });
    await channel.bindQueue(
      JOBS_DLQ_QUEUE,
      JOBS_DLQ_EXCHANGE,
      JOBS_DLQ_ROUTING_KEY,
    );

    this.logger.info('rabbitmq_topology_ready', {
      exchange: JOBS_EXCHANGE,
      dlqExchange: JOBS_DLQ_EXCHANGE,
      dlqQueue: JOBS_DLQ_QUEUE,
    });
  }

  /**
   * Tenant-partitioned queue: one durable queue per tenant bound to jobs.exchange.
   * Poison messages route to jobs.dlq.exchange after handler nack/retry exhaustion.
   */
  async ensureTenantQueue(tenantId: string): Promise<string> {
    const channel = await this.rabbitmq.getConfirmChannel();
    const queueName = buildTenantQueueName(tenantId);
    const routingKey = buildRoutingKey(tenantId, '*');

    const queueOptions: Options.AssertQueue = {
      durable: true,
      arguments: {
        'x-dead-letter-exchange': JOBS_DLQ_EXCHANGE,
        'x-dead-letter-routing-key': JOBS_DLQ_ROUTING_KEY,
      },
    };

    await channel.assertQueue(queueName, queueOptions);
    await channel.bindQueue(queueName, JOBS_EXCHANGE, routingKey);

    return queueName;
  }

  async getQueueDepth(queueName: string): Promise<number> {
    const channel = await this.rabbitmq.getConfirmChannel();
    const { messageCount } = await channel.checkQueue(queueName);
    return messageCount;
  }

  async publishToDlq(
    payload: Buffer,
    headers: Record<string, unknown> = {},
  ): Promise<void> {
    const channel = await this.rabbitmq.getConfirmChannel();
    await this.publishWithConfirm(channel, JOBS_DLQ_EXCHANGE, JOBS_DLQ_ROUTING_KEY, payload, {
      persistent: true,
      headers,
    });
  }

  async publishWithConfirm(
    channel: ConfirmChannel,
    exchange: string,
    routingKey: string,
    content: Buffer,
    options: Options.Publish,
  ): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      channel.publish(exchange, routingKey, content, options, (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  }
}
