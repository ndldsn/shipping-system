import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ProductsService } from './products.service.js';

function setup() {
  const findMany = vi.fn().mockResolvedValue([{ id: 1, name: '山羊绒开衫' }]);
  const prisma = { product: { findMany } } as unknown as PrismaService;
  return { service: new ProductsService(prisma), findMany };
}

describe('ProductsService.match', () => {
  it('条件未选全时按已选条件匹配，材质模糊匹配且忽略大小写', async () => {
    const { service, findMany } = setup();

    await service.match({ sourcePlace: '广州', material: 'SSR' });

    expect(findMany).toHaveBeenCalledTimes(1);
    const args = findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      status: 'active',
      sourcePlace: '广州',
      OR: [
        { material: { contains: 'ssr' } },
        { searchKeys: { contains: 'ssr' } },
      ],
    });
    expect(args.take).toBe(50);
  });

  it('三个条件都选中时叠加全部条件', async () => {
    const { service, findMany } = setup();

    await service.match({ sourcePlace: '广州', category: '上衣', material: '山羊绒' });

    expect(findMany.mock.calls[0][0].where).toEqual({
      status: 'active',
      sourcePlace: '广州',
      category: '上衣',
      OR: [
        { material: { contains: '山羊绒' } },
        { searchKeys: { contains: '山羊绒' } },
      ],
    });
  });

  it('无筛选条件时只取在售款式', async () => {
    const { service, findMany } = setup();

    await service.match({});

    expect(findMany.mock.calls[0][0].where).toEqual({ status: 'active' });
  });

  it('limit 被限制在 100 以内', async () => {
    const { service, findMany } = setup();

    await service.match({ limit: 500 });

    expect(findMany.mock.calls[0][0].take).toBe(100);
  });
});
