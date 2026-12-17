import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Module,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { copyFileSync, createReadStream, existsSync, writeFileSync } from 'fs';
import { memoryStorage } from 'multer';
import { isAbsolute, join, resolve } from 'path';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ORDER_STATUS_LABEL, OrderStatus } from '../shared/order-state/order-status.js';
import { csvRowsToObjects, parseCsv } from './csv.parser.js';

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

/**
 * 从 DATABASE_URL 解析 SQLite 文件真实路径，兼容相对 ./dev.db 与绝对 /data/dev.db。
 * 关键：相对路径必须以 schema.prisma 所在目录（<cwd>/prisma）为基准，与 Prisma
 * 客户端解析 file:./dev.db 的规则一致。否则备份/恢复会写到另一个文件，
 * 导致「导入了备份但页面数据没变」。
 */
function resolveDbPath(config: ConfigService): string {
  const raw = config.get<string>('DATABASE_URL') || 'file:./dev.db';
  const url = raw.startsWith('file:') ? raw.slice(5) : raw;
  if (isAbsolute(url)) return url;
  // Prisma 把相对路径按 schema 目录解析；源码/开发时 schema 在 <cwd>/prisma
  const prismaDir = join(process.cwd(), 'prisma');
  return resolve(prismaDir, url);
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** 批量导入 CSV：按表头映射批量新建，返回成功/跳过条数。导出文件可直接再导入（订单为新建初始单） */
  @Post('import/:kind')
  async importCsv(
    @Param('kind') kind: Kind,
    @Body() dto: { csv: string },
  ) {
    if (!dto?.csv || typeof dto.csv !== 'string') {
      throw new BadRequestException('缺少 CSV 内容');
    }
    const rows = csvRowsToObjects(parseCsv(dto.csv));
    if (rows.length === 0) throw new BadRequestException('CSV 无数据行');

    const num = (v: string | undefined): number | undefined => {
      if (v === undefined || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const text = (v: string | undefined): string | undefined =>
      v && v.trim() !== '' ? v.trim() : undefined;

    let created = 0;
    let skipped = 0;
    const errors: string[] = [];

    try {
      if (kind === 'customers') {
        for (const r of rows) {
          const name = text(r['姓名']);
          if (!name) { skipped++; continue; }
          try {
            await this.prisma.customer.create({
              data: {
                name,
                wechat: text(r['微信']),
                phone: text(r['手机']),
                province: text(r['省']),
                city: text(r['市']),
                district: text(r['区']),
                address: text(r['详细地址']),
                remark: text(r['备注']),
              },
            });
            created++;
          } catch (e) {
            skipped++;
            if (errors.length < 5) errors.push(String((e as Error).message).slice(0, 120));
          }
        }
      } else if (kind === 'products') {
        for (const r of rows) {
          const name = text(r['款名']);
          if (!name) { skipped++; continue; }
          try {
            await this.prisma.product.create({
              data: {
                name,
                sourcePlace: text(r['货源地']),
                category: text(r['分类']),
                material: text(r['材质']),
                costPrice: num(r['档口价']) ?? 0,
                dropshipPrice: num(r['代发价']) ?? 0,
                colorList: text(r['颜色']),
                sizeList: text(r['尺码']),
                status: text(r['状态']) ?? 'active',
              },
            });
            created++;
          } catch (e) {
            skipped++;
            if (errors.length < 5) errors.push(String((e as Error).message).slice(0, 120));
          }
        }
      } else if (kind === 'orders') {
        for (const r of rows) {
          const productName = text(r['款名']);
          const receiverPhone = text(r['电话']);
          if (!productName || !receiverPhone) { skipped++; continue; }
          try {
            await this.prisma.salesOrder.create({
              data: {
                // orderNo 由 schema 默认值/应用层生成？此处用时间戳+序号兜底，确保唯一
                orderNo: `IMP-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                status: 'PENDING_CONFIRM',
                productName,
                color: text(r['颜色']) ?? '',
                size: text(r['尺码']) ?? '',
                quantity: num(r['数量']) ?? 1,
                dropshipPrice: num(r['代发价']) ?? 0,
                quoteAmount: num(r['代购报价']) ?? 0,
                wechatName: text(r['微信名']),
                receiverName: text(r['收件人']) ?? '',
                receiverPhone,
                province: text(r['省']) ?? '',
                city: text(r['市']) ?? '',
                district: text(r['区']) ?? '',
                address: text(r['详细地址']) ?? '',
                orderedAt: new Date(),
              },
            });
            created++;
          } catch (e) {
            skipped++;
            if (errors.length < 5) errors.push(String((e as Error).message).slice(0, 120));
          }
        }
      } else {
        throw new BadRequestException('暂不支持导入该类型');
      }
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
    }

    return { created, skipped, total: rows.length, errors };
  }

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
    const dbPath = resolveDbPath(this.config);
    if (!existsSync(dbPath)) {
      throw new BadRequestException(`数据库文件不存在: ${dbPath}`);
    }
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="shipping-backup-${stamp}.db"`,
    );
    createReadStream(dbPath).pipe(res);
  }

  /**
   * 恢复数据库：上传 .db 文件，校验 SQLite 头后覆盖当前库。
   * 覆盖前自动备份当前库为 xxx.db.bak。注意：Prisma 持有旧文件句柄，需重启容器后新库才完全生效。
   */
  @Post('restore')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 200 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        if (!file.originalname.toLowerCase().endsWith('.db')) {
          cb(new BadRequestException('仅支持 .db 数据库文件'), false);
          return;
        }
        cb(null, true);
      },
    }),
  )
  async restore(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('未收到文件');
    // 校验 SQLite 文件头：前 16 字节应为 "SQLite format 3\0"
    const header = file.buffer.subarray(0, 16).toString('utf8');
    if (!header.startsWith('SQLite format 3')) {
      throw new BadRequestException('文件不是有效的 SQLite 数据库');
    }
    const dbPath = resolveDbPath(this.config);
    // 覆盖前先备份当前库
    if (existsSync(dbPath)) {
      copyFileSync(dbPath, `${dbPath}.bak`);
    }
    writeFileSync(dbPath, file.buffer);
    // 恢复的备份可能来自旧版本（缺表或缺列），立即自愈关键表结构，
    // 避免恢复后 pickup 等模块报 P2021 500，无需手动重启。
    await this.prisma.ensureSchema();
    return {
      restored: true,
      note: '数据库已恢复，表结构已自动同步',
    };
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
