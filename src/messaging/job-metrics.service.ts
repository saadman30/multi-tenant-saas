import { Injectable } from '@nestjs/common';

/**
 * In-process Prometheus text metrics for jobs.
 * Workers expose /metrics; API can aggregate publish-side counters.
 */
@Injectable()
export class JobMetricsService {
  private jobsPublished = 0;
  private publishFailures = 0;
  private backpressureRejections = 0;
  private jobsProcessed = 0;
  private jobsSucceeded = 0;
  private jobsFailed = 0;
  private jobsRetried = 0;
  private dlqMessages = 0;
  private processingLatencyMs: number[] = [];
  private readonly queueDepthByTenant = new Map<string, number>();
  private readonly publishedByTenant = new Map<string, number>();
  private readonly processedByTenant = new Map<string, number>();

  incrementJobsPublished(tenantId: string, _type: string): void {
    this.jobsPublished += 1;
    this.publishedByTenant.set(tenantId, (this.publishedByTenant.get(tenantId) || 0) + 1);
  }

  incrementPublishFailures(tenantId: string): void {
    this.publishFailures += 1;
    this.publishedByTenant.set(tenantId, this.publishedByTenant.get(tenantId) || 0);
  }

  incrementBackpressureRejections(tenantId: string): void {
    this.backpressureRejections += 1;
    this.publishedByTenant.set(tenantId, this.publishedByTenant.get(tenantId) || 0);
  }

  recordJobProcessed(tenantId: string, latencyMs: number, success: boolean): void {
    this.jobsProcessed += 1;
    this.processedByTenant.set(tenantId, (this.processedByTenant.get(tenantId) || 0) + 1);
    this.processingLatencyMs.push(latencyMs);
    if (this.processingLatencyMs.length > 1000) {
      this.processingLatencyMs.shift();
    }
    if (success) {
      this.jobsSucceeded += 1;
    } else {
      this.jobsFailed += 1;
    }
  }

  incrementRetries(): void {
    this.jobsRetried += 1;
  }

  incrementDlq(): void {
    this.dlqMessages += 1;
  }

  setQueueDepth(tenantId: string, depth: number): void {
    this.queueDepthByTenant.set(tenantId, depth);
  }

  toPrometheusText(): string {
    const lines: string[] = [];

    const addCounter = (name: string, help: string, value: number) => {
      lines.push(`# HELP ${name} ${help}`);
      lines.push(`# TYPE ${name} counter`);
      lines.push(`${name} ${value}`);
    };

    const addGauge = (name: string, help: string, value: number, labels?: string) => {
      lines.push(`# HELP ${name} ${help}`);
      lines.push(`# TYPE ${name} gauge`);
      lines.push(labels ? `${name}{${labels}} ${value}` : `${name} ${value}`);
    };

    addCounter('jobs_published_total', 'Jobs published to RabbitMQ', this.jobsPublished);
    addCounter('jobs_publish_failures_total', 'Failed publish attempts', this.publishFailures);
    addCounter(
      'jobs_backpressure_rejections_total',
      'Jobs rejected due to queue depth',
      this.backpressureRejections,
    );
    addCounter('jobs_processed_total', 'Jobs processed by workers', this.jobsProcessed);
    addCounter('jobs_succeeded_total', 'Jobs completed successfully', this.jobsSucceeded);
    addCounter('jobs_failed_total', 'Jobs that failed processing', this.jobsFailed);
    addCounter('jobs_retried_total', 'Job retry attempts', this.jobsRetried);
    addCounter('jobs_dlq_total', 'Messages sent to DLQ', this.dlqMessages);

    for (const [tenantId, depth] of this.queueDepthByTenant.entries()) {
      addGauge(
        'jobs_queue_depth',
        'Current RabbitMQ queue depth per tenant',
        depth,
        `tenant_id="${tenantId}"`,
      );
    }

    if (this.processingLatencyMs.length > 0) {
      const sorted = [...this.processingLatencyMs].sort((a, b) => a - b);
      const p50 = sorted[Math.floor(sorted.length * 0.5)] || 0;
      const p99 = sorted[Math.floor(sorted.length * 0.99)] || 0;
      addGauge('jobs_processing_latency_ms_p50', 'p50 job processing latency', p50);
      addGauge('jobs_processing_latency_ms_p99', 'p99 job processing latency', p99);
    }

    return `${lines.join('\n')}\n`;
  }
}
