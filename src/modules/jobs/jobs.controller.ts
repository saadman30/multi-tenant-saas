import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import { JobsService } from './jobs.service';
import { EnqueueExportJobDto, EnqueueEmailJobDto, EnqueueReportJobDto } from '../../common/dto';

@Controller('jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Post('export')
  enqueueExport(@Body() dto: EnqueueExportJobDto, @Req() req: Request) {
    return this.jobsService.enqueue(
      req.ctx.tenantId!,
      'export',
      { format: dto.format ?? 'csv', filters: dto.filters ?? {} },
      req.ctx.requestId,
    );
  }

  @Post('email')
  enqueueEmail(@Body() dto: EnqueueEmailJobDto, @Req() req: Request) {
    return this.jobsService.enqueue(
      req.ctx.tenantId!,
      'email',
      { to: dto.to, subject: dto.subject, body: dto.body },
      req.ctx.requestId,
    );
  }

  @Post('report')
  enqueueReport(@Body() dto: EnqueueReportJobDto, @Req() req: Request) {
    return this.jobsService.enqueue(
      req.ctx.tenantId!,
      'report',
      { reportType: dto.reportType, period: dto.period ?? '30d' },
      req.ctx.requestId,
    );
  }

  @Get(':id')
  getJob(@Param('id') id: string, @Req() req: Request) {
    return this.jobsService.findOne(
      req.ctx.tenantId!,
      id,
      req.ctx.requestId,
    );
  }
}
