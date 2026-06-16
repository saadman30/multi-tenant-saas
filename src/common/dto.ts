import { IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

export class CreateTenantDto {
  @IsString()
  @MinLength(1)
  name!: string;
}

export class CreateUserDto {
  @IsString()
  @MinLength(1)
  email!: string;

  @IsString()
  @MinLength(1)
  name!: string;
}

export class CreateTaskDto {
  @IsString()
  @MinLength(1)
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  status?: string;
}

export class UpdateTaskDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  status?: string;
}

export class EnqueueExportJobDto {
  @IsOptional()
  @IsString()
  format?: string;

  @IsOptional()
  filters?: Record<string, unknown>;
}

export class EnqueueEmailJobDto {
  @IsString()
  @MinLength(3)
  to!: string;

  @IsString()
  @MinLength(1)
  subject!: string;

  @IsString()
  @MinLength(1)
  body!: string;
}

export class EnqueueReportJobDto {
  @IsString()
  @MinLength(1)
  reportType!: string;

  @IsOptional()
  @IsString()
  period?: string;
}

export class TenantIdParam {
  @IsUUID()
  id!: string;
}
