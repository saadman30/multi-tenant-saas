import { Controller, Get, Post, Body, Req } from '@nestjs/common';
import { Request } from 'express';
import { TenantsService } from './tenants.service';
import { CreateTenantDto } from '../../common/dto';

@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Post()
  create(@Body() dto: CreateTenantDto, @Req() req: Request) {
    return this.tenantsService.create(dto, req.ctx?.requestId);
  }

  @Get()
  findAll(@Req() req: Request) {
    return this.tenantsService.findAll(req.ctx?.requestId);
  }
}
