import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import * as amqp from 'amqplib';
import { rabbitmqConfig } from '../common/config';
import { rootLogger } from '../common/logger';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type ConfirmChannel = amqp.ConfirmChannel;
type Channel = amqp.Channel;

@Injectable()
export class RabbitMQService implements OnModuleInit, OnModuleDestroy {
  private connection: AmqpConnection | null = null;
  private confirmChannel: ConfirmChannel | null = null;
  private consumerChannels: Channel[] = [];
  private reconnecting = false;
  private shuttingDown = false;
  private readonly logger = rootLogger.child({ component: 'RabbitMQService' });

  async onModuleInit(): Promise<void> {
    void this.connect();
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    await this.close();
  }

  isConnected(): boolean {
    return this.connection !== null && this.confirmChannel !== null;
  }

  async getConfirmChannel(): Promise<ConfirmChannel> {
    if (!this.confirmChannel) {
      await this.connect();
    }
    if (!this.confirmChannel) {
      throw new Error('RabbitMQ confirm channel is not available');
    }
    return this.confirmChannel;
  }

  async createConsumerChannel(): Promise<Channel> {
    if (!this.connection) {
      await this.connect();
    }
    if (!this.connection) {
      throw new Error('RabbitMQ connection is not available');
    }

    const channel = await this.connection.createChannel();
    this.consumerChannels.push(channel);
    return channel;
  }

  async ping(): Promise<boolean> {
    try {
      if (!this.connection) {
        return false;
      }
      const channel = await this.connection.createChannel();
      await channel.close();
      return true;
    } catch {
      return false;
    }
  }

  private async connect(): Promise<void> {
    if (this.shuttingDown) {
      return;
    }

    const config = rabbitmqConfig();
    let attempt = 0;

    while (!this.shuttingDown) {
      attempt += 1;
      try {
        this.connection = await amqp.connect(config.url);
        this.confirmChannel = await this.connection.createConfirmChannel();

        this.connection.on('error', (err) => {
          this.logger.error('rabbitmq_connection_error', { error: err.message });
        });

        this.connection.on('close', () => {
          this.logger.warn('rabbitmq_connection_closed');
          this.connection = null;
          this.confirmChannel = null;
          void this.scheduleReconnect();
        });

        this.logger.info('rabbitmq_connected', { url: this.maskUrl(config.url) });
        return;
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.logger.error('rabbitmq_connect_failed', { attempt, error });

        const maxAttempts = config.maxReconnectAttempts;
        if (maxAttempts > 0 && attempt >= maxAttempts) {
          throw new Error(`RabbitMQ connect failed after ${attempt} attempts`);
        }

        await this.sleep(config.reconnectDelayMs);
      }
    }
  }

  private async scheduleReconnect(): Promise<void> {
    if (this.shuttingDown || this.reconnecting) {
      return;
    }

    this.reconnecting = true;
    const config = rabbitmqConfig();

    try {
      await this.sleep(config.reconnectDelayMs);
      await this.connect();
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.error('rabbitmq_reconnect_failed', { error });
    } finally {
      this.reconnecting = false;
    }
  }

  private async close(): Promise<void> {
    for (const channel of this.consumerChannels) {
      try {
        await channel.close();
      } catch {
        // ignore shutdown errors
      }
    }
    this.consumerChannels = [];

    try {
      await this.confirmChannel?.close();
    } catch {
      // ignore
    }
    this.confirmChannel = null;

    try {
      await this.connection?.close();
    } catch {
      // ignore
    }
    this.connection = null;

    this.logger.info('rabbitmq_disconnected');
  }

  private maskUrl(url: string): string {
    return url.replace(/:\/\/([^:]+):([^@]+)@/, '://***:***@');
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
