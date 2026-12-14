import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Kind = 'categories' | 'colors' | 'sizes' | 'express' | 'sourceplaces' | 'materials';

interface BaseDelegate {
  findMany: (args?: object) => Promise<unknown[]>;
  findFirst: (args: { where: object }) => Promise<unknown>;
  findUnique: (args: { where: { id: number } }) => Promise<unknown>;
  create: (args: { data: object }) => Promise<unknown>;
  update: (args: { where: { id: number }; data: object }) => Promise<unknown>;
  delete: (args: { where: { id: number } }) => Promise<unknown>;
}

class CreateBaseDto {
  @IsString()
  @MaxLength(32)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  hex?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  sort?: number;
}

class UpdateBaseDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  hex?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  sort?: number;

  /** 启用 / 停用 */
  @IsOptional()
  @IsString()
  @MaxLength(16)
  status?: string;
}

@UseGuards(JwtAuthGuard)
@Controller('base')
export class BaseController {
  constructor(private readonly prisma: PrismaService) {}

  private model(kind: Kind): BaseDelegate {
    switch (kind) {
      case 'categories':
        return this.prisma.category as unknown as BaseDelegate;
      case 'colors':
        return this.prisma.color as unknown as BaseDelegate;
      case 'sizes':
        return this.prisma.size as unknown as BaseDelegate;
      case 'express':
        return this.prisma.expressCompany as unknown as BaseDelegate;
      case 'sourceplaces':
        return this.prisma.sourcePlace as unknown as BaseDelegate;
      case 'materials':
        return this.prisma.material as unknown as BaseDelegate;
      default:
        throw new BadRequestException('未知基础数据类型');
    }
  }

  @Get(':kind')
  list(@Param('kind') kind: Kind) {
    return this.model(kind).findMany({
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
  }

  @Post(':kind')
  async create(@Param('kind') kind: Kind, @Body() dto: CreateBaseDto) {
    const exists = await this.model(kind).findFirst({
      where: { name: dto.name, status: 'active' },
    });
    if (exists) throw new BadRequestException('名称已存在');
    const data: Record<string, unknown> = {
      name: dto.name,
      sort: dto.sort ?? 0,
    };
    // 各模型字段不同：Color 有 code+hex，ExpressCompany/Material 有 code(alias)，其余只有 name
    if (kind === 'colors') {
      data.code = dto.code ?? null;
      data.hex = dto.hex ?? null;
    } else if (kind === 'express') {
      data.code = dto.code ?? null;
    } else if (kind === 'materials') {
      data.alias = dto.code ?? null;
    }
    return this.model(kind).create({ data });
  }

  @Patch(':kind/:id')
  async update(
    @Param('kind') kind: Kind,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateBaseDto,
  ) {
    const row = await this.model(kind).findUnique({ where: { id } });
    if (!row) throw new NotFoundException('记录不存在');
    const data: Record<string, unknown> = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.sort !== undefined) data.sort = dto.sort;
    if (dto.status !== undefined) data.status = dto.status;
    if (kind === 'colors') {
      if (dto.code !== undefined) data.code = dto.code;
      if (dto.hex !== undefined) data.hex = dto.hex;
    } else if (kind === 'express') {
      if (dto.code !== undefined) data.code = dto.code;
    } else if (kind === 'materials') {
      if (dto.code !== undefined) data.alias = dto.code;
    }
    return this.model(kind).update({ where: { id }, data });
  }

  @Delete(':kind/:id')
  async remove(@Param('kind') kind: Kind, @Param('id', ParseIntPipe) id: number) {
    const row = await this.model(kind).findUnique({ where: { id } });
    if (!row) throw new NotFoundException('记录不存在');
    return this.model(kind).delete({ where: { id } });
  }
}
