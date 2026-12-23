import axios from 'axios'
import { useAuthStore } from '@/stores/auth-store'

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || '/api',
  timeout: 15000,
})

/** 备份/恢复/大文件上传等长任务超时 */
const LONG_TIMEOUT = 5 * 60 * 1000

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().auth.accessToken
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// 统一把后端 { message } 提取到 error.message，页面 toast 才不会只显示
// "Request failed with status code 400"
api.interceptors.response.use(undefined, (error: unknown) => {
  const data = (
    error as { response?: { data?: { message?: unknown } } }
  )?.response?.data
  const raw = data?.message
  const message = Array.isArray(raw)
    ? raw.join('；')
    : typeof raw === 'string'
      ? raw
      : ''
  if (message && error instanceof Error) {
    error.message = message
  }
  return Promise.reject(error)
})

// ---------- 认证 ----------

/** 修改当前登录用户密码，返回新 token（当前设备无需重新登录） */
export async function changePassword(
  currentPassword: string,
  newPassword: string
) {
  const { data } = await api.post<{ token: string }>('/auth/change-password', {
    currentPassword,
    newPassword,
  })
  return data
}

export interface OrderLogItem {
  id: number
  fromStatus: string | null
  toStatus: string
  action: string
  operator: string | null
  note: string | null
  createdAt: string
}

export interface OrderItem {
  id: number
  orderId: number
  productId: number | null
  productName: string
  color: string
  size: string
  quantity: number
  dropshipPrice: number
  /** 下单时的成本价快照（报表毛利用） */
  costPrice?: number
  sortOrder: number
  arrivedAt?: string | null
  shortageAt?: string | null
  refundedAt?: string | null
  refundAmount?: number | null
}

export interface SalesOrder {
  id: number
  orderNo: string
  status: string
  statusLabel: string
  productName: string
  color: string
  size: string
  quantity: number
  dropshipPrice: number
  freight: number
  quoteAmount: number
  wechatName: string | null
  wechatNote: string | null
  receiverName: string
  receiverPhone: string
  province: string
  city: string
  district: string
  address: string
  customerRemark: string | null
  buyerNote: string | null
  /** 缺货信息 */
  shortageFrom: string | null
  shortageReason: string | null
  shortageAt: string | null
  /** 退款：FULL 全额（已退款）/ PARTIAL 部分退款（保留原状态并打标） */
  refundType: string | null
  refundAmount: number | null
  refundedAt: string | null
  orderedAt: string
  createdAt: string
  items?: OrderItem[]
  logs?: OrderLogItem[]
  logisticsLegs?: Array<{
    id: number
    legType: string
    expressCompany: string | null
    trackingNo: string | null
    shippedAt: string | null
    receivedAt: string | null
    status: string
    notified: boolean
    labelPhoto: string | null
    note: string | null
  }>
}

export interface CreateOrderPayload {
  productId?: number
  customerId?: number
  productName: string
  color: string
  size: string
  quantity: number
  dropshipPrice: number
  freight?: number
  wechatName?: string
  wechatNote?: string
  receiverName: string
  receiverPhone: string
  province: string
  city: string
  district: string
  address: string
  customerRemark?: string
  buyerNote?: string | null
  confirmScreenshot?: string
  /** 多款明细：不传时按单款式下单 */
  items?: Array<{
    productId?: number
    productName: string
    color: string
    size: string
    quantity: number
    dropshipPrice: number
  }>
}

export async function fetchOrders(params: {
  q?: string
  status?: string
  dateFrom?: string
  dateTo?: string
  stall?: string
  express?: string
  color?: string
  size?: string
  page?: number
  pageSize?: number
}) {
  const { data } = await api.get<{
    total: number
    page: number
    pageSize: number
    items: SalesOrder[]
  }>('/orders', { params })
  return data
}

// ---------- 订单统计 ----------

export type OrderStatsGroup = 'day' | 'product' | 'customer' | 'stall'

interface OrderStatsBucket {
  key: string
  label: string
  orders: number
  quantity: number
  amount: number
  cost: number
  profit: number
}

/** 统计页的逐单明细（一单一行，items 为款/色/码） */
interface OrderStatsOrderLine {
  id: number
  orderNo: string
  status: string
  statusLabel: string
  createdAt: string
  customerId: number | null
  customerName: string
  receiverName: string
  region: string
  quantity: number
  amount: number
  cost: number
  freight: number
  received: number
  refund: number
  items: Array<{
    productName: string
    color: string
    size: string
    quantity: number
    dropshipPrice: number
    costPrice: number
    shippedQty: number
    stallName: string | null
  }>
}

interface OrderStatsResult {
  range: { from: string; to: string }
  groupBy: OrderStatsGroup
  totals: {
    orders: number
    cancelled: number
    quantity: number
    amount: number
    cost: number
    freight: number
    received: number
    refund: number
    profit: number
    avgAmount: number
  }
  byStatus: OrderStatsBucket[]
  groups: OrderStatsBucket[]
  daily: OrderStatsBucket[]
  orders: OrderStatsOrderLine[]
}

export async function fetchOrderStats(params: {
  dateFrom?: string
  dateTo?: string
  groupBy?: OrderStatsGroup
}) {
  const { data } = await api.get<OrderStatsResult>('/orders/stats', { params })
  return data
}

export async function fetchOrder(id: number) {
  const { data } = await api.get<SalesOrder>(`/orders/${id}`)
  return data
}

export async function createOrder(payload: CreateOrderPayload) {
  const { data } = await api.post<SalesOrder>('/orders', payload)
  return data
}

export async function confirmOrder(id: number) {
  const { data } = await api.post<SalesOrder>(`/orders/${id}/confirm`)
  return data
}

export async function updateOrder(
  id: number,
  payload: Partial<CreateOrderPayload>
) {
  const { data } = await api.patch<SalesOrder>(`/orders/${id}`, payload)
  return data
}

export async function deleteOrder(id: number) {
  const { data } = await api.delete<{ id: number; deleted: boolean }>(
    `/orders/${id}`
  )
  return data
}

// ---------- 档口 ----------

export interface Stall {
  id: number
  name: string
  contact: string | null
  phone: string | null
  wechat: string | null
  address: string | null
  remark: string | null
}

export async function fetchStalls() {
  const { data } = await api.get<Stall[]>('/stalls')
  return data
}

export async function createStall(payload: {
  name: string
  contact?: string | null
  phone?: string | null
  wechat?: string | null
  address?: string | null
  remark?: string | null
}) {
  const { data } = await api.post<Stall>('/stalls', payload)
  return data
}

/** 可选款式名（发货页按款倒查的快捷 chip） */
export async function fetchShipmentStyles() {
  const { data } =
    await api.get<Array<{ productName: string; count: number }>>(
      '/shipments/styles'
    )
  return data
}

// ---------- 对客发货 ----------

/** 订单里的一条款式（款/色/码/数），多款订单按 sortOrder 排列 */
export interface ShipmentItemLine {
  id: number
  productId: number | null
  productName: string
  color: string
  size: string
  quantity: number
  /** 已发件数（部分发货逐款累加） */
  shippedQty: number
  /** 还没发的件数 */
  remaining: number
  /** 该款是否已确认到货（未到货不能发货） */
  arrived: boolean
  arrivedAt: string | null
  /** 缺货 / 缺货已退款结清（退款款不再发货） */
  shortage: boolean
  refunded: boolean
  refundAmount: number | null
  dropshipPrice: number
}

export interface ShipmentItem {
  id: number
  orderNo: string
  status: string
  statusLabel: string
  /** 首款快照（兼容旧字段；多款订单请用 items） */
  productName: string
  color: string
  size: string
  quantity: number
  /** 款式清单：多款订单全部列出 */
  items: ShipmentItemLine[]
  /** 款数（去重款名） */
  itemCount: number
  /** 总件数 */
  totalQuantity: number
  /** 已发件数 / 未发件数（部分发货进度） */
  shippedQuantity: number
  remainingQuantity: number
  dropshipPrice: number
  quoteAmount: number
  wechatName: string | null
  receiverName: string
  receiverPhone: string
  province: string
  city: string
  district: string
  address: string
  fullAddress: string
  /** 下单时间：按款倒查时按下单先后处理 */
  orderedAt: string
  updatedAt: string
  /** 已发货未签收且超 48h */
  stalled?: boolean
  outbound: {
    id: number
    expressCompany: string | null
    trackingNo: string | null
    shippedAt: string | null
    receivedAt: string | null
    status: string
    statusLabel: string
    labelPhoto: string | null
    notified: boolean
    note: string | null
  } | null
}

export async function fetchShipments(params: {
  q?: string
  stage?: string
  /** 按款式名倒查（到货拆包：手里拿着实物找单） */
  style?: string
  /** 按货源地筛未发货单 */
  sourcePlace?: string
  /** 按分类筛未发货单 */
  category?: string
  /** 按材质筛未发货单 */
  material?: string
  page?: number
  pageSize?: number
}) {
  const { data } = await api.get<{
    total: number
    page: number
    pageSize: number
    items: ShipmentItem[]
  }>(
    '/shipments',
    {
      params,
    }
  )
  return data
}

export async function shipOrder(
  orderId: number,
  payload: {
    /** 本次要发的明细行；不传 = 剩余未发的一起发完 */
    items?: Array<{ itemId: number; quantity: number }>
    expressCompany?: string
    trackingNo?: string
    labelPhoto?: string
    note?: string
    freight?: number
    checklist: {
      goodsMatch: boolean
      nameMatch: boolean
      phoneMatch: boolean
      addressMatch: boolean
    }
  }
) {
  const { data } = await api.post(`/shipments/${orderId}/ship`, payload)
  return data
}

export async function markNotified(orderId: number) {
  const { data } = await api.post(`/shipments/${orderId}/notify`)
  return data
}

export async function markShipmentReceived(orderId: number, note?: string) {
  const { data } = await api.post(`/shipments/${orderId}/receive`, { note })
  return data
}

export async function markShipmentException(
  orderId: number,
  payload: { reason: string; note?: string }
) {
  const { data } = await api.post(`/shipments/${orderId}/exception`, payload)
  return data
}

export async function unshipOrder(orderId: number, note?: string) {
  const { data } = await api.post(`/shipments/${orderId}/unship`, { note })
  return data
}

export async function updateShipment(
  orderId: number,
  payload: {
    expressCompany?: string
    trackingNo?: string
    labelPhoto?: string
    note?: string
  }
) {
  const { data } = await api.patch(`/shipments/${orderId}`, payload)
  return data
}

// ---------- 售后 + 回访 ----------

export interface AftersaleItem {
  id: number
  aftersaleNo: string
  orderId: number
  type: string
  typeLabel: string
  reason: string
  photos: string | null
  refundAmount: number | null
  reverseExpress: string | null
  reverseTrackingNo: string | null
  status: string
  statusLabel: string
  result: string | null
  resultLabel: string | null
  handlerNote: string | null
  handledAt: string | null
  note: string | null
  createdAt: string
  order: {
    id: number
    orderNo: string
    status: string
    statusLabel: string
    productName: string
    color: string
    size: string
    quantity: number
    dropshipPrice: number
    quoteAmount: number
    receiverName: string
    wechatName: string | null
  } | null
}

interface RevisitItem {
  id: number
  result: string
  resultLabel: string
  note: string | null
  contactedAt: string
  operator: string | null
}

export async function fetchAftersales(params: {
  q?: string
  status?: string
  type?: string
  page?: number
  pageSize?: number
}) {
  const { data } = await api.get<{
    total: number
    page: number
    pageSize: number
    items: AftersaleItem[]
  }>(
    '/aftersales',
    {
      params,
    }
  )
  return data
}

export async function fetchEligibleOrders(q?: string) {
  const { data } = await api.get<
    Array<{
      id: number
      orderNo: string
      status: string
      statusLabel: string
      productName: string
      color: string
      size: string
      quantity: number
      quoteAmount: number
      receiverName: string
      wechatName: string | null
    }>
  >('/aftersales/eligible-orders', { params: { q } })
  return data
}

export async function createAftersale(payload: {
  orderId: number
  type: string
  reason: string
  refundAmount?: number
  photos?: string
  note?: string
}) {
  const { data } = await api.post<AftersaleItem>('/aftersales', payload)
  return data
}

export async function updateAftersale(
  id: number,
  payload: {
    reverseExpress?: string
    reverseTrackingNo?: string
    refundAmount?: number
    reason?: string
    note?: string
  }
) {
  const { data } = await api.patch<AftersaleItem>(`/aftersales/${id}`, payload)
  return data
}

export async function closeAftersale(
  id: number,
  payload: { result: string; handlerNote?: string; refundAmount?: number }
) {
  const { data } = await api.post<AftersaleItem>(
    `/aftersales/${id}/close`,
    payload
  )
  return data
}

export async function deleteAftersale(id: number) {
  const { data } = await api.delete(`/aftersales/${id}`)
  return data
}

export async function createRevisit(
  orderId: number,
  payload: { result: string; note?: string }
) {
  const { data } = await api.post<RevisitItem>(
    `/aftersales/revisit/${orderId}`,
    payload
  )
  return data
}

export async function fetchRevisits(orderId: number) {
  const { data } = await api.get<RevisitItem[]>(
    `/aftersales/revisit/${orderId}`
  )
  return data
}

// ---------- 商品款式 ----------

export interface Product {
  id: number
  name: string
  sourcePlace: string | null
  category: string | null
  material: string | null
  searchKeys: string | null
  costPrice: number
  dropshipPrice: number
  images: string | null
  colorList: string | null
  sizeList: string | null
  stallId: number | null
  stall: { id: number; name: string; address?: string | null } | null
  status: string
  remark: string | null
  updatedAt: string
}

export interface CreateProductPayload {
  name: string
  sourcePlace?: string | null
  category?: string | null
  material?: string | null
  searchKeys?: string | null
  costPrice?: number
  dropshipPrice?: number
  images?: string
  colorList?: string | null
  sizeList?: string | null
  stallId?: number | null
  status?: string
  remark?: string | null
}

export async function fetchProducts(params: {
  q?: string
  status?: string
  sourcePlace?: string
  category?: string
  material?: string
  /** 按档口过滤 */
  stallId?: number
  page?: number
  pageSize?: number
}) {
  const { data } = await api.get<{
    total: number
    page: number
    pageSize: number
    items: Product[]
  }>('/products', { params })
  return data
}

interface ProductMatchParams {
  sourcePlace?: string
  category?: string
  material?: string
  limit?: number
}

/** 新建订单页按当前筛选条件实时匹配款式；signal 用于取消过期请求 */
export async function fetchMatchingProducts(
  params: ProductMatchParams,
  signal?: AbortSignal
) {
  const { data } = await api.get<{ items: Product[] }>('/products/match', {
    params,
    signal,
  })
  return data
}

export async function createProduct(payload: CreateProductPayload) {
  const { data } = await api.post<Product>('/products', payload)
  return data
}

export async function updateProduct(
  id: number,
  payload: Partial<CreateProductPayload>
) {
  const { data } = await api.patch<Product>(`/products/${id}`, payload)
  return data
}

export async function deleteProduct(id: number) {
  const { data } = await api.delete(`/products/${id}`)
  return data
}

// ---------- 客户 ----------

export interface Customer {
  id: number
  name: string
  wechat: string | null
  phone: string | null
  province: string | null
  city: string | null
  district: string | null
  address: string | null
  remark: string | null
  status: string
  updatedAt: string
  _count?: { orders: number }
}

export interface CreateCustomerPayload {
  name: string
  wechat?: string | null
  phone?: string | null
  province?: string | null
  city?: string | null
  district?: string | null
  address?: string | null
  remark?: string | null
}

export async function fetchCustomers(params: { q?: string; page?: number }) {
  const { data } = await api.get<{
    total: number
    page: number
    pageSize: number
    items: Customer[]
  }>('/customers', { params })
  return data
}

export async function createCustomer(payload: CreateCustomerPayload) {
  const { data } = await api.post<Customer>('/customers', payload)
  return data
}

export async function updateCustomer(
  id: number,
  payload: Partial<CreateCustomerPayload>
) {
  const { data } = await api.patch<Customer>(`/customers/${id}`, payload)
  return data
}

export async function deleteCustomer(id: number) {
  const { data } = await api.delete(`/customers/${id}`)
  return data
}

// ---------- 仪表盘 / 统计 ----------

export interface DashboardOrderCard {
  id: number
  orderNo: string
  status: string
  statusLabel: string
  productName: string
  color: string
  size: string
  quantity: number
  quoteAmount: number
  wechatName: string | null
  receiverName: string
  ageHours: number
}

interface DashboardSummary {
  kpi: {
    todayNewOrders: number
    todayReceived: number
    todayItems: number
    todayShipments: number
    pendingShip: number
    exceptions: number
    revisitDue: number
    todayProfit: number
  }
  aging: {
    confirmOver24h: number
    preparingOver48h: number
    readyToShipOver24h: number
  }
  todos: {
    pendingConfirm: DashboardOrderCard[]
    preparingTransit: DashboardOrderCard[]
    readyToShip: DashboardOrderCard[]
    exceptions: DashboardOrderCard[]
    revisitDue: DashboardOrderCard[]
  }
  trend: Array<{ date: string; orders: number; amount: number }>
}

export async function fetchDashboard() {
  const { data } = await api.get<DashboardSummary>('/dashboard/summary')
  return data
}

interface ReportsSummary {
  days: number
  orders: {
    total: number
    cancelled: number
    byStatus: Array<{ status: string; label: string; count: number }>
  }
  funds: {
    received: number
    cost: number
    freight: number
    refund: number
    profit: number
    refundCount: number
  }
  topProducts: Array<{
    productName: string
    orders: number
    quantity: number
    amount: number
  }>
  stalls: Array<{
    stallName: string
    reports: number
    quantity: number
    cost: number
  }>
}

export async function fetchReportsSummary(days = 30) {
  const { data } = await api.get<ReportsSummary>('/reports/summary', {
    params: { days },
  })
  return data
}

// ---------- 档口 ----------

export async function updateStall(
  id: number,
  payload: {
    name?: string
    contact?: string | null
    phone?: string | null
    wechat?: string | null
    address?: string | null
    remark?: string | null
  }
) {
  const { data } = await api.patch<Stall>(`/stalls/${id}`, payload)
  return data
}

export async function deleteStall(id: number) {
  const { data } = await api.delete(`/stalls/${id}`)
  return data
}

// ---------- 基础数据 ----------

export interface BaseItem {
  id: number
  name: string
  code?: string | null
  hex?: string | null
  sort: number
  status: string
}

type BaseKind =
  | 'categories'
  | 'colors'
  | 'sizes'
  | 'express'
  | 'sourceplaces'
  | 'materials'

export async function fetchBase(kind: BaseKind) {
  const { data } = await api.get<BaseItem[]>(`/base/${kind}`)
  return data
}

export async function createBase(
  kind: BaseKind,
  payload: { name: string; code?: string | null; hex?: string | null; sort?: number }
) {
  const { data } = await api.post<BaseItem>(`/base/${kind}`, payload)
  return data
}

export async function updateBase(
  kind: BaseKind,
  id: number,
  payload: {
    name?: string
    code?: string | null
    hex?: string | null
    sort?: number
    status?: string
  }
) {
  const { data } = await api.patch<BaseItem>(`/base/${kind}/${id}`, payload)
  return data
}

export async function deleteBase(kind: BaseKind, id: number) {
  const { data } = await api.delete(`/base/${kind}/${id}`)
  return data
}

// ---------- 文件上传 ----------

export async function uploadFile(file: File) {
  const form = new FormData()
  form.append('file', file)
  const { data } = await api.post<{ url: string; filename: string }>(
    '/uploads',
    form,
    {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: LONG_TIMEOUT,
    }
  )
  return data
}

// ---------- 导出 / 备份 ----------

async function downloadBlob(path: string, fallbackName: string) {
  const res = await api.get<Blob>(path, {
    responseType: 'blob',
    timeout: LONG_TIMEOUT,
  })
  // 后端出错时也会返回 blob（错误 JSON），需识别并抛出，否则表现为"点击没反应"
  const contentType = String(res.headers['content-type'] ?? '')
  if (contentType.includes('application/json')) {
    const text = await res.data.text()
    try {
      const body = JSON.parse(text)
      throw new Error(body.message || '下载失败')
    } catch (e) {
      throw e instanceof Error ? e : new Error('下载失败')
    }
  }
  const url = URL.createObjectURL(res.data)
  const a = document.createElement('a')
  a.href = url
  const cd =
    (res.headers as Record<string, string>)['content-disposition'] ?? ''
  const m = /filename="?([^";]+)"?/.exec(cd)
  a.download = m?.[1] ?? fallbackName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function exportCsv(
  kind: 'orders' | 'products' | 'customers'
) {
  return downloadBlob(`/system/export/${kind}`, `${kind}.csv`)
}

export function downloadBackup() {
  return downloadBlob('/system/backup', 'shipping-backup.db')
}

interface ImportResult {
  created: number
  skipped: number
  total: number
  errors: string[]
}

/** 导入 CSV：前端读文件为文本，交给后端解析入库 */
export async function importCsv(
  kind: 'orders' | 'products' | 'customers',
  file: File
) {
  const csv = await file.text()
  const { data } = await api.post<ImportResult>(`/system/import/${kind}`, {
    csv,
  }, { timeout: 120_000 })
  return data
}

/** 恢复数据库：上传 .db 文件覆盖当前库（后端会先备份当前库） */
export async function restoreDatabase(file: File) {
  const form = new FormData()
  form.append('file', file)
  const { data } = await api.post<{ restored: boolean; note: string }>(
    '/system/restore',
    form,
    { headers: { 'Content-Type': 'multipart/form-data' }, timeout: LONG_TIMEOUT }
  )
  return data
}

// ---------- 档口自提（纯手工录入，与订单解耦） ----------

export interface PickupRecord {
  id: number
  stall: string | null
  style: string | null
  size: string | null
  color: string | null
  quantity: number | null
  picked: boolean
  /** 已提件数（部分已提：0 ~ quantity） */
  pickedQty: number
  /** 待提件数（无数量时为 null，按 picked 判断） */
  remainingQty: number | null
  /** 部分已提：有数量且 0 < pickedQty < quantity */
  partial: boolean
  remark: string | null
  address: string | null
  address2: string | null
  createdAt: string
}

type PickupRecordInput = Partial<Omit<PickupRecord, 'id' | 'createdAt'>>

/** 列出档口自提记录（dateFrom/dateTo 按录入时间过滤，YYYY-MM-DD） */
export async function fetchPickupRecords(params?: {
  dateFrom?: string
  dateTo?: string
}) {
  const { data } = await api.get<PickupRecord[]>('/pickup/records', {
    params: {
      dateFrom: params?.dateFrom || undefined,
      dateTo: params?.dateTo || undefined,
    },
  })
  return data
}

/** 新建档口自提记录 */
export async function createPickupRecord(input: PickupRecordInput) {
  const { data } = await api.post<PickupRecord>('/pickup/records', input)
  return data
}

/** 批量新建档口自提记录（多款式一次录入） */
export async function createPickupRecordsBatch(items: PickupRecordInput[]) {
  const { data } = await api.post<PickupRecord[]>('/pickup/records/batch', {
    items,
  })
  return data
}

/** 批量标记已提 / 未提（同档口多款一键全选） */
export async function markPickupRecordsBatch(ids: number[], picked: boolean) {
  const { data } = await api.post<{ updated: number; items: PickupRecord[] }>(
    '/pickup/records/picked-batch',
    { ids, picked }
  )
  return data
}

/** 标记某条记录已提 / 取消（整条） */
export async function markPickupRecord(id: number, picked: boolean) {
  const { data } = await api.post<PickupRecord>(
    `/pickup/records/${id}/picked`,
    { picked }
  )
  return data
}

/** 设置已提件数（多件款部分已提，0 ~ quantity） */
export async function markPickupRecordQty(id: number, pickedQty: number) {
  const { data } = await api.post<PickupRecord>(
    `/pickup/records/${id}/picked-qty`,
    { pickedQty }
  )
  return data
}

/** 删除某条记录 */
export async function deletePickupRecord(id: number) {
  const { data } = await api.delete<{ id: number; deleted: boolean }>(
    `/pickup/records/${id}`
  )
  return data
}

/** 编辑自提记录备注（传空字符串清空） */
export async function updatePickupRecord(
  id: number,
  payload: { remark?: string }
) {
  const { data } = await api.patch<PickupRecord>(
    `/pickup/records/${id}`,
    payload
  )
  return data
}

/** 批量删除记录（收起的档口组一键删除） */
export async function deletePickupRecordsBatch(ids: number[]) {
  const { data } = await api.post<{ deleted: number }>(
    '/pickup/records/delete-batch',
    { ids }
  )
  return data
}

// ---------- 全局搜索（⌘K） ----------

interface GlobalSearchResult {
  orders: Array<{
    id: number
    orderNo: string
    status: string
    receiverName: string
    productName: string
    color: string
    size: string
  }>
  tracks: Array<{
    id: number
    legType: string
    trackingNo: string | null
    expressCompany: string | null
    orderId: number
    order: { orderNo: string }
  }>
  products: Array<{
    id: number
    name: string
    sourcePlace: string | null
    category: string | null
    material: string | null
    dropshipPrice: number
    status: string
  }>
  customers: Array<{
    id: number
    name: string
    wechat: string | null
    phone: string | null
    city: string | null
  }>
  stalls: Array<{
    id: number
    name: string
    contact: string | null
    wechat: string | null
  }>
}

export async function globalSearch(q: string) {
  const { data } = await api.get<GlobalSearchResult>('/system/search', {
    params: { q },
  })
  return data
}

// ---------- 系统参数 / 库存三桶 ----------

export interface SystemSettings {
  prefixOrder: string
  prefixAftersale: string
  stallThresholdHours: number
  revisitDays: number
}

export async function fetchSettings() {
  const { data } = await api.get<SystemSettings>('/system/settings')
  return data
}

export async function updateSettings(payload: Partial<SystemSettings>) {
  const { data } = await api.put<SystemSettings>('/system/settings', payload)
  return data
}

interface StockBuckets {
  items: Array<{
    productName: string
    onOrder: number
    pendingQc: number
    ready: number
  }>
  totals: { onOrder: number; pendingQc: number; ready: number }
}

export async function fetchStock() {
  const { data } = await api.get<StockBuckets>('/system/stock')
  return data
}
