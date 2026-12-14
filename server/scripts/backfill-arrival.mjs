import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const NOT_ARRIVED_STAGES = [
  'PENDING_CONFIRM',
  'PENDING_PAYMENT',
  'PENDING_REPORT',
  'STALL_PREPARING',
  'CANCELLED',
];

const items = await prisma.salesOrderItem.findMany({
  where: { arrivedAt: null },
  include: {
    order: {
      select: {
        id: true,
        orderNo: true,
        status: true,
        updatedAt: true,
        logisticsLegs: {
          where: { legType: 'inbound' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    },
  },
});

let filled = 0;
for (const it of items) {
  if (NOT_ARRIVED_STAGES.includes(it.order.status)) continue;
  const at =
    it.order.logisticsLegs[0]?.receivedAt ?? it.order.updatedAt ?? new Date();
  await prisma.salesOrderItem.update({
    where: { id: it.id },
    data: { arrivedAt: at },
  });
  filled += 1;
  console.log(
    `#${it.order.orderNo} ${it.productName} ${it.color}/${it.size} → ${at.toISOString()}`,
  );
}

console.log(`backfilled ${filled} / ${items.length} items`);
await prisma.$disconnect();
