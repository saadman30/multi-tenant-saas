export const JOBS_EXCHANGE = 'jobs.exchange';
export const JOBS_DLQ_EXCHANGE = 'jobs.dlq.exchange';
export const JOBS_DLQ_QUEUE = 'jobs.dlq.queue';
export const JOBS_DLQ_ROUTING_KEY = 'dlq';

export function buildRoutingKey(tenantId: string, jobType: string): string {
  return `tenant.${tenantId}.job.${jobType}`;
}

export function buildTenantQueueName(tenantId: string): string {
  return `queue.${tenantId}`;
}

export function parseTenantIdFromQueue(queueName: string): string | null {
  const prefix = 'queue.';
  if (!queueName.startsWith(prefix)) {
    return null;
  }
  return queueName.slice(prefix.length);
}
