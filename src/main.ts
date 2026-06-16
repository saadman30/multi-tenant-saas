import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { rootLogger } from './common/logger';

// Load .env in development (production should use real env vars)
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('dotenv').config();
} catch {
  // dotenv optional at runtime if env vars are set externally
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  const port = parseInt(process.env.PORT || '3000', 10);
  await app.listen(port);

  rootLogger.info('server_started', { port });
}

bootstrap();
