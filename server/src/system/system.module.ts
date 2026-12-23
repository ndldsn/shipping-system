import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  InternalServerErrorException,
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
import { PrismaClient } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import {
  closeSync,
  copyFileSync,
  createReadStream,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { diskStorage } from 'multer';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { AdminGuard } from '../auth/admin.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MaintenanceService } from '../shared/maintenance/maintenance.service.js';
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

/** 恢复上传文件的临时落盘目录（磁盘暂存，避免 200MB 读入内存） */
const RESTORE_TMP_DIR = join(tmpdir(), 'shipping-system-restore');
/** 恢复前自动生成的时间戳备份保留份数（保留最近 N 份） */
const BACKUP_KEEP_COUNT = 5;
/** 时间戳快照文件名：shipping-<yyyymmdd-HHmmss>(-N).db */
const SNAPSHOT_NAME_RE = /^shipping-\d{8}-\d{6}(?:-\d+)?\.db$/;
/** 必须存在的关键表：缺任一表说明不是本系统的完整库，恢复前直接拒绝 */
const CRITICAL_TABLES = ['User', 'SalesOrder', 'SalesOrderItem', 'PickupRecord'] as const;
/**
 * 关键列：恢复只校验表存在还不够。旧备份缺新列时，Prisma 查询会直接 P2022
 * （如 User.tokenVersion 缺失会让登录 500），因此在替换当前库之前就拒绝。
 */
const REQUIRED_COLUMNS: Record<string, readonly string[]> = {
  User: ['tokenVersion'],
  SalesOrder: ['refundType', 'refundAmount', 'refundedAt'],
  SalesOrderItem: [
    'shippedQty',
    'costPrice',
    'arrivedAt',
    'shortageAt',
    'refundedAt',
    'refundAmount',
  ],
  PickupRecord: ['pickedQty', 'address2'],
};
/** 统一前后端口径的恢复成功说明：连接已在服务内重建，无需重启容器 */
const RESTORE_NOTE = '恢复成功，数据库连接已重建，无需重启容器';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地时间戳 yyyymmdd-HHmmss（备份文件名/下载文件名共用） */
function backupStamp(d = new Date()): string {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

/** 备份目录：与当前库同级的 backups/（data/dev.db → data/backups） */
function backupsDirOf(dbPath: string): string {
  return join(dirname(dbPath), 'backups');
}

/** 生成不冲突的时间戳快照路径（同一秒内多次备份追加 -1、-2…） */
function nextSnapshotPath(backupsDir: string): string {
  const base = `shipping-${backupStamp()}`;
  let name = `${base}.db`;
  let n = 1;
  while (existsSync(join(backupsDir, name))) {
    name = `${base}-${n}.db`;
    n += 1;
  }
  return join(backupsDir, name);
}

/** Prisma 的 SQLite file: URL 形式（Windows 反斜杠转正斜杠） */
function sqliteFileUrl(p: string): string {
  return `file:${p.replace(/\\/g, '/')}`;
}

/** SQLite 字面量路径（VACUUM INTO 不能用参数绑定） */
function sqliteLiteral(p: string): string {
  return `'${p.replace(/'/g, "''").replace(/\\/g, '/')}'`;
}

/** 读取文件前 16 字节，校验 SQLite 文件头（不整库读入内存） */
function hasSqliteHeader(filePath: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const n = readSync(fd, buf, 0, 16, 0);
    return n === 16 && buf.toString('utf8').startsWith('SQLite format 3');
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

async function integrityCheckOk(client: PrismaClient): Promise<boolean> {
  try {
    const rows = await client.$queryRawUnsafe<Array<{ integrity_check?: string }>>(
      `PRAGMA integrity_check`,
    );
    return rows.length === 1 && rows[0]?.integrity_check === 'ok';
  } catch {
    return false;
  }
}

async function listTables(client: PrismaClient): Promise<string[]> {
  const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
    `SELECT name FROM sqlite_master WHERE type = 'table'`,
  );
  return rows.map((r) => r.name);
}

/** 校验关键列是否齐全；返回缺失的 "表.列" 列表 */
async function missingRequiredColumns(
  client: PrismaClient,
): Promise<string[]> {
  const missing: string[] = [];
  for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
    const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
      `PRAGMA table_info("${table}")`,
    );
    const existing = new Set(rows.map((r) => r.name));
    for (const column of columns) {
      if (!existing.has(column)) missing.push(`${table}.${column}`);
    }
  }
  return missing;
}

/**
 * 恢复前校验上传库（独立只读连接，不触碰当前活动库）：
 * 1) PRAGMA integrity_check 必须返回 ok；2) 关键表必须齐全。
 * 任一项失败抛 BadRequestException（→ 400），原库不受影响。
 */
async function inspectRestoreCandidate(filePath: string): Promise<void> {
  const probe = new PrismaClient({ datasources: { db: { url: sqliteFileUrl(filePath) } } });
  try {
    await probe.$connect();
    if (!(await integrityCheckOk(probe))) {
      throw new BadRequestException(
        '数据库完整性校验失败（PRAGMA integrity_check 未通过），文件可能已损坏或被截断',
      );
    }
    const tables = await listTables(probe);
    const missing = CRITICAL_TABLES.filter((t) => !tables.includes(t));
    if (missing.length) {
      throw new BadRequestException(
        `数据库缺少关键表：${missing.join('、')}，请确认上传的是本系统的完整数据库备份`,
      );
    }
    const missingColumns = await missingRequiredColumns(probe);
    if (missingColumns.length) {
      throw new BadRequestException(
        `数据库缺少必要列：${missingColumns.join('、')}。该备份版本过旧，` +
          '请先用当前版本启动并执行 prisma db push 升级备份库后再恢复，避免恢复后登录/业务接口 500',
      );
    }
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException(
      `数据库完整性校验失败（无法作为 SQLite 打开或读取）：${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    await probe.$disconnect().catch(() => undefined);
  }
}

/** 清理旧快照：按文件修改时间保留最近 BACKUP_KEEP_COUNT 份 */
function pruneSnapshots(backupsDir: string): void {
  if (!existsSync(backupsDir)) return;
  const entries = readdirSync(backupsDir)
    .filter((f) => SNAPSHOT_NAME_RE.test(f))
    .map((f) => ({ f, mtime: statSync(join(backupsDir, f)).mtimeMs }))
    .sort((a, b) => a.mtime - b.mtime || a.f.localeCompare(b.f));
  for (const old of entries.slice(0, Math.max(0, entries.length - BACKUP_KEEP_COUNT))) {
    rmSync(join(backupsDir, old.f), { force: true });
  }
}

/** 删除 SQLite 旁路文件（-wal/-shm/-journal）：换库前旧库已快照且连接已断开 */
function removeSqliteSidecars(dbPath: string): void {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    rmSync(`${dbPath}${suffix}`, { force: true });
  }
}

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s =
    v instanceof Date
      ? v.toISOString()
      : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v as string | number | boolean | bigint);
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
  /** 恢复互斥锁：同一时刻只允许一个 restore 进行，其余返回 409 */
  private restoreInProgress = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly maintenance: MaintenanceService,
  ) {}

  /** 批量导入 CSV：按表头映射批量新建，返回成功/跳过条数。导出文件可直接再导入（订单为新建初始单） */
  @Post('import/:kind')
  @UseGuards(AdminGuard)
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
    const nonNegative = (v: string | undefined): number | undefined => {
      const n = num(v);
      return n !== undefined && n >= 0 ? n : undefined;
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
          const costPrice = nonNegative(r['档口价']);
          const dropshipPrice = nonNegative(r['代发价']);
          if (
            (r['档口价'] && costPrice === undefined) ||
            (r['代发价'] && dropshipPrice === undefined)
          ) {
            skipped++;
            if (errors.length < 5) errors.push(`商品「${name}」价格非法`);
            continue;
          }
          try {
            await this.prisma.product.create({
              data: {
                name,
                sourcePlace: text(r['货源地']),
                category: text(r['分类']),
                material: text(r['材质']),
                costPrice: costPrice ?? 0,
                dropshipPrice: dropshipPrice ?? 0,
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
          const quantity = nonNegative(r['数量']);
          const dropshipPrice = nonNegative(r['代发价']);
          const quoteAmount = nonNegative(r['代购报价']);
          if (
            (r['数量'] && (quantity === undefined || quantity < 1)) ||
            (r['代发价'] && dropshipPrice === undefined) ||
            (r['代购报价'] && quoteAmount === undefined)
          ) {
            skipped++;
            if (errors.length < 5) errors.push(`订单「${productName}」数量/价格非法`);
            continue;
          }
          try {
            await this.prisma.salesOrder.create({
              data: {
                // orderNo 由 schema 默认值/应用层生成？此处用时间戳+序号兜底，确保唯一
                orderNo: `IMP-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                status: 'PENDING_CONFIRM',
                productName,
                color: text(r['颜色']) ?? '',
                size: text(r['尺码']) ?? '',
                quantity: quantity ?? 1,
                dropshipPrice: dropshipPrice ?? 0,
                quoteAmount: quoteAmount ?? 0,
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
  @UseGuards(AdminGuard)
  async export(@Param('kind') kind: Kind, @Res() res: Response) {
    const stamp = new Date().toISOString().slice(0, 10);
    let filename = `export-${kind}-${stamp}.csv`;
    let csv = '';

    if (kind === 'orders') {
      const rows = await this.prisma.salesOrder.findMany({
        orderBy: { id: 'desc' },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
      // 多款订单按明细展开为多行，避免导出后只剩首款
      const exportRows = rows.flatMap((r) => {
        const lines = r.items.length
          ? r.items
          : [
              {
                productName: r.productName,
                color: r.color,
                size: r.size,
                quantity: r.quantity,
                dropshipPrice: r.dropshipPrice,
              },
            ];
        return lines.map((it) => [
          r.orderNo,
          (ORDER_STATUS_LABEL as Record<string, string>)[r.status] ?? r.status,
          it.productName,
          it.color,
          it.size,
          it.quantity,
          it.dropshipPrice,
          r.quoteAmount,
          r.wechatName,
          r.receiverName,
          r.receiverPhone,
          r.province,
          r.city,
          r.district,
          r.address,
          r.createdAt.toISOString(),
        ]);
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
        exportRows,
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

  /**
   * 备份数据库：用 SQLite `VACUUM INTO` 生成一致性时间点快照后流式下载，
   * 不再直接读取正在写入的活动库文件；快照临时文件在响应结束/出错后清理。
   */
  @Get('backup')
  @UseGuards(AdminGuard)
  async backup(@Res() res: Response) {
    const dbPath = resolveDbPath(this.config);
    if (!existsSync(dbPath)) {
      throw new BadRequestException(`数据库文件不存在: ${dbPath}`);
    }
    const tmpDir = join(tmpdir(), 'shipping-system-backup');
    mkdirSync(tmpDir, { recursive: true });
    const snapPath = join(tmpDir, `snapshot-${randomUUID()}.db`);
    try {
      await this.prisma.$executeRawUnsafe(`VACUUM INTO ${sqliteLiteral(snapPath)}`);
      const filename = `shipping-backup-${backupStamp()}.db`;
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      await new Promise<void>((resolvePromise, reject) => {
        const stream = createReadStream(snapPath);
        stream.on('error', reject);
        res.on('finish', () => resolvePromise());
        res.on('error', reject);
        stream.pipe(res);
      });
    } finally {
      rmSync(snapPath, { force: true });
    }
  }

  /**
   * 恢复数据库：上传 .db 文件先落盘到系统临时目录（不整库读入内存），
   * 预校验（SQLite 头 → PRAGMA integrity_check → 关键表齐全）通过后才动当前库；
   * 恢复前用 VACUUM INTO 生成 data/backups/shipping-<时间戳>.db（保留最近 5 份）；
   * 写入 dev.db.new → fsync → 断开 Prisma → 原子 rename 替换 → 重连 → 结构校验；
   * 校验失败自动用恢复前快照回滚，原库数据保持完整。并发恢复请求返回 409。
   */
  @Post('restore')
  @UseGuards(AdminGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          mkdirSync(RESTORE_TMP_DIR, { recursive: true });
          cb(null, RESTORE_TMP_DIR);
        },
        filename: (_req, file, cb) => {
          cb(
            null,
            `restore-${Date.now()}-${randomUUID()}${extname(file.originalname).toLowerCase() || '.db'}`,
          );
        },
      }),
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
    const uploadedPath = file.path;
    if (this.restoreInProgress) {
      rmSync(uploadedPath, { force: true });
      throw new ConflictException('恢复进行中，请稍后再试');
    }
    this.restoreInProgress = true;
    this.maintenance.begin('数据库恢复中');

    const dbPath = resolveDbPath(this.config);
    const newPath = `${dbPath}.new`;
    const rollbackTmpPath = `${dbPath}.rollback.tmp`;
    const backupsDir = backupsDirOf(dbPath);
    let snapshotPath = '';
    try {
      // 1) 预校验：文件头、完整性与关键表，均不触碰当前活动库
      if (!hasSqliteHeader(uploadedPath)) {
        throw new BadRequestException('文件不是有效的 SQLite 数据库');
      }
      await inspectRestoreCandidate(uploadedPath);

      // 2) 恢复前备份当前库为带时间戳的快照（同时作为失败回滚源）
      mkdirSync(backupsDir, { recursive: true });
      snapshotPath = nextSnapshotPath(backupsDir);
      await this.prisma.$executeRawUnsafe(`VACUUM INTO ${sqliteLiteral(snapshotPath)}`);

      // 3) 上传库复制为 .new 并 fsync，准备原子替换
      copyFileSync(uploadedPath, newPath);
      const newFd = openSync(newPath, 'r+');
      try {
        fsyncSync(newFd);
      } finally {
        closeSync(newFd);
      }

      // 4) 断开连接 → 清理旧库旁路文件 → 原子 rename 替换 → 重连
      await this.prisma.$disconnect();
      try {
        removeSqliteSidecars(dbPath);
        renameSync(newPath, dbPath);
      } catch (error) {
        await this.prisma.$connect().catch(() => undefined);
        throw new InternalServerErrorException(
          `恢复失败（替换数据库文件时出错），原数据库未改动：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await this.prisma.$connect();

      // 5) 换库后结构/完整性校验；失败则自动回滚到恢复前快照
      try {
        await this.validateActiveDatabase();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        try {
          await this.prisma.$disconnect();
          removeSqliteSidecars(dbPath);
          copyFileSync(snapshotPath, rollbackTmpPath);
          const rbFd = openSync(rollbackTmpPath, 'r+');
          try {
            fsyncSync(rbFd);
          } finally {
            closeSync(rbFd);
          }
          renameSync(rollbackTmpPath, dbPath);
          await this.prisma.$connect();
          await this.validateActiveDatabase();
        } catch (rollbackError) {
          await this.prisma.$connect().catch(() => undefined);
          throw new InternalServerErrorException(
            `恢复失败且自动回滚失败，请使用 ${snapshotPath} 手动恢复：${
              rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
            }`,
          );
        }
        throw new InternalServerErrorException(`恢复失败，已自动回滚到恢复前的数据库：${reason}`);
      }

      pruneSnapshots(backupsDir);
      return {
        restored: true,
        note: RESTORE_NOTE,
        backupFile: basename(snapshotPath),
      };
    } finally {
      this.restoreInProgress = false;
      this.maintenance.end();
      rmSync(uploadedPath, { force: true });
      rmSync(newPath, { force: true });
      rmSync(rollbackTmpPath, { force: true });
    }
  }

  /**
   * 换库后对当前活动连接做结构与完整性校验（供 restore 调用；测试可 spy 注入失败验证回滚）：
   * integrity_check 必须 ok、关键表必须齐全，并对可自愈的 PickupRecord 补齐缺失列。
   */
  async validateActiveDatabase(): Promise<void> {
    const rows = await this.prisma.$queryRawUnsafe<Array<{ integrity_check?: string }>>(
      `PRAGMA integrity_check`,
    );
    if (!(rows.length === 1 && rows[0]?.integrity_check === 'ok')) {
      throw new Error('恢复后数据库完整性校验失败');
    }
    const tables = await listTables(this.prisma);
    const missing = CRITICAL_TABLES.filter((t) => !tables.includes(t));
    if (missing.length) {
      throw new Error(`恢复后数据库缺少关键表：${missing.join('、')}`);
    }
    const missingColumns = await missingRequiredColumns(this.prisma);
    if (missingColumns.length) {
      throw new Error(
        `恢复后数据库缺少必要列：${missingColumns.join('、')}`,
      );
    }
    await this.prisma.ensureSchema();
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
            // 多款订单第 2 款起只在明细里
            { items: { some: { productName: like } } },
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
  @UseGuards(AdminGuard)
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
      select: {
        productName: true,
        status: true,
        quantity: true,
        items: {
          select: {
            productName: true,
            quantity: true,
            shippedQty: true,
            refundedAt: true,
          },
        },
      },
    });
    const map = new Map<
      string,
      { productName: string; onOrder: number; pendingQc: number; ready: number }
    >();
    for (const r of rows) {
      const lines = r.items.length
        ? r.items
        : [
            {
              productName: r.productName,
              quantity: r.quantity,
              shippedQty: 0,
              refundedAt: null,
            },
          ];
      for (const line of lines) {
        if (line.refundedAt) continue;
        const remaining = Math.max(0, line.quantity - line.shippedQty);
        if (remaining <= 0) continue;
        const e =
          map.get(line.productName) ??
          {
            productName: line.productName,
            onOrder: 0,
            pendingQc: 0,
            ready: 0,
          };
        if (r.status === OrderStatus.STALL_PREPARING) e.onOrder += remaining;
        else if (
          r.status === OrderStatus.ARRIVED ||
          r.status === OrderStatus.QC_PASSED
        )
          e.ready += remaining;
        map.set(line.productName, e);
      }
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
