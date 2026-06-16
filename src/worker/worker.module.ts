import { Module } from '@nestjs/common';
import { PostgresModule } from '../database/postgres.module';
import { RabbitMQModule } from '../messaging/rabbitmq.module';
import { JobsModule } from '../modules/jobs/jobs.module';
import { WorkerConsumer } from './consumer';
import { JobHandler } from './job.handler';
import { FairShareScheduler } from './schedulers/fair-share.scheduler';
import { WorkerMetricsController } from './worker-metrics.controller';

@Module({
  imports: [PostgresModule, RabbitMQModule, JobsModule],
  controllers: [WorkerMetricsController],
  providers: [WorkerConsumer, JobHandler, FairShareScheduler],
})
export class WorkerModule {}
