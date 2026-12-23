import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreatePickupRecordDto } from './dto/create-pickup-record.dto.js';
import { ListPickupRecordDto } from './dto/list-pickup-record.dto.js';
import { UpdatePickupRecordDto } from './dto/update-pickup-record.dto.js';

/** 档口自提：纯手工录入的独立记录，与订单/款式档案完全解耦 */
@Injectable()
export class PickupService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreatePickupRecordDto) {
    const quantity = dto.quantity ?? null;
    // 新建时若直接标记已提：有数量则视为全部提完，无数量则只置布尔标记
    const picked = dto.picked ?? false;
    const pickedQty = picked && quantity != null ? quantity : 0;
    const record = await this.prisma.pickupRecord.create({
      data: {
        stall: dto.stall ?? '',
        style: dto.style ?? '',
        size: dto.size ?? '',
        color: dto.color ?? '',
        quantity,
        picked,
        pickedQty,
        remark: dto.remark ?? '',
        address: dto.address ?? '',
        address2: dto.address2 ?? '',
      },
    });
    return this.serialize(record);
  }

  /** 批量新建（多款式一次录入），同一事务内落库 */
  async createMany(dtos: CreatePickupRecordDto[]) {
    const rows = await this.prisma.$transaction(
      dtos.map((dto) => {
        const quantity = dto.quantity ?? null;
        const picked = dto.picked ?? false;
        return this.prisma.pickupRecord.create({
          data: {
            stall: dto.stall ?? '',
            style: dto.style ?? '',
            size: dto.size ?? '',
            color: dto.color ?? '',
            quantity,
            picked,
            pickedQty: picked && quantity != null ? quantity : 0,
            remark: dto.remark ?? '',
            address: dto.address ?? '',
            address2: dto.address2 ?? '',
          },
        });
      }),
    );
    return rows.map((r) => this.serialize(r));
  }

  /** 按录入时间区间列出记录（dateFrom/dateTo 为本地 YYYY-MM-DD，含首尾） */
  async list(query: ListPickupRecordDto) {
    const where: Prisma.PickupRecordWhereInput = {};
    if (query.dateFrom || query.dateTo) {
      where.createdAt = {
        ...(query.dateFrom
          ? { gte: this.parseDate(query.dateFrom, false) }
          : {}),
        ...(query.dateTo
          ? { lte: this.parseDate(query.dateTo, true) }
          : {}),
      };
    }
    const rows = await this.prisma.pickupRecord.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.serialize(r));
  }

  /**
   * 整条记录「全提 / 全撤」。
   * 有数量的记录：pickedQty 置为 quantity（或 0），picked 随之同步。
   */
  async updatePicked(id: number, picked: boolean) {
    const current = await this.prisma.pickupRecord.findUnique({
      where: { id },
    });
    if (!current) throw new NotFoundException('自提记录不存在');
    const qty = current.quantity;
    const record = await this.prisma.pickupRecord.update({
      where: { id },
      data: {
        picked,
        pickedQty: qty != null ? (picked ? qty : 0) : 0,
      },
    });
    return this.serialize(record);
  }

  /**
   * 批量「全提 / 全撤」：一次事务更新多条记录。
   * 有数量的记录 pickedQty 置为 quantity（或 0），picked 同步；无数量只改布尔。
   */
  async updatePickedMany(ids: number[], picked: boolean) {
    const rows = await this.prisma.pickupRecord.findMany({
      where: { id: { in: ids } },
    });
    const updated = await this.prisma.$transaction(
      rows.map((r) =>
        this.prisma.pickupRecord.update({
          where: { id: r.id },
          data: {
            picked,
            pickedQty:
              r.quantity != null ? (picked ? r.quantity : 0) : 0,
          },
        }),
      ),
    );
    return {
      updated: updated.length,
      items: updated.map((r) => this.serialize(r)),
    };
  }

  /**
   * 设置已提件数（支持多件款部分已提）。
   * pickedQty 会被夹到 [0, quantity]；picked = 已提件数 === 数量。
   * 无数量记录不支持按件设置，退回为布尔语义。
   */
  async updatePickedQty(id: number, pickedQty: number) {
    const current = await this.prisma.pickupRecord.findUnique({
      where: { id },
    });
    if (!current) throw new NotFoundException('自提记录不存在');
    if (current.quantity == null) {
      throw new BadRequestException('该记录未填写数量，无法按件标记已提');
    }
    const clamped = Math.min(Math.max(Math.floor(pickedQty), 0), current.quantity);
    const record = await this.prisma.pickupRecord.update({
      where: { id },
      data: {
        pickedQty: clamped,
        picked: clamped === current.quantity,
      },
    });
    return this.serialize(record);
  }

  async remove(id: number) {
    const existing = await this.prisma.pickupRecord.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('自提记录不存在');
    await this.prisma.pickupRecord.delete({ where: { id } });
    return { id, deleted: true };
  }

  /** 编辑备注（空字符串表示清空） */
  async update(id: number, dto: UpdatePickupRecordDto) {
    const existing = await this.prisma.pickupRecord.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('自提记录不存在');
    const record = await this.prisma.pickupRecord.update({
      where: { id },
      data: dto.remark !== undefined ? { remark: dto.remark ?? '' } : {},
    });
    return this.serialize(record);
  }

  /** 批量删除（收起的档口组一次性删除组内全部记录） */
  async removeMany(ids: number[]) {
    const res = await this.prisma.pickupRecord.deleteMany({
      where: { id: { in: ids } },
    });
    return { deleted: res.count };
  }

  /** 统一输出：空串字段转 null，方便前端「未填」展示 */
  private serialize(r: {
    id: number;
    stall: string;
    style: string;
    size: string;
    color: string;
    quantity: number | null;
    picked: boolean;
    pickedQty: number;
    remark: string;
    address: string;
    address2: string;
    createdAt: Date;
  }) {
    // 待提件数：有数量按数量算；无数量时按布尔标记退化为 1/0
    const remainingQty =
      r.quantity != null ? Math.max(r.quantity - r.pickedQty, 0) : r.picked ? 0 : null;
    // 部分已提：有数量、已提一部分但没提完
    const partial = r.quantity != null && r.pickedQty > 0 && r.pickedQty < r.quantity;
    return {
      id: r.id,
      stall: r.stall || null,
      style: r.style || null,
      size: r.size || null,
      color: r.color || null,
      quantity: r.quantity,
      picked: r.picked,
      pickedQty: r.pickedQty,
      remainingQty,
      partial,
      remark: r.remark || null,
      address: r.address || null,
      address2: r.address2 || null,
      createdAt: r.createdAt,
    };
  }

  /** 解析 YYYY-MM-DD；非法值返回 400，避免 Prisma Invalid Date 500 */
  private parseDate(value: string, endOfDay: boolean): Date {
    const date = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00'}`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`日期格式不正确：${value}，需为 YYYY-MM-DD`);
    }
    return date;
  }
}
