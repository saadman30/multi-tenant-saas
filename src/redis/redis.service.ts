import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { redisConfig } from '../common/config';
import { rootLogger } from '../common/logger';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client!: Redis;
  private readonly logger = rootLogger.child({ component: 'RedisService' });

  onModuleInit(): void {
    const config = redisConfig();

    this.client = new Redis({
      host: config.host,
      port: config.port,
      password: config.password || undefined,
      db: config.db,
      lazyConnect: true,
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      connectTimeout: config.connectTimeoutMs,
      retryStrategy: (times) => {
        if (times > 10) {
          this.logger.error('redis_retry_exhausted', { attempts: times });
          return null;
        }
        const delay = Math.min(times * 200, 5_000);
        this.logger.warn('redis_retry', { attempt: times, delayMs: delay });
        return delay;
      },
    });

    this.client.on('connect', () => {
      this.logger.info('redis_connected', { host: config.host, port: config.port });
    });

    this.client.on('error', (err) => {
      this.logger.error('redis_client_error', { error: err.message });
    });

    this.client.connect().catch((err) => {
      this.logger.error('redis_initial_connect_failed', { error: err.message });
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.quit();
      this.logger.info('redis_disconnected');
    }
  }

  getClient(): Redis {
    return this.client;
  }

  async ping(): Promise<boolean> {
    try {
      const result = await this.client.ping();
      return result === 'PONG';
    } catch {
      return false;
    }
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.client.set(key, value, 'EX', ttlSeconds);
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  /**
   * Atomic Lua script execution — used by the token-bucket rate limiter.
   */
  async eval(
    script: string,
    numKeys: number,
    ...args: (string | number)[]
  ): Promise<unknown> {
    return this.client.eval(script, numKeys, ...args);
  }

  /**
   * Pipelined GET for bulk reads (reduces round-trips).
   */
  async mget(keys: string[]): Promise<(string | null)[]> {
    if (keys.length === 0) {
      return [];
    }
    return this.client.mget(...keys);
  }
}
