import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PickupService } from './pickup.service.js';

function setup() {
  const record = {
    id: 1,
    stall: 'TiBi',
    style: '开衫',
    size: 'M',
    color: '黑',
    quantity: 2,
    picked: false,
    pickedQty: 0,
    remark: '旧备注',
    address: '西-1-3-40',
    address2: '',
    createdAt: new Date('2026-12-23T00:00:00Z'),
  };
  const findUnique = vi.fn().mockResolvedValue(record);
  const update = vi.fn().mockImplementation(({ data }) =>
    Promise.resolve({ ...record, ...data }),
  );
  const prisma = {
    pickupRecord: { findUnique, update },
  } as unknown as PrismaService;
  return { service: new PickupService(prisma), findUnique, update };
}

describe('PickupService.update', () => {
  it('更新备注并返回序列化后的记录', async () => {
    const { service, update } = setup();

    const result = await service.update(1, { remark: '新备注' });

    expect(update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { remark: '新备注' },
    });
    expect(result.remark).toBe('新备注');
  });

  it('空字符串清空备注', async () => {
    const { service } = setup();

    const result = await service.update(1, { remark: '' });

    expect(result.remark).toBeNull();
  });

  it('记录不存在返回 404', async () => {
    const { service, findUnique } = setup();
    findUnique.mockResolvedValueOnce(null);

    await expect(service.update(99, { remark: 'x' })).rejects.toThrow(
      '自提记录不存在',
    );
  });
});
