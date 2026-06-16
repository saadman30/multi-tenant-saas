import { Controller, Get, Post, Body, Req } from '@nestjs/common';
import { Request } from 'express';
import { UsersService } from './users.service';
import { CreateUserDto } from '../../common/dto';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  create(@Body() dto: CreateUserDto, @Req() req: Request) {
    return this.usersService.create(
      req.ctx.tenantId!,
      dto,
      req.ctx.requestId,
    );
  }

  @Get()
  findAll(@Req() req: Request) {
    return this.usersService.findAll(req.ctx.tenantId!, req.ctx.requestId);
  }
}
