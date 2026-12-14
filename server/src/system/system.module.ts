import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Module,
  Param,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { createReadStream, existsSync } from 'fs';
import { join } from 'path';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ORDER_STATUS_LABEL, OrderStatus } from '../shared/order-state/order-status.js';

type Kind = 'orders' | 'products' | 'customers';

const DEFAULT_SETTINGS = {
  prefixOrder: 'DD',
  prefixAftersale: 'SH',
  stallThresholdHours: 48,
  revisitDays: 3,
};

class UpdateSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(8)
  prefixOrder?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  prefixAftersale?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  stallThresholdHours?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revisitDays?: number;
}

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) lines.push(row.map(csvEscape).join(','));
  return '﻿' + lines.join('\r\n'); // BOM 方便 Excel 识别中文
}

@UseGuards(JwtAuthGuard)
@Controller('system')
export class SystemController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('export/:kind')
  async export(@Param('kind') kind: Kind, @Res() res: Response) {
    const stamp = new Date().toISOString().slice(0, 10);
    let filename = `export-${kind}-${stamp}.csv`;
    let csv = '';

    if (kind === 'orders') {
      const rows = await this.prisma.salesOrder.findMany({
        orderBy: { id: 'desc' },
      });
      csv = toCsv(
        [
          '订单号',
          '状态',
          '款名',
          '颜色',
          '尺码',
          '数量',
          '代发价',
          '代购报价',
          '微信名',
          '收件人',
          '电话',
          '省',
          '市',
          '区',
          '详细地址',
          '创建时间',
        ],
        rows.map((r) => [
          r.orderNo,
          (ORDER_STATUS_LABEL as Record<string, string>)[r.status] ?? r.status,
          r.productName,
          r.color,
          r.size,
          r.quantity,
          r.dropshipPrice,
          r.quoteAmount,
          r.wechatName,
          r.receiverName,
          r.receiverPhone,
          r.province,
          r.city,
          r.district,
          r.address,
          r.createdAt.toISOString(),
        ]),
      );
    } else if (kind === 'products') {
      const rows = await this.prisma.product.findMany({ orderBy: { id: 'desc' } });
      csv = toCsv(
        ['款名', '货源地', '分类', '材质', '档口价', '代发价', '颜色', '尺码', '状态'],
        rows.map((r) => [
          r.name,
          r.sourcePlace,
          r.category,
          r.material,
          r.costPrice,
          r.dropshipPrice,
          r.colorList,
          r.sizeList,
          r.status,
        ]),
      );
    } else if (kind === 'customers') {
      const rows = await this.prisma.customer.findMany({ orderBy: { id: 'desc' } });
      csv = toCsv(
        ['姓名', '微信', '手机', '省', '市', '区', '详细地址', '备注', '状态'],
        rows.map((r) => [
          r.name,
          r.wechat,
          r.phone,
          r.province,
          r.city,
          r.district,
          r.address,
          r.remark,
          r.status,
        ]),
      );
    } else {
      throw new BadRequestException('未知导出类型');
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Get('backup')
  backup(@Res() res: Response) {
    const dbPath = join(process.cwd(), 'prisma', 'dev.db');
    if (!existsSync(dbPath)) {
      throw new BadRequestException('数据库文件不存在');
    }
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="shipping-backup-${stamp}.db"`,
    );
    createReadStream(dbPath).pipe(res);
  }

  /** 全局 ⌘K 搜索：订单 / 运单 / 商品 / 客户 / 档口 */
  @Get('search')
  async search(@Query('q') q?: string) {
    const empty = { orders: [], tracks: [], products: [], customers: [], stalls: [] };
    if (!q || !q.trim()) return empty;
    const like = { contains: q.trim() };
    const [orders, tracks, products, customers, stalls] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: {
          OR: [
            { orderNo: like },
            { wechatName: like },
            { receiverName: like },
            { receiverPhone: like },
            { productName: like },
          ],
        },
        take: 5,
        orderBy: { id: 'desc' },
        select: {
          id: true,
          orderNo: true,
          status: true,
          receiverName: true,
          productName: true,
          color: true,
          size: true,
        },
      }),
      this.prisma.logisticsLeg.findMany({
        where: { trackingNo: like },
        take: 5,
        orderBy: { id: 'desc' },
        select: {
          id: true,
          legType: true,
          trackingNo: true,
          expressCompany: true,
          orderId: true,
          order: { select: { orderNo: true } },
        },
      }),
      this.prisma.product.findMany({
        where: {
          OR: [
            { name: like },
            { sourcePlace: like },
            { category: like },
            { material: like },
            { searchKeys: like },
          ],
        },
        take: 5,
        orderBy: { id: 'desc' },
        select: {
          id: true,
          name: true,
          sourcePlace: true,
          category: true,
          material: true,
          dropshipPrice: true,
          status: true,
        },
      }),
      this.prisma.customer.findMany({
        where: { OR: [{ name: like }, { wechat: like }, { phone: like }] },
        take: 5,
        orderBy: { id: 'desc' },
        select: { id: true, name: true, wechat: true, phone: true, city: true },
      }),
      this.prisma.stall.findMany({
        where: {
          OR: [{ name: like }, { contact: like }, { phone: like }, { wechat: like }],
        },
        take: 5,
        orderBy: { id: 'desc' },
        select: { id: true, name: true, contact: true, wechat: true },
      }),
    ]);
    return { orders, tracks, products, customers, stalls };
  }

  /** 系统参数 */
  @Get('settings')
  async getSettings() {
    const rows = await this.prisma.setting.findMany();
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return {
      prefixOrder: map.prefixOrder ?? DEFAULT_SETTINGS.prefixOrder,
      prefixAftersale: map.prefixAftersale ?? DEFAULT_SETTINGS.prefixAftersale,
      stallThresholdHours: Number(
        map.stallThresholdHours ?? DEFAULT_SETTINGS.stallThresholdHours,
      ),
      revisitDays: Number(map.revisitDays ?? DEFAULT_SETTINGS.revisitDays),
    };
  }

  @Put('settings')
  async updateSettings(@Body() dto: UpdateSettingsDto) {
    for (const [key, value] of Object.entries(dto)) {
      if (value === undefined) continue;
      await this.prisma.setting.upsert({
        where: { key },
        create: { key, value: String(value) },
        update: { value: String(value) },
      });
    }
    return this.getSettings();
  }

  /**
   * 库存两桶（派生，无独立流水；到货/质检已下线）：
   * 备货中 = 档口备货中待发货（STALL_PREPARING）
   * 待发 = 历史已到货/质检通过未发客（ARRIVED / QC_PASSED）
   */
  @Get('stock')
  async stock() {
    const rows = await this.prisma.salesOrder.findMany({
      where: {
        status: {
          in: [OrderStatus.STALL_PREPARING, OrderStatus.ARRIVED, OrderStatus.QC_PASSED],
        },
      },
      select: { productName: true, status: true, quantity: true },
    });
    const map = new Map<
      string,
      { productName: string; onOrder: number; pendingQc: number; ready: number }
    >();
    for (const r of rows) {
      const e =
        map.get(r.productName) ??
        {
          productName: r.productName,
          onOrder: 0,
          pendingQc: 0,
          ready: 0,
        };
      if (r.status === OrderStatus.STALL_PREPARING) e.onOrder += r.quantity;
      else if (
        r.status === OrderStatus.ARRIVED ||
        r.status === OrderStatus.QC_PASSED
      )
        e.ready += r.quantity;
      map.set(r.productName, e);
    }
    const items = [...map.values()].sort((a, b) => b.onOrder + b.pendingQc + b.ready - (a.onOrder + a.pendingQc + a.ready));
    return {
      items,
      totals: {
        onOrder: items.reduce((s, i) => s + i.onOrder, 0),
        pendingQc: items.reduce((s, i) => s + i.pendingQc, 0),
        ready: items.reduce((s, i) => s + i.ready, 0),
      },
    };
  }
}

@Module({
  controllers: [SystemController],
})
export class SystemModule {}
