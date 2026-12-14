import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateStallDto } from './dto/create-stall.dto.js';

@Injectable()
export class StallsService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateStallDto) {
    return this.prisma.stall.create({ data: dto });
  }

  list() {
    return this.prisma.stall.findMany({
      where: { status: 'active' },
      orderBy: { name: 'asc' },
    });
  }

  async update(id: number, dto: Partial<CreateStallDto>) {
    const stall = await this.prisma.stall.findUnique({ where: { id } });
    if (!stall) throw new NotFoundException('档口不存在');
    return this.prisma.stall.update({ where: { id }, data: dto });
  }

  async remove(id: number) {
    const stall = await this.prisma.stall.findUnique({ where: { id } });
    if (!stall) throw new NotFoundException('档口不存在');
    return this.prisma.stall.update({ where: { id }, data: { status: 'disabled' } });
  }
}
