/**
 * Strict job message contract for RabbitMQ payloads.
 * All fields must be JSON-serializable; handlers must be idempotent by `id`.
 */
export type JobType = 'export' | 'email' | 'report';

export type JobStatus =
  | 'pending'
  | 'processing'
  | 'success'
  | 'failed'
  | 'retry'
  | 'dlq';

export interface JobMessage {
  id: string;
  tenantId: string;
  type: JobType;
  payload: Record<string, unknown>;
  priority?: number;
  createdAt: number;
}

export interface JobQueuedResponse {
  status: 'queued';
  jobId: string;
}

export interface BufferedJob {
  message: JobMessage;
  raw: Buffer;
  deliveryTag: number;
  channelIndex: number;
  retryCount: number;
}
