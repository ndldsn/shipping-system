import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import type { SalesOrder } from '@/lib/api'
import { OrderDetailPage } from './order-detail'

const {
  navigateMock,
  fetchOrderMock,
  updateOrderMock,
  confirmOrderMock,
  deleteOrderMock,
  toastMock,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  fetchOrderMock: vi.fn(),
  updateOrderMock: vi.fn(),
  confirmOrderMock: vi.fn(),
  deleteOrderMock: vi.fn(),
  toastMock: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/lib/api', () => ({
  fetchOrder: fetchOrderMock,
  updateOrder: updateOrderMock,
  confirmOrder: confirmOrderMock,
  deleteOrder: deleteOrderMock,
}))

vi.mock('sonner', () => ({ toast: toastMock }))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    useParams: () => ({ orderId: '1' }),
    useNavigate: () => navigateMock,
    Link: ({
      children,
      to,
      className,
    }: {
      children?: ReactNode
      to?: string
      className?: string
    }) => (
      <a href={to} className={className}>
        {children}
      </a>
    ),
  }
})

function makeOrder(overrides: Partial<SalesOrder> = {}): SalesOrder {
  return {
    id: 1,
    orderNo: 'DD26122201',
    status: 'STALL_PREPARING',
    statusLabel: '档口备货中',
    productName: 'A款',
    color: '黑',
    size: 'M',
    quantity: 2,
    dropshipPrice: 30,
    freight: 5,
    quoteAmount: 115,
    wechatName: null,
    wechatNote: null,
    receiverName: '张三',
    receiverPhone: '13800138000',
    province: '浙江省',
    city: '杭州市',
    district: '西湖区',
    address: '文三路100号',
    customerRemark: null,
    buyerNote: '原备注',
    shortageFrom: null,
    shortageReason: null,
    shortageAt: null,
    refundType: null,
    refundAmount: null,
    refundedAt: null,
    orderedAt: '2026-12-22T10:00:00.000Z',
    createdAt: '2026-12-22T10:00:00.000Z',
    items: [],
    logs: [],
    logisticsLegs: [],
    ...overrides,
  }
}

async function renderDetail(order: SalesOrder) {
  fetchOrderMock.mockResolvedValue(order)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const page = await render(
    <QueryClientProvider client={queryClient}>
      <OrderDetailPage />
    </QueryClientProvider>
  )
  await expect
    .element(page.getByRole('heading', { name: order.orderNo }))
    .toBeInTheDocument()
  return page
}

describe('OrderDetailPage 编辑弹层（R-02 前端入口）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    updateOrderMock.mockResolvedValue(makeOrder())
  })

  it('多款订单备货中不提供款/色/码/数量/代发价输入，保存时只提交收件与备注', async () => {
    const page = await renderDetail(
      makeOrder({
        items: [
          {
            id: 11,
            orderId: 1,
            productId: 1,
            productName: 'A款',
            color: '黑',
            size: 'M',
            quantity: 2,
            dropshipPrice: 30,
            sortOrder: 0,
          },
          {
            id: 12,
            orderId: 1,
            productId: 2,
            productName: 'B款',
            color: '白',
            size: 'L',
            quantity: 1,
            dropshipPrice: 50,
            sortOrder: 1,
          },
        ],
      })
    )

    await userEvent.click(page.getByRole('button', { name: '编辑' }))
    const dialog = page.getByRole('dialog')
    await expect.element(dialog).toBeInTheDocument()
    await expect
      .element(dialog.getByText('多款订单仅可修改收件信息与备注'))
      .toBeInTheDocument()
    await expect
      .element(dialog.getByText(/该订单包含 2 款商品/))
      .toBeInTheDocument()

    // SKU 输入在 UI 上整体不渲染，用户无从在详情页改坏多款订单
    for (const label of ['款名', '颜色', '尺码', '数量', '代发价']) {
      await expect
        .element(dialog.getByText(label, { exact: true }))
        .not.toBeInTheDocument()
    }
    const inputs = Array.from(
      (dialog.element() as HTMLElement).querySelectorAll('input')
    )
    // 仅剩 7 个非 SKU 输入：收件人/电话/省/市/区/详址/备注
    expect(inputs.map((i) => i.value)).toEqual([
      '张三',
      '13800138000',
      '浙江省',
      '杭州市',
      '西湖区',
      '文三路100号',
      '原备注',
    ])

    const nameInput = inputs.find((i) => i.value === '张三')!
    const noteInput = inputs.find((i) => i.value === '原备注')!
    await userEvent.fill(nameInput, '李四')
    await userEvent.fill(noteInput, '新备注')
    await userEvent.click(dialog.getByRole('button', { name: '保存' }))

    await vi.waitFor(() => expect(updateOrderMock).toHaveBeenCalledOnce())
    const [id, payload] = updateOrderMock.mock.calls[0] as [
      number,
      Record<string, unknown>,
    ]
    expect(id).toBe(1)
    expect(Object.keys(payload).sort()).toEqual([
      'address',
      'buyerNote',
      'city',
      'district',
      'province',
      'receiverName',
      'receiverPhone',
    ])
    expect(payload).toMatchObject({
      receiverName: '李四',
      receiverPhone: '13800138000',
      address: '文三路100号',
      buyerNote: '新备注',
    })
    expect(payload).not.toHaveProperty('productName')
    expect(payload).not.toHaveProperty('color')
    expect(payload).not.toHaveProperty('size')
    expect(payload).not.toHaveProperty('quantity')
    expect(payload).not.toHaveProperty('dropshipPrice')
    expect(payload).not.toHaveProperty('freight')
    expect(payload).not.toHaveProperty('productId')
    expect(payload).not.toHaveProperty('items')
  })

  it('单款订单备货中仍渲染 SKU 输入，保存时提交款色码数量与代发价', async () => {
    const page = await renderDetail(
      makeOrder({
        items: [
          {
            id: 21,
            orderId: 1,
            productId: 1,
            productName: 'A款',
            color: '黑',
            size: 'M',
            quantity: 2,
            dropshipPrice: 30,
            sortOrder: 0,
          },
        ],
      })
    )

    await userEvent.click(page.getByRole('button', { name: '编辑' }))
    const dialog = page.getByRole('dialog')
    await expect.element(dialog).toBeInTheDocument()
    for (const label of ['款名', '颜色', '尺码', '数量', '代发价']) {
      await expect
        .element(dialog.getByText(label, { exact: true }))
        .toBeInTheDocument()
    }
    await expect
      .element(dialog.getByText('多款订单仅可修改收件信息与备注'))
      .not.toBeInTheDocument()
    const inputs = Array.from(
      (dialog.element() as HTMLElement).querySelectorAll('input')
    )
    // 单款仍保留 SKU 输入：款名/颜色/尺码/数量/代发价 + 收件信息
    expect(inputs.map((i) => i.value)).toEqual([
      'A款',
      '黑',
      'M',
      '2',
      '30',
      '张三',
      '13800138000',
      '浙江省',
      '杭州市',
      '西湖区',
      '文三路100号',
      '原备注',
    ])

    await userEvent.click(dialog.getByRole('button', { name: '保存' }))
    await vi.waitFor(() => expect(updateOrderMock).toHaveBeenCalledOnce())
    const [id, payload] = updateOrderMock.mock.calls[0] as [
      number,
      Record<string, unknown>,
    ]
    expect(id).toBe(1)
    expect(payload).toMatchObject({
      productName: 'A款',
      color: '黑',
      size: 'M',
      quantity: 2,
      dropshipPrice: 30,
      receiverName: '张三',
      buyerNote: '原备注',
    })
    expect(payload).not.toHaveProperty('freight')
    expect(payload).not.toHaveProperty('items')
  })
})
