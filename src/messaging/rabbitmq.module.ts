import { Global, Module } from '@nestjs/common';
import { RabbitMQService } from './rabbitmq.service';
import { QueueSetupService } from './queue-setup.service';
import { JobPublisher } from './job.publisher';
import { JobMetricsService } from './job-metrics.service';

@Global()
@Module({
  providers: [
    RabbitMQService,
    QueueSetupService,
    JobPublisher,
    JobMetricsService,
  ],
  exports: [
    RabbitMQService,
    QueueSetupService,
    JobPublisher,
    JobMetricsService,
  ],
})
export class RabbitMQModule {}
