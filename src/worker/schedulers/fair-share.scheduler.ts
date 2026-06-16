import { Injectable } from '@nestjs/common';
import { parseTenantWeights, rabbitmqConfig } from '../../common/config';
import { rootLogger } from '../../common/logger';
import { BufferedJob } from '../../messaging/job.types';

export type JobProcessor = (job: BufferedJob) => Promise<void>;

/**
 * Weighted round-robin scheduler across tenant job buffers.
 *
 * Without fairness, one tenant's flood would monopolize all worker capacity.
 * This scheduler ensures each tenant gets turns proportional to its weight:
 *   tenantA → tenantB → tenantC → tenantA → ...
 *
 * Optional weighted mode (TENANT_WEIGHTS env):
 *   MegaCorp (weight 5) gets 5 slots per round vs SmallTenant (weight 1).
 */
@Injectable()
export class FairShareScheduler {
  private readonly tenantBuffers = new Map<string, BufferedJob[]>();
  private readonly tenantWeights = new Map<string, number>();
  private readonly defaultWeight: number;
  private readonly logger = rootLogger.child({ component: 'FairShareScheduler' });
  private roundRobinOrder: string[] = [];
  private roundRobinIndex = 0;
  private processing = false;
  private processor: JobProcessor | null = null;

  constructor() {
    const config = rabbitmqConfig();
    this.defaultWeight = config.defaultTenantWeight;

    for (const [tenantId, weight] of parseTenantWeights().entries()) {
      this.tenantWeights.set(tenantId, weight);
    }
  }

  setProcessor(processor: JobProcessor): void {
    this.processor = processor;
  }

  registerTenant(tenantId: string): void {
    if (!this.tenantBuffers.has(tenantId)) {
      this.tenantBuffers.set(tenantId, []);
      this.rebuildRoundRobin();
    }
  }

  enqueue(tenantId: string, job: BufferedJob): void {
    this.registerTenant(tenantId);
    const buffer = this.tenantBuffers.get(tenantId)!;
    buffer.push(job);

    this.logger.info('job_buffered', {
      tenantId,
      jobId: job.message.id,
      bufferDepth: buffer.length,
    });

    void this.tick();
  }

  getBufferDepth(tenantId: string): number {
    return this.tenantBuffers.get(tenantId)?.length ?? 0;
  }

  getAllBufferDepths(): Record<string, number> {
    const depths: Record<string, number> = {};
    for (const [tenantId, buffer] of this.tenantBuffers.entries()) {
      depths[tenantId] = buffer.length;
    }
    return depths;
  }

  private rebuildRoundRobin(): void {
    const order: string[] = [];

    for (const tenantId of this.tenantBuffers.keys()) {
      const weight = this.tenantWeights.get(tenantId) ?? this.defaultWeight;
      for (let i = 0; i < weight; i += 1) {
        order.push(tenantId);
      }
    }

    this.roundRobinOrder = order;
    if (this.roundRobinIndex >= this.roundRobinOrder.length) {
      this.roundRobinIndex = 0;
    }
  }

  private async tick(): Promise<void> {
    if (this.processing || !this.processor || this.roundRobinOrder.length === 0) {
      return;
    }

    this.processing = true;

    try {
      let idleRounds = 0;
      const maxIdleRounds = this.roundRobinOrder.length;

      while (idleRounds < maxIdleRounds) {
        const tenantId = this.roundRobinOrder[this.roundRobinIndex];
        this.roundRobinIndex = (this.roundRobinIndex + 1) % this.roundRobinOrder.length;

        const buffer = this.tenantBuffers.get(tenantId);
        const job = buffer?.shift();

        if (!job) {
          idleRounds += 1;
          continue;
        }

        idleRounds = 0;
        await this.processor(job);
      }
    } finally {
      this.processing = false;

      const hasPending = [...this.tenantBuffers.values()].some((b) => b.length > 0);
      if (hasPending) {
        void this.tick();
      }
    }
  }
}
