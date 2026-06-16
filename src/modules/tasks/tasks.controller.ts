import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import { TasksService } from './tasks.service';
import { CreateTaskDto, UpdateTaskDto } from '../../common/dto';

@Controller('tasks')
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Post()
  create(@Body() dto: CreateTaskDto, @Req() req: Request) {
    return this.tasksService.create(
      req.ctx.tenantId!,
      dto,
      req.ctx.requestId,
    );
  }

  @Get()
  findAll(@Req() req: Request) {
    return this.tasksService.findAll(req.ctx.tenantId!, req.ctx.requestId);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: Request) {
    return this.tasksService.findOne(
      req.ctx.tenantId!,
      id,
      req.ctx.requestId,
    );
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: Request,
  ) {
    return this.tasksService.update(
      req.ctx.tenantId!,
      id,
      dto,
      req.ctx.requestId,
    );
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Req() req: Request) {
    return this.tasksService.remove(
      req.ctx.tenantId!,
      id,
      req.ctx.requestId,
    );
  }
}
