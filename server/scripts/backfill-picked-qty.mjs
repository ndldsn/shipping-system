/**
 * 回填 PickupRecord.pickedQty
 *
 * 背景：新增「部分已提」时加了 pickedQty 列（默认 0），但老记录里
 * picked=true 的语义是「整条已提」，需要把已提件数补成 quantity，
 * 否则会算出 remainingQty > 0 却 picked=true 的矛盾状态。
 *
 * 规则：
 *  - picked = true 且 quantity 不为空  → pickedQty = quantity
 *  - picked = true 且 quantity 为空    → pickedQty = 0（无数量，只保留布尔语义）
 *  - picked = false                    → pickedQty = 0
 *  - pickedQty 越界（<0 或 >quantity） → 夹取到合法区间
 *
 * 幂等：可重复执行。
 */
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const rows = await prisma.pickupRecord.findMany()
  let fixed = 0

  for (const r of rows) {
    let target
    if (r.picked) {
      target = r.quantity != null ? r.quantity : 0
    } else {
      target = 0
    }
    // 已有 pickedQty 但越界的也一并修正
    if (r.quantity != null) {
      target = Math.min(Math.max(target, 0), r.quantity)
    } else {
      target = 0
    }

    if (target !== r.pickedQty) {
      await prisma.pickupRecord.update({
        where: { id: r.id },
        data: { pickedQty: target },
      })
      console.log(
        `#${r.id} ${r.style || '(无款式)'} qty=${r.quantity ?? 'null'} ` +
          `picked=${r.picked}: pickedQty ${r.pickedQty} → ${target}`,
      )
      fixed++
    }
  }

  console.log(`\n完成：共 ${rows.length} 条，修正 ${fixed} 条`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
