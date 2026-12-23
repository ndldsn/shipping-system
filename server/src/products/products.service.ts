import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { ListProductsDto } from './dto/list-products.dto.js';
import { MatchProductsDto } from './dto/match-products.dto.js';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateProductDto) {
    const exists = await this.prisma.product.findUnique({
      where: { name: dto.name },
    });
    if (exists) throw new BadRequestException('款名已存在');
    return this.prisma.product.create({ data: dto });
  }

  async list(query: ListProductsDto) {
    const page = query.page && query.page > 0 ? query.page : 1;
    const pageSize = query.pageSize && query.pageSize > 0 ? query.pageSize : 20;
    const where: Prisma.ProductWhereInput = {};
    if (query.status) where.status = query.status;
    else where.status = { not: 'deleted' };
    if (query.q) {
      where.OR = [
        { name: { contains: query.q } },
        { sourcePlace: { contains: query.q } },
        { category: { contains: query.q } },
        { material: { contains: query.q } },
        { searchKeys: { contains: query.q } },
      ];
    }
    if (query.sourcePlace) where.sourcePlace = query.sourcePlace;
    if (query.category) where.category = query.category;
    if (query.material) where.material = query.material;
    if (query.stallId) where.stallId = query.stallId;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        include: {
          stall: { select: { id: true, name: true, address: true } },
        },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { total, page, pageSize, items: rows };
  }

  /**
   * 新建订单页：按任意条件组合实时匹配在售款式。
   * 与页面原有筛选语义保持一致：货源地/分类精确匹配，材质及别名包含匹配（不区分大小写）。
   */
  async match(query: MatchProductsDto) {
    const limit = query.limit && query.limit > 0 ? Math.min(query.limit, 100) : 50;
    const where: Prisma.ProductWhereInput = { status: 'active' };
    if (query.sourcePlace) where.sourcePlace = query.sourcePlace;
    if (query.category) where.category = query.category;
    if (query.material) {
      const keyword = query.material.toLowerCase();
      where.OR = [
        { material: { contains: keyword } },
        { searchKeys: { contains: keyword } },
      ];
    }
    const items = await this.prisma.product.findMany({
      where,
      include: { stall: { select: { id: true, name: true } } },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    });
    return { items };
  }

  async update(id: number, dto: Partial<CreateProductDto>) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) throw new NotFoundException('商品不存在');
    if (dto.name && dto.name !== product.name) {
      const exists = await this.prisma.product.findUnique({
        where: { name: dto.name },
      });
      if (exists) throw new BadRequestException('款名已存在');
    }
    return this.prisma.product.update({ where: { id }, data: dto });
  }

  async remove(id: number) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) throw new NotFoundException('商品不存在');
    const [orderCount, itemCount] = await this.prisma.$transaction([
      this.prisma.salesOrder.count({ where: { productId: id } }),
      this.prisma.salesOrderItem.count({ where: { productId: id } }),
    ]);
    if (orderCount + itemCount > 0) {
      throw new BadRequestException(
        '该商品已关联订单，删除会把历史订单的商品关联置空。请改为停售（状态设为 stopped）',
      );
    }
    return this.prisma.product.delete({ where: { id } });
  }

}
