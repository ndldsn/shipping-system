# shipping-system 评估问题整改记录

> 整改时间：2026-12-23 00:28–01:05（Asia/Shanghai）
> 基线：`main@7cd2a04` + 本工作区未提交改动
> 依据：`docs/PROJECT_EVALUATION_R2_2026-12-23.md`
> 方式：按严重程度从 P1 → P2 → P3 处理，未使用子智能体

---

## 一、整改结果总览

| 级别 | 报告项 | 已处理 | 未处理/需产品确认 |
| --- | --- | ---: | --- |
| P1 | 5 | 5 | 0 |
| P2 | 15 | 15 | 0 |
| P3 | 40 | 31 | 9（低优先级或需产品决策） |

### 最终验证

| 检查 | 结果 |
| --- | --- |
| 后端单测 | ✅ 13 文件 / **117 用例全通过** |
| 后端 E2E | ✅ 1 用例通过（`GET /api/health`） |
| 后端 `tsc` | ✅ 通过 |
| 后端 `nest build` | ✅ 通过 |
| 后端 `oxlint` | ✅ **0 error / 0 warning** |
| 前端 `tsc -b` | ✅ 通过 |
| 前端 `vite build` | ✅ 通过（无 faker 大 chunk） |
| 前端 `eslint` | ✅ **0 error / 0 warning** |
| 前端浏览器测试 | ✅ **19 文件 / 145 用例全通过** |
| 运行时冒烟 | ✅ 登录、health、dashboard、reports、stock、多款搜索/导出、上传鉴权均实测通过 |

---

## 二、P1 整改明细

### P1-1 订单列表分页

- 后端 `ListOrdersDto.pageSize` 增加 `@Max(200)`；`OrdersService.list` 再夹取一次。
- 前端订单列表接入 `page/pageSize`，增加上一页/下一页、页码总数、20/50/100 条/页选择；筛选条件变化时自动回到第 1 页（用 `filterKey` 派生，不在 effect 中 setState）。
- 同步补齐列表状态筛选：部分发货、已发货、已签收、物流异常、售后。
- 前端删除按钮的禁删集合补上 `PARTIALLY_SHIPPED`，与后端有效运单拦截一致。

### P1-2 恢复旧备份列校验

- 新增 `REQUIRED_COLUMNS`（`User.tokenVersion`、`SalesOrder` 退款列、`SalesOrderItem` 发货/成本/退款列、`PickupRecord.pickedQty/address2`）。
- 恢复前对上传库执行 `PRAGMA table_info`，缺列直接 400 并提示具体 `表.列`，不再等换库后登录 500。
- 换库后的 `validateActiveDatabase` 也做同样列校验，失败自动回滚。
- 新增回归：缺 `User.tokenVersion` 的旧备份 → 400，原库不变。

### P1-3 多款订单外围一致性

- 订单列表搜索：`q` 增加 `items.some.productName`；颜色/尺码同时查明细。
- 全局搜索：订单增加 `items.some.productName`。
- 库存两桶：改为按 `SalesOrderItem` 聚合 `quantity - shippedQty`，跳过已退款款；无明细旧单回退主表。
- CSV 导出订单：按明细展开为多行，多款订单不再只剩首款。
- 报表 Top 商品：改为按明细聚合（数量/金额/去重订单数），不再把整单金额归到首款。
- 看板待办卡片：款名/数量按明细汇总；账龄改用 `createdAt`。
- `shipments` 按款倒查/款式选项补上 `PARTIALLY_SHIPPED`。

### P1-4 质量门禁

- CI 新增 `verify` job（server install/tsc/test/lint；web install/tsc/playwright install/test/lint），`build` 依赖 `verify`。
- 重写 `test/app.e2e-spec.ts` 为真实 `GET /api/health`，新增 `HealthController`。
- 删除模板演示页及其测试：users/tasks/apps/chats/help-center、sign-up/forgot-password/otp/sign-in-2、假设置页（profile/account/notifications/display）。
- 重写 `search-provider` 测试（补 `QueryClientProvider`）与登录表单测试（中文 UI、8 位密码）。
- 修复 4 个 ESLint error：command-menu 关闭时重置查询、登录表单移除 render 期 `Date.now()`、order-create queryKey 补依赖、系统参数页去掉 effect setState。

### P1-5 签收/异常/运单 UI

- 发货页新增：签收、物流异常（原因下拉）、补录运单（快递/运单号）、通知客户。
- 对接已有 `markShipmentReceived/markShipmentException/updateShipment/markNotified`，成功后失效 `shipments/orders` 查询。
- 不再存在"后端有接口、前端无入口"的签收/异常能力缺口。

---

## 三、P2 整改明细

| 项 | 处理 |
| --- | --- |
| P2-1 编辑订单同步客户地址簿 | `OrdersService.update` 的单款/多款分支都在事务内调用 `syncCustomerFromOrder` |
| P2-2 商品/客户硬删除 | 删除前检查订单引用；有关联时 400，提示改为停售/保留档案，避免 Prisma `SetNull` 静默改写历史 |
| P2-3 错误提示 | axios 响应拦截器提取后端 `message`（数组 join）；全局 mutation 不再重复 toast；401/403/500 中文提示；`handleServerError` 支持 `message` |
| P2-4 指标口径 | 看板：新单排除取消、今日发货排除撤回、今日毛利扣退款、账龄改用 createdAt；报表移除 `payable/reportCount/paymentCount` 等死字段；订单统计移除 `paymentCount` |
| P2-5 看板图表 | 补金额 Bar（右轴），标题与内容一致 |
| P2-6 非法日期 | 订单/自提 DTO 加 `YYYY-MM-DD` 正则；服务层解析后校验 `Invalid Date` 抛 400；回访 `contactedAt` 加 `@Type(Date)+@IsDate` |
| P2-7 上传公开 | `/api/uploads/*` 静态目录前增加 JWT 中间件（Authorization / `?token=` / 登录 Cookie）；实测无 token 401、有 token 进入静态文件 |
| P2-8 认证加固 | 登录失败 5 次/15 分钟锁定；密码最小 8；seed 默认不重置已有密码；Cookie 加 SameSite=Lax、HTTPS 下 Secure；移除 localStorage 双写；CORS 默认同源；安全响应头；Nginx 安全头 |
| P2-9 超时 | 备份/导出/恢复/上传改为 5 分钟；CSV 导入 2 分钟 |
| P2-10 事务边界 | 建单（含客户同步）收进单事务；`ship()`/`unship()` 全部步骤（明细、运费、物流、状态、日志）收进单事务 |
| P2-11 索引/分页 | Prisma 增加高频索引；发货工作台支持分页（默认 50/100）；订单列表分页 |
| P2-12 运维 | 新增 `/api/health`、请求日志、安全头、优雅停机、`scripts/backup.mjs`（可挂 cron，保留 30 份）；引入 `prisma/migrations/0_init` 基线 + `scripts/migrate.mjs`（空库/老库自动接管），Docker 启动改为 `migrate deploy`；恢复期间进入维护模式，非 health/restore 请求返回 503 |
| P2-13 演示代码 | 删除演示路由/页面/测试与 faker 生产引用；构建不再产生 480KB faker chunk |
| P2-14 路由鉴权/当前用户 | `_authenticated` 增加 `beforeLoad` token 校验；侧边栏/头像显示当前登录账号 |
| P2-15 品牌 | 标题/登录页/侧边栏/package name 统一为出货管理系统 |

---

## 四、P3 整改明细（已完成）

- 自提数量 `@Min(0)`；`@Type(Boolean)` 改为显式 `"true"/"false"` 解析；自提不存在 id 返回 404。
- 系统参数页补"物流停滞阈值"输入；`revisitDays` 接入看板"待回访"（按发货超 N 天且未回访）。
- 移除前端 `SystemSettings.prefixReport` 假字段；`exportCsv` 去掉不支持的 payments。
- CSV 导入增加数量/价格校验；JSON body 上限 5MB；恢复列校验。
- 订单创建：不存在的 productId 返回 400；单号 P2002 冲突重试 3 次。
- 建单 20 款上限前端提示；档口自提/发货/订单列表状态筛选补齐。
- 移除 `products.setStatus` 死方法；删除 dashboard/top-nav/data-table/brand-icons 等死文件。
- `.gitignore` 增加 coverage/.worktrees/.box-agent*；AGENTS 文档更新；pnpm 配置迁移到 workspace；web packageManager 对齐 11.7.0。
- Nginx 增加 gzip、静态资源长缓存、安全头；Docker 部署文档补健康检查/定时备份。
- 新增 `prisma/migrations/0_init` 基线与 `scripts/migrate.mjs`（空库/老库自动接管），Docker 启动改为 `migrate deploy`。
- 数据库恢复期间启用维护模式，非 health/restore 请求返回 503；Compose 增加 server healthcheck，web 等待 healthy。
- 售后列表分页；自提记录按档口分组分页（统计仍按全量）；订单删除增加已退款/有售后记录拦截；移除 Payment/ReceivingQc 的接口读取与前端类型。
- 移除未用依赖（web: faker/devtools/input-otp/react-switch；server: observe/mau），`knip` 已通过；server 镜像改为 `pnpm prune --prod` 后再生成 Prisma Client。
- 后端 lint 0 warning；前端 lint 0 warning。

---

## 五、仍未处理/需产品确认

| 项 | 原因/建议 |
| --- | --- |
| P3-5/6 Payment/ReceivingQc 死模型 | 已移除接口读取/前端类型，仅保留历史表与订单删除清理；删表需单独确认 |
| P3-8 废弃状态 ARRIVED/QC_* | 仍有历史数据出口，保留兼容 |
| P3-21 `contains` 的 `%/_` 通配 | Prisma SQLite `contains` 无法直接转义，需改全文检索/内存过滤 |
| P3-22 金额 Float | 已有 toFixed/整数分兜底，迁 Decimal 需数据迁移 |
| P3-25 OpenAPI | 未引入，前后端类型仍手工维护 |
| P3-28/29 dev.db 副本与 18 个 .bak | 本地数据，未自动删除；建议人工清理 |
| P3-30 未跟踪评估文档 | 用户产物，保留 |
| P3-39 window.confirm | 仍有少量原生确认框，未统一为 ConfirmDialog |

---

## 六、关键文件变更

- `server/src/orders/orders.service.ts`：分页/多款搜索、单事务建单、客户同步、单号重试、productId 校验。
- `server/src/shipments/shipments.service.ts`：ship/unship 单事务、分页、多款按款倒查。
- `server/src/system/system.module.ts`：恢复列校验、多款导出、库存按明细、搜索按明细、CSV 校验。
- `server/src/reports/reports.service.ts`、`dashboard.service.ts`：指标口径与多款聚合。
- `server/src/main.ts`：上传鉴权、CORS、安全头、body limit、日志、优雅停机。
- `server/prisma/schema.prisma`：高频索引。
- `web/src/features/orders/{orders-list,shipments}.tsx`：分页、签收/异常/运单 UI。
- `web/src/lib/api.ts`：错误归一化、超时、类型清理。
- `web/src/routes/_authenticated/route.tsx`：路由级 token 校验。
- `web/nginx.conf`、`.github/workflows/build-images.yml`：部署/CI 加固。

---

*本记录对应工作区改动，未执行 git commit；最终验证结果见第一章。*
