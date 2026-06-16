import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';
import { rootLogger } from '../common/logger';
import { workerConfig } from '../common/config';

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('dotenv').config();
} catch {
  // dotenv optional at runtime
}

async function bootstrap() {
  const app = await NestFactory.create(WorkerModule, {
    logger: ['error', 'warn', 'log'],
  });

  const port = workerConfig().metricsPort;
  await app.listen(port);

  rootLogger.info('worker_started', {
    metricsPort: port,
    note: 'Stateless worker — scales horizontally, broker is source of truth',
  });
}

bootstrap();
