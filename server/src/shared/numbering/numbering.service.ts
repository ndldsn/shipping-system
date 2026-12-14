import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';

/** 支持普通客户端与事务客户端，批量建单时在同一事务内取号可看到前一条已写入的单号 */
type NumberingClient = PrismaClient | Prisma.TransactionClient;

@Injectable()
export class NumberingService {
  constructor(private readonly prisma: PrismaService) {}

  private async prefix(key: string, fallback: string, client: NumberingClient): Promise<string> {
    const row = await client.setting.findUnique({ where: { key } });
    return row?.value || fallback;
  }

  /** DD + yymmdd + 两位序号，按日递增（前缀可在系统参数改） */
  async nextOrderNo(date = new Date(), client: NumberingClient = this.prisma): Promise<string> {
    const prefix = await this.prefix('prefixOrder', 'DD', client);
    return this.nextNo(prefix, async (start, end) => {
      const rows = await client.salesOrder.findMany({
        where: { createdAt: { gte: start, lt: end } },
        select: { orderNo: true },
      });
      return rows.map((r) => r.orderNo);
    });
  }

  /** SH + yymmdd + 两位序号（售后单） */
  async nextAftersaleNo(date = new Date(), client: NumberingClient = this.prisma): Promise<string> {
    const prefix = await this.prefix('prefixAftersale', 'SH', client);
    return this.nextNo(prefix, async (start, end) => {
      const rows = await client.aftersale.findMany({
        where: { createdAt: { gte: start, lt: end } },
        select: { aftersaleNo: true },
      });
      return rows.map((r) => r.aftersaleNo);
    });
  }

  /** 从当日已有单号中取最大序号 +1，避免 count 有缺口时撞号 */
  private async nextNo(
    prefix: string,
    fetchFn: (start: Date, end: Date) => Promise<string[]>,
    date = new Date(),
  ): Promise<string> {
    const y = String(date.getFullYear()).slice(2);
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const head = `${prefix}${y}${m}${d}`;
    const existing = await fetchFn(start, end);
    let maxSeq = 0;
    for (const no of existing) {
      if (!no.startsWith(head)) continue;
      const seq = Number(no.slice(head.length));
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
    const seq = String(maxSeq + 1).padStart(2, '0');
    return `${head}${seq}`;
  }
}
