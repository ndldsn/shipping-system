/**
 * 报单模型迁移：一单多报单 → 一单一报单（头 + 明细）
 *
 * 步骤：
 *  1. 用原始 SQL 建 PurchaseReportItem 表（避开 prisma db push 的丢数据拦截）
 *  2. 把同一订单的多条 PurchaseReport 合并成一条头（保留最早 reportNo）
 *  3. 每条旧报单转成一条明细（款/色/码/数/成本/档口）
 *  4. 头表补齐汇总字段（costPrice/costAmount/totalQuantity）
 *  5. 给 orderId 加唯一约束
 */
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  // ---- 1. 建明细表（原始 SQL，字段与 schema.prisma 对齐）----
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PurchaseReportItem" (
      "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
      "reportId" INTEGER NOT NULL,
      "productName" TEXT NOT NULL,
      "color" TEXT NOT NULL,
      "size" TEXT NOT NULL,
      "quantity" INTEGER NOT NULL,
      "costPrice" REAL NOT NULL DEFAULT 0,
      "costAmount" REAL NOT NULL DEFAULT 0,
      "stallId" INTEGER,
      "stallName" TEXT NOT NULL,
      "contact" TEXT,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "PurchaseReportItem_reportId_fkey" FOREIGN KEY ("reportId")
        REFERENCES "PurchaseReport" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )
  `)
  console.log('✓ PurchaseReportItem 表已创建')

  // ---- 1.5 头表新增汇总列（必须先于合并，否则汇总写不进去）----
  const cols = await prisma.$queryRawUnsafe('PRAGMA table_info("PurchaseReport")')
  const names = cols.map((c) => c.name)
  for (const col of ['totalQuantity', 'costAmount', 'costPrice']) {
    if (!names.includes(col)) {
      const ddl =
        col === 'totalQuantity'
          ? 'ALTER TABLE "PurchaseReport" ADD COLUMN "totalQuantity" INTEGER NOT NULL DEFAULT 0'
          : `ALTER TABLE "PurchaseReport" ADD COLUMN "${col}" REAL NOT NULL DEFAULT 0`
      await prisma.$executeRawUnsafe(ddl)
      console.log(`✓ 新增列 ${col}`)
    }
  }

  // ---- 2. 找出所有有多条报单的订单 ----
  const orders = await prisma.$queryRawUnsafe('SELECT "orderId", COUNT(*) as cnt FROM "PurchaseReport" GROUP BY "orderId" HAVING COUNT(*) > 1')
  console.log(`发现 ${orders.length} 个订单存在多条报单`)

  // ---- 3. 逐单合并：保留最早一条为头，其余转明细 ----
  for (const { orderId } of orders) {
    const olds = await prisma.$queryRawUnsafe(
      `SELECT * FROM "PurchaseReport" WHERE "orderId" = ${orderId} ORDER BY "id" ASC`,
    )

    const head = olds[0]
    // 幂等：清空该报单已有明细，避免重复执行时明细翻倍
    await prisma.$executeRawUnsafe(`DELETE FROM "PurchaseReportItem" WHERE "reportId" = ${head.id}`)
    // 明细：包含被合并掉的报单 + 头自身转成明细
    const detailRows = olds.map((r, idx) => ({
      reportId: head.id,
      productName: r.productName,
      color: r.color,
      size: r.size,
      quantity: r.quantity,
      costPrice: r.costPrice,
      costAmount: r.costAmount,
      stallId: r.stallId,
      stallName: r.stallName,
      contact: r.contact,
      sortOrder: idx,
    }))

    for (const d of detailRows) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO "PurchaseReportItem"
          ("reportId","productName","color","size","quantity","costPrice","costAmount","stallId","stallName","contact","sortOrder","createdAt","updatedAt")
         VALUES (${d.reportId},${JSON.stringify(d.productName)},${JSON.stringify(d.color)},${JSON.stringify(d.size)},
                 ${d.quantity},${d.costPrice},${d.costAmount},${d.stallId ?? 'NULL'},${JSON.stringify(d.stallName)},
                 ${d.contact === null ? 'NULL' : JSON.stringify(d.contact)},${d.sortOrder},CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
      )
    }

    // 汇总头表字段
    const totalQty = detailRows.reduce((s, d) => s + d.quantity, 0)
    const totalCost = Number(detailRows.reduce((s, d) => s + d.costAmount, 0).toFixed(2))
    const avgCost = totalQty > 0 ? Number((totalCost / totalQty).toFixed(2)) : head.costPrice
    await prisma.$executeRawUnsafe(
      `UPDATE "PurchaseReport"
       SET "totalQuantity" = ${totalQty},
           "costAmount" = ${totalCost},
           "costPrice" = ${avgCost},
           "updatedAt" = CURRENT_TIMESTAMP
       WHERE "id" = ${head.id}`,
    )

    // 删除被合并的报单（明细已转移）
    for (const r of olds.slice(1)) {
      await prisma.$executeRawUnsafe(`DELETE FROM "PurchaseReport" WHERE "id" = ${r.id}`)
    }
    console.log(`✓ 订单 ${orderId}: ${olds.length} 条报单合并为 1 头 + ${detailRows.length} 明细（报单号 ${head.reportNo}）`)
  }

  // ---- 4. 单条报单的订单：也补明细 + 汇总字段 ----
  const singles = await prisma.$queryRawUnsafe('SELECT "orderId" FROM "PurchaseReport" GROUP BY "orderId" HAVING COUNT(*) = 1')
  for (const { orderId } of singles) {
    const rows = await prisma.$queryRawUnsafe(`SELECT * FROM "PurchaseReport" WHERE "orderId" = ${orderId}`)
    const r = rows[0]
    const has = await prisma.$queryRawUnsafe(`SELECT COUNT(*) as cnt FROM "PurchaseReportItem" WHERE "reportId" = ${r.id}`)
    if (!has[0].cnt) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO "PurchaseReportItem"
          ("reportId","productName","color","size","quantity","costPrice","costAmount","stallId","stallName","contact","sortOrder","createdAt","updatedAt")
         VALUES (${r.id},${JSON.stringify(r.productName)},${JSON.stringify(r.color)},${JSON.stringify(r.size)},
                 ${r.quantity},${r.costPrice},${r.costAmount},${r.stallId ?? 'NULL'},${JSON.stringify(r.stallName)},
                 ${r.contact === null ? 'NULL' : JSON.stringify(r.contact)},0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
      )
    }
    const qty = await prisma.$queryRawUnsafe(
      `SELECT COALESCE(SUM("quantity"),0) AS q FROM "PurchaseReportItem" WHERE "reportId" = ${r.id}`,
    );
    await prisma.$executeRawUnsafe(
      `UPDATE "PurchaseReport" SET "totalQuantity" = ${qty[0].q}, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${r.id}`,
    );
  }
  console.log(`✓ ${singles.length} 个单报单订单已补明细`)

  // 移除旧的款色码数列（明细已承载）；已删除则跳过，保证脚本可重复执行
  const colsNow = await prisma.$queryRawUnsafe('PRAGMA table_info("PurchaseReport")')
  const namesNow = colsNow.map((c) => c.name)
  for (const col of ['productName', 'color', 'size', 'quantity']) {
    if (namesNow.includes(col)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "PurchaseReport" DROP COLUMN "${col}"`)
      console.log(`✓ 删除旧列 ${col}`)
    }
  }
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "PurchaseReport_orderId_key" ON "PurchaseReport"("orderId")`,
  )
  console.log('✓ orderId 唯一约束已加')

  // ---- 6. 校验 ----
  const reports = await prisma.$queryRawUnsafe('SELECT * FROM "PurchaseReport"')
  const items = await prisma.$queryRawUnsafe('SELECT * FROM "PurchaseReportItem"')
  console.log('\n=== 迁移结果 ===')
  for (const r of reports) {
    const its = items.filter((i) => i.reportId === r.id)
    console.log(
      `报单 ${r.reportNo} | 订单 ${r.orderId} | 总件 ${r.totalQuantity} | 成本 ¥${r.costAmount} | 明细 ${its.length} 条: ` +
        its.map((i) => `${i.productName} ${i.color}/${i.size}×${i.quantity}`).join(' + '),
    )
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
