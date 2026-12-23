import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateCustomerDto } from './dto/create-customer.dto.js';
import { ListCustomersDto } from './dto/list-customers.dto.js';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateCustomerDto) {
    return this.prisma.customer.create({ data: dto });
  }

  async list(query: ListCustomersDto) {
    const page = query.page && query.page > 0 ? query.page : 1;
    const pageSize = query.pageSize && query.pageSize > 0 ? query.pageSize : 20;
    const where: Prisma.CustomerWhereInput = { status: { not: 'deleted' } };
    if (query.q) {
      where.OR = [
        { name: { contains: query.q } },
        { wechat: { contains: query.q } },
        { phone: { contains: query.q } },
        { city: { contains: query.q } },
      ];
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where,
        include: { _count: { select: { orders: true } } },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { total, page, pageSize, items: rows };
  }

  async update(id: number, dto: Partial<CreateCustomerDto>) {
    const customer = await this.prisma.customer.findUnique({ where: { id } });
    if (!customer) throw new NotFoundException('客户不存在');
    return this.prisma.customer.update({ where: { id }, data: dto });
  }

  async remove(id: number) {
    const customer = await this.prisma.customer.findUnique({ where: { id } });
    if (!customer) throw new NotFoundException('客户不存在');
    const orderCount = await this.prisma.salesOrder.count({
      where: { customerId: id },
    });
    if (orderCount > 0) {
      throw new BadRequestException(
        '该客户已关联订单，删除会把历史订单的客户关联置空。请保留客户档案或先处理订单',
      );
    }
    return this.prisma.customer.delete({ where: { id } });
  }
}
