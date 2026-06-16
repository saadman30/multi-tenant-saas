import { Controller, Get, Header } from '@nestjs/common';
import { JobMetricsService } from '../messaging/job-metrics.service';

@Controller()
export class WorkerMetricsController {
  constructor(private readonly metrics: JobMetricsService) {}

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  getMetrics(): string {
    return this.metrics.toPrometheusText();
  }

  @Get('health')
  getHealth() {
    return { status: 'ok', role: 'worker' };
  }
}
