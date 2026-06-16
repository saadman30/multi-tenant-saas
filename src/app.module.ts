import {
  Module,
  NestModule,
  MiddlewareConsumer,
  ValidationPipe,
} from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { PostgresModule } from './database/postgres.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { UsersModule } from './modules/users/users.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { TenantMiddleware } from './middleware/tenant.middleware';
import { requestContextMiddleware } from './common/request-context.middleware';
import { GlobalExceptionFilter } from './common/global-exception.filter';
import { HealthController } from './health.controller';

@Module({
  imports: [PostgresModule, TenantsModule, UsersModule, TasksModule],
  controllers: [HealthController],
  providers: [
    TenantMiddleware,
    { provide: APP_PIPE, useValue: new ValidationPipe({ whitelist: true, transform: true }) },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(requestContextMiddleware).forRoutes('*');
    consumer.apply(TenantMiddleware).forRoutes('*');
  }
}
