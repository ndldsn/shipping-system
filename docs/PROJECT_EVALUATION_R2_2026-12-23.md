# shipping-system 项目全新评估报告（R2）

> 评估时间：2026-12-23 00:00–00:20（Asia/Shanghai）
> 代码基线：`main` @ `7cd2a04`（2026-12-22 22:30:10 +0800）
> 评估范围：`server/`（NestJS + Prisma + SQLite）、`web/`（React 19 + Vite 8 + TanStack）、Prisma schema、Docker/Compose/Nginx、GitHub Actions、测试与本地数据
> 评估方式：单 Agent 直接通读源码与配置，逐项实跑类型检查/构建/单测/E2E/Lint/死代码扫描；**未使用子智能体**；所有结论尽量给出文件与行号证据，无法验证的部分明确标注

---

## 一、执行摘要

### 1.1 一句话结论

这是一个**业务闭环完整、主链数据不变量做得相当扎实、已经可以上线使用**的小团队代发/出货订单系统；本轮评估的最大变化不是"又发现了多少功能缺失"，而是确认：**此前的 6 项 P0 数据/安全问题已真实修复，当前主要风险集中在"工程门禁失效"和"多款订单的外围功能没有同步适配"两件事上**。

### 1.2 本轮最重要的 5 个判断

| # | 判断 | 级别 | 依据 |
| --- | --- | --- | --- |
| 1 | **订单列表没有分页控件**：后端默认只返回 20 条，前端只显示 `total` 却不提供翻页，订单超过 20 条后旧订单在 UI 中不可达 | P1 | `orders.service.ts:217`、`api.ts:166-184`、`orders-list.tsx:72-85,446` |
| 2 | **数据库恢复只校验"表在不在"，不校验"列全不全"**：恢复一份旧备份（缺 `tokenVersion`/`costPrice` 等新列）后，Prisma 查询直接报 `P2022`，登录与大部分接口 500 | P1 | `system.module.ts:103,181-205,614-627`、`prisma.service.ts:52-77`；本轮用临时库实测复现 |
| 3 | **多款订单在主流程正确，但搜索/库存/导出/报表/看板等外围仍只看主表首款**：第二款起的款式搜不到、库存少算、CSV 导出丢款、Top 商品金额归到首款 | P1 | `orders.service.ts:246-254`、`system.module.ts:746-785,365-413,630-709`、`reports.service.ts:49-56` |
| 4 | **质量门禁名存实亡**：CI 只构建镜像不跑测试/Lint；后端 E2E 是 Nest 模板且必失败；前端 205 个浏览器测试中 51 个失败（全部集中在模板/演示组件与过期断言）；前端 ESLint 4 个 error | P1 | 实测；`.github/workflows/build-images.yml`、`server/test/app.e2e-spec.ts` |
| 5 | **6 项 P0 整改确认落地且实现质量高**：PATCH 校验、订单明细一致性、无明细旧单发货、退款累计上限/状态恢复、备份恢复原子性、JWT fail-fast + tokenVersion + AdminGuard | ✅ | 见第四章逐条证据与单测 |

### 1.3 综合评分

| 维度 | 评分（10 分制） | 简评 |
| --- | :---: | --- |
| 业务完整度 | 8.0 | 接单→备货→部分发货→撤回→售后/退款→回访→自提→备份恢复闭环齐全 |
| 架构与分层 | 7.0 | 模块边界清楚、ESM/Prisma 用法现代；单文件过大、部分模块/守卫接线偏"碰巧能跑" |
| 核心数据正确性 | 7.0 | 退款、发货、状态机不变量强，测试扎实；多步事务边界与多款外围一致性仍有缺口 |
| 安全与权限 | 6.0 | 密钥 fail-fast、令牌吊销、AdminGuard、全控制器鉴权是亮点；上传公开、无限流、令牌存储与 CORS 偏弱 |
| 测试与质量门禁 | 3.0 | 后端单测优秀；E2E 失效、前端 1/4 测试失败、CI 不跑测试、Lint 未过 |
| 前端体验 | 5.5 | 核心业务页实用；分页/错误提示/假设置页/品牌残留/图表错标拖分 |
| 交付与运维 | 6.5 | 非 root 容器、回环绑定、时区、备份恢复实现强；无 migrations/索引/WAL/自动备份/健康检查 |
| 可维护性与文档 | 5.0 | 注释清晰、无 TODO 堆积；超大文件、死代码/演示页、faker 进生产依赖图、文档漂移 |
| **综合（简单平均）** | **6.0** | **业务主链可用；工程质量与外围一致性是当前短板** |

> 如果只看"下单→发货→退款"主链，实际水平约 7.5；扣分主要来自工程化与外围功能，而不是业务本身。

---

## 二、基线、范围与方法

### 2.1 代码基线

- 当前分支 `main`，HEAD `7cd2a04`，提交时间 2026-12-22 22:30:10 +0800。
- 与既有报告（`PROJECT_ASSESSMENT_2026-12-22.md`、`PROJECT_EVALUATION_2026-12-22.md`）**同一基线**：本轮未发现基线之后的新提交。
- 工作区无已跟踪文件改动；未跟踪项主要是评估文档、修复报告与本地工具产物（详见 6.4）。
- 全部 7 个 `fix/p0-*` 分支均已合入 `main`，无未合并分支。

### 2.2 规模

| 项 | 数量 |
| --- | --- |
| 后端源码（不含 spec） | 68 个 TS 文件 / 约 5,880 行 |
| 后端测试 | 12 个 spec / 约 3,499 行 |
| 前端源码（不含测试） | 246 个 TS/TSX / 约 25,084 行 |
| 前端测试 | 29 个测试文件 / 约 3,457 行 |
| Prisma model | 20 个 |
| 路由处理器（含 SystemController） | 约 65 个 |
| Git 提交 | 46 个，单作者，集中在 12-14 ~ 12-22 |

### 2.3 实跑命令与结果

> 环境说明：本机 `pnpm -v` 为 11.7.0，而 `web/package.json` 声明 `pnpm@12.23.0`；直接 `pnpm <script>` 会因 node_modules 状态判定触发 `ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY`。因此改用 `node_modules/.bin/*` 执行等价命令，结果与脚本一致。

| # | 检查 | 命令（等价） | 结果 |
| --- | --- | --- | --- |
| 1 | 后端单测 | `node_modules/.bin/vitest run` | ✅ **12 文件 / 115 用例全通过**（约 20s） |
| 2 | 后端类型检查 | `tsc -p tsconfig.build.json --noEmit` | ✅ exit 0 |
| 3 | 后端构建 | `nest build` | ✅ exit 0 |
| 4 | 后端 Lint | `oxlint --type-aware src/ test/` | ⚠️ **0 error / 2 warning**（`MaxLength` 未使用；`String(v)` 可能 `[object Object]`） |
| 5 | 后端 E2E | `vitest run --config vitest.config.e2e.ts` | ❌ **1 failed**：`GET /` 期望 200 + `Hello World!`，实际 404 |
| 6 | 后端覆盖率 | `vitest run --coverage` | 语句 **58.32%** / 分支 **42.58%** / 函数 **51.05%** / 行 **61.14%** |
| 7 | 前端类型检查 | `tsc -b` | ✅ exit 0 |
| 8 | 前端生产构建 | `vite build` | ✅ exit 0（约 1.1s） |
| 9 | 前端 Lint | `eslint .` | ❌ **4 error / 3 warning** |
| 10 | 前端浏览器测试 | `vitest run --browser.headless` | ❌ **29 文件 / 205 用例：12 文件失败，51 用例失败，154 通过** |
| 11 | 前端死代码 | `knip` | ❌ 6 个未用文件、2 个未用 devDependency、4 个未用 API 函数、17 个未用导出类型 |
| 12 | CI 门禁 | 阅读 `.github/workflows/build-images.yml` | ❌ 仅 checkout → buildx → login → build&push，**无 test/lint 步骤** |

### 2.4 未覆盖项（避免过度解读）

- 未执行 Docker 构建/运行（本机未验证 Docker 链路），仅静态审查 Dockerfile/Compose/Nginx。
- 未接触生产数据库与生产日志；本地 `server/prisma/dev.db` 只有 25 个款式、15 个档口、32 条自提记录、0 张订单，**不能代表生产数据量与分布**。
- 未做并发压测、故障注入、浏览器真实全流程 E2E；性能结论来自代码路径与查询形态，不是压测数字。
- 前端测试失败数为单次实测；失败原因已逐文件核对（见 6.1）。

---

## 三、系统概览

### 3.1 业务定位

代发/出货订单管理系统，核心链路：

```text
建单（多款） → 档口备货中 → 对客发货（可部分发货） → 已发货
                     ↘ 缺货退款 → 已退款
                     ↘ 物流异常 → 已签收（接口保留，UI 未使用）
已发货/已签收 → 开售后单 → 全额退款/部分退款/换货/补发/驳回/取消 → 恢复开单前状态
另有：商品款式、客户地址簿、档口、基础字典、档口自提、订单统计、日报看板、
      CSV 导入导出、数据库在线备份/恢复、全局搜索
```

### 3.2 技术栈

| 层 | 选型 | 评价 |
| --- | --- | --- |
| 后端 | NestJS 12（ESM + nodenext） | 分层清楚，模块边界直观 |
| ORM/DB | Prisma 6.19 + SQLite（单文件，无 migrations） | 轻量务实；结构演进不可追溯是运维隐患 |
| 认证 | passport-jwt + @nestjs/jwt + bcryptjs | 已补密钥 fail-fast、令牌版本吊销、AdminGuard |
| 校验 | class-validator + 全局 `ValidationPipe`（whitelist/transform/forbidNonWhitelisted） | 严格；但 CSV 导入、日期参数等旁路仍缺校验 |
| 前端 | React 19 + Vite 8 + TanStack Router/Query/Table | 现代组件栈 |
| UI | Tailwind v4 + shadcn/ui + recharts + sonner | 一致，但模板残留多 |
| 测试 | Vitest 4（后端 node / 前端 Playwright 浏览器） | 后端强；前端套件与实现脱节 |
| 部署 | Docker 多阶段 + Compose + GH Actions 双架构镜像 | 非 root、回环绑定、时区处理是亮点 |

### 3.3 模块与数据模型

**后端 14 个业务 Nest Module**（`app.module.ts` 另有全局 `ConfigModule`，共 15 个 imports）：

`PrismaModule`、`AuthModule`、`OrdersModule`、`ProductsModule`、`CustomersModule`、`BaseModule`、`StallsModule`、`ShipmentsModule`、`AftersalesModule`、`DashboardModule`、`ReportsModule`、`UploadsModule`、`SystemModule`、`PickupModule`（其中 Prisma 为 `@Global`）。

**20 个 Prisma model**：`User`、`Product`、`Customer`、`SalesOrder`、`SalesOrderItem`、`Payment`、`OrderLog`、`Stall`、`LogisticsLeg`、`ReceivingQc`、`Revisit`、`Category`、`Color`、`Size`、`ExpressCompany`、`SourcePlace`、`Material`、`Aftersale`、`Setting`、`PickupRecord`。

主链设计的关键点：

- `SalesOrder` 主表保留"首款快照"，`SalesOrderItem` 是明细唯一事实源；多款订单主表字段只代表第一款。
- 金额字段全部 `Float`，服务层用 `toFixed(2)`/整数分比较做舍入；没有 `Decimal`。
- 订单状态机集中在 `shared/order-state/order-status.ts`，流转表是白名单式 `ORDER_TRANSITIONS`。
- 售后关闭/删除按"开单前真实状态"恢复，退款有累计上限与全额结清语义。
- 备份/恢复用 `VACUUM INTO` 快照 + 校验 + 原子 rename + 失败回滚。

### 3.4 前端结构

- TanStack 文件路由，`_authenticated` 布局包住业务页，`(auth)` 为登录页。
- `web/src/lib/api.ts`（约 1,096 行）集中封装 60 个 API 函数、30 个导出类型。
- 业务页：orders（新建/列表/详情/统计）、shipments、aftersales、pickup、products、customers、stalls、base、reports、dashboard、settings。
- 同时保留 shadcn-admin 模板的 users/tasks/apps/chats/help-center 等演示页（见 P2-13）。

---

## 四、核心业务正确性复核（做对了什么）

这一章是对主链的正面确认，也是与"只挑毛病"的评估区分开的部分。

### 4.1 订单与多款明细

- 建单支持 1~20 款，主表首款快照 + 明细全量落库；报价 = Σ(代发价×数量)+运费，服务层 `calcQuote` 统一口径（`orders.service.ts:26-36,39-136`）。
- 编辑订单区分"单款/无明细旧单/多款"三条路径：单款同步主表、明细、报价、成本；多款只允许改非 SKU 字段；`items` 从更新 DTO 移除并在服务层兜底拒绝（`orders.service.ts:567-762`）。
- 相关单测覆盖：单款改数量/价格/款名/商品、无明细旧单、多款拒绝 SKU 修改、`items` 白名单拒绝等 13 个用例（`orders.service.spec.ts`）。

### 4.2 发货与部分发货

- 发货只允许 `STALL_PREPARING / ARRIVED / QC_PASSED / PARTIALLY_SHIPPED`；按明细行累计 `shippedQty`，校验越界、重复勾选、已退款款、无货可发（`shipments.service.ts:272-351`）。
- 无明细旧单/CSV 单首次发货物化一条真实明细，兼容前端合成 `itemId:0`（`shipments.service.ts:290-294,451-491`）。
- 发货改运费时按"明细合计 + 新运费"重算报价，避免报价与明细脱节（`shipments.service.ts:366-384`）。
- 撤回发货作废旧运单、清零已发件数、按首次 SHIP 日志的 `fromStatus` 回退（`shipments.service.ts:595-647`）。
- 相关单测覆盖：部分发货累计、补发、撤回再发、CSV→确认→发货→撤回→再发货全链路、改运费重算等 13 个用例（`shipments.service.spec.ts`、`csv-ship-flow.spec.ts`）。

### 4.3 售后与退款

- 退款金额按分比较（`toCents`/`round2`），避免浮点尾差。
- 可退余额 = 订单报价 − 已退累计；全额（`REFUNDED`）必须**分厘不差**结清剩余，部分退款必须**小于**剩余；累计不得超过报价（`aftersales.service.ts:272-311,341-359`）。
- 关闭/删除售后单按 `AFTERSALE_OPEN` 日志记录的真实前态恢复；缺日志时保守推断，并对 `AFTER_SALE` 的补偿回滚单独放行（`aftersales.service.ts:548-608`）。
- 用条件更新 `updateMany` 做幂等/并发保护，冲突返回 400（`aftersales.service.ts:326-339`）；SQLite 写冲突有限重试（`aftersales.service.ts:508-523`）。
- 44 个售后单测覆盖全额/部分/超退/累计/状态恢复/并发冲突等（`aftersales.service.spec.ts`，931 行）。

### 4.4 认证与权限

- 生产环境 `JWT_SECRET` 缺失/占位值直接启动失败（`jwt-secret.ts` + `main.ts:22-32`），避免用公开默认串伪造 token。
- 改密同事务 `tokenVersion +1`，JWT 策略每次请求查库比对版本，旧 token 立即失效（`auth.service.ts:60-75`、`jwt.strategy.ts:36-61`）。
- `AdminGuard` 保护备份/恢复/导入导出/系统参数写入（`system.module.ts:251,366,460,494,727`）。
- 12 个控制器（含 `system.module.ts` 内的 `SystemController`）全部显式 `@UseGuards(JwtAuthGuard)`，没有裸奔接口（逐控制器核对）。
- 相关单测：`jwt-secret.spec` 6 个、`token-version.spec` 2 个、`admin-guard.spec` 3 个、`system-admin-protection.spec` 3 个。

### 4.5 备份与恢复

- 备份用 `VACUUM INTO` 生成一致性快照后流式下载，临时文件清理（`system.module.ts:459-484`）。
- 恢复前校验 SQLite 文件头、`PRAGMA integrity_check`、关键表齐全；只读探测不触碰活动库（`system.module.ts:143-205,535-539`）。
- 恢复前自动生成时间戳快照，保留最近 5 份（`system.module.ts:207-217,540-543`）。
- 写入 `.new` → `fsync` → 断开 Prisma → 清理旁路文件 → 原子 rename → 重连 → 结构校验；失败自动回滚（`system.module.ts:545-601`）。
- 并发恢复互斥，第二次返回 409（`system.module.ts:241-242,522-526`）。
- 9 个备份/恢复单测，含"并发 409""保留最近 5 份"（`backup-restore.spec.ts`）。

### 4.6 输入校验

- 全局 `ValidationPipe` 开启 `whitelist + transform + forbidNonWhitelisted`（`main.ts:38-44`），三个 PATCH 接口由 `Partial<CreateXxxDto>` 生成，DTO 外字段（`id`/`createdAt`/`status`）返回 400；14 个用例覆盖（`patch-validation.spec.ts`）。
- 订单/售后/发货 DTO 有长度、范围、枚举校验；自提批量接口有 100/500 条上限。

**小结**：主链的正确性不是"看起来对"，而是有代码约束 + 单测覆盖 + 全链路测试支撑。这一点在同类小团队项目里属于明显优点。

---

## 五、本轮新发现的问题与风险

> 分级：**P0** 会造成不可接受的数据/安全后果；**P1** 影响核心使用或灾备可靠性；**P2** 影响体验/可维护/规模化；**P3** 卫生与长期问题。
> 本轮未发现"正常操作即必然数据丢失"的 P0；最接近 P0 的是 P1-2（恢复旧备份后系统不可用）。

### 5.1 P1 级

#### P1-1 订单列表没有分页控件，超过 20 条后旧订单在 UI 不可达

**现象**
- 后端 `OrdersService.list` 默认 `pageSize = 20`（`server/src/orders/orders.service.ts:217`），`GET /orders` 返回 `{ total, page, pageSize, items }`。
- 前端 `fetchOrders` 支持 `page`，但 `orders-list.tsx` 的 queryFn 从不传 `page/pageSize`（`web/src/lib/api.ts:166-184`、`web/src/features/orders/orders-list.tsx:72-85`）。
- 页面底部只显示"共 N 条"（`orders-list.tsx:446`），没有上一页/下一页/页码，也没有 `pageSize` 选择。

**影响**
- 订单量超过 20 后，第 21 条及更早的订单在"销售订单"页永远看不到；用户只能靠搜索/日期/状态筛选碰运气，或去发货页。
- 底部显示的 `total` 与实际可见行数不一致，容易被误认为"数据丢了"。

**证据补充**
- 本轮用临时 SQLite 建 25 条订单，按 `skip/take=20` 查询返回 20 条，`total=25`，确认默认窗口行为。
- 本地 `dev.db` 订单为 0，因此未在真实 UI 上复现 25 单场景；结论来自确定的代码路径。

**建议**
1. 前端接上 `page/pageSize`，增加分页控件（至少上一页/下一页 + 总数）。
2. 后端给 `pageSize` 加 `@Max(200)`，避免客户端请求超大页。
3. 或改为"游标/无限滚动"，但不要继续只显示 20 条。

#### P1-2 恢复只校验表存在、不校验列齐全，旧备份恢复后系统 500

**现象**
- 恢复校验只检查 `User/SalesOrder/SalesOrderItem/PickupRecord` 四张表是否存在（`system.module.ts:103,181-205`）。
- 换库后 `validateActiveDatabase()` 也只做 `integrity_check` + 表齐全 + `ensureSchema()`（`system.module.ts:614-627`）。
- `ensureSchema()` **只自愈 `PickupRecord`**（`prisma.service.ts:52-77`），不会补 `User.tokenVersion`、`SalesOrderItem.costPrice` 等后来新增的列。
- 当前 schema 的 `User.tokenVersion`（`schema.prisma:18`）是 JWT 吊销机制依赖列；恢复一份加列之前的备份后，Prisma 的 `user.findUnique` 会直接报 `P2022`。

**本轮实测**
- 临时库 `db push` 后 `ALTER TABLE "User" DROP COLUMN "tokenVersion"`，再执行 `prisma.user.findUnique()`：

```text
code=P2022
message="Invalid `prisma.user.findUnique()` invocation:
The column `main.User.tokenVersion` does not exist in the current database."
```

**影响**
- 灾备场景最怕"备份恢复了，但登录不上/页面全 500"。恢复接口返回成功，实际系统不可用。
- 同理，缺 `costPrice`、`refundType`、`PickupRecord` 之外的列也会触发类似错误。

**建议**
1. 恢复后执行与容器启动一致的 `prisma db push --skip-generate`（或内嵌等价的列校验/补列），失败则回滚。
2. 恢复前校验关键列集合（至少 `User.tokenVersion`、`SalesOrderItem.costPrice/refundAmount`、`SalesOrder.refundType`）。
3. 在备份文件名/内容里写入 schema 版本，恢复时拒绝或迁移低版本库。
4. 增加"恢复后自动登录冒烟"测试：恢复旧库 → 登录 → 建单 → 发货。

#### P1-3 多款订单在主流程正确，但外围功能仍只认主表首款

这是本轮最值得投入的"结构性一致性问题"，分散在 5 处：

| 位置 | 现状 | 影响 |
| --- | --- | --- |
| 订单列表搜索/颜色/尺码筛选 | `where.OR` 只查主表 `orderNo/wechatName/receiverName/receiverPhone/productName`；`color/size` 也只查主表（`orders.service.ts:218-254`） | 多款订单的第 2 款起搜不到；按颜色/尺码筛选漏单 |
| 全局 ⌘K 搜索 | 订单只查主表字段（`system.module.ts:636-657`） | 第二款起的款名无法从全局搜索命中 |
| 库存两桶 | 只读主表 `quantity`（`system.module.ts:746-785`） | 多款订单只算首款数量，备货中/待发少算 |
| CSV 导出订单 | 只导出主表款名/颜色/尺码/数量（`system.module.ts:365-413`） | 多款订单导出后只剩首款，明细丢失 |
| 报表 Top 商品 | `salesOrder.groupBy(['productName','productName'])`（`reports.service.ts:49-56`） | 整单金额归到首款，Top 商品排名失真 |

**为什么是 P1**
- "一客户一单、一单多款"是本项目的核心业务设计（`SalesOrderItem` 专门为此存在），不是边缘功能。
- 主流程（建单/发货/统计逐单明细）已经按明细处理，外围却按主表处理，用户会得到"同一张单在不同页面数字不一样"的体验。

**建议**
1. 搜索/筛选统一改为"主表 OR 明细 `items.some`"；颜色/尺码同时查 `items`。
2. 库存按 `SalesOrderItem.quantity - shippedQty` 聚合，而不是主表 `quantity`。
3. 导出订单增加"按明细展开"模式（一单多行），或在导出列中拼接全部明细。
4. 报表 Top 商品改为按 `SalesOrderItem` 聚合（与订单统计的 `groupBy=product` 保持一致）。
5. 加一组"多款订单"回归：建 2 款 → 搜索第二款 → 库存 → 导出 → 报表，全链路断言。

#### P1-4 质量门禁失效：CI 不跑测试、E2E 是模板、前端 1/4 测试失败

**CI**
- `.github/workflows/build-images.yml` 只有 checkout/buildx/login/build&push，没有 `test`、`lint`、`tsc` 步骤。
- 构建镜像本身会跑 `tsc -b && vite build`（web）与 `nest build`（server），所以**类型错误能挡住**，但**测试失败/Lint 错误挡不住**。

**后端 E2E**
- `server/test/app.e2e-spec.ts` 仍断言 `GET /` 返回 200 + `Hello World!`；项目全局前缀是 `/api` 且没有根控制器，实测 404，`test:e2e` 永远失败。

**前端浏览器测试**
- 实测：29 个文件 / 205 用例，**12 文件失败 / 51 用例失败 / 154 通过**。
- 失败文件全部是模板/演示组件或过期断言：
  - `search-provider.test.tsx` 8 个：`CommandMenu` 新增 `useQuery` 后，测试没有包 `QueryClientProvider`，报 `No QueryClient set`。
  - `users/*` 15 个、`tasks/*` 15 个：模板演示组件的本地化/结构变化导致选择器过期。
  - `auth/*` 13 个：测试仍期待英文 `Email`/`Sign in`/`Forgot password?`，实际 UI 已中文化。
- 业务核心测试（地址解析、报价、订单明细、订单详情、auth-store、cookies 等）单独跑是通的。

**影响**
- 测试套件不能作为门禁，也无法防止 P0 回归；每次改动只能靠人工判断。
- 新人会误以为"测试失败=代码坏了"，实际是测试没跟上实现。

**建议**
1. CI 增加：server `tsc + vitest run + oxlint`；web `tsc -b + vitest run（业务子集或全量）+ eslint`。
2. 删除或重写 `app.e2e-spec.ts`，换成真实的 `/api/health` 或登录冒烟。
3. 要么删除演示页与其测试，要么更新测试到当前中文 UI；`search-provider` 测试补 `QueryClientProvider`。
4. 把 `pnpm test` 全绿作为合并前置条件。

#### P1-5 前端没有签收/物流异常/运单补录入口，后端对应能力成为"死接口"

**现象**
- 后端保留 `POST /shipments/:id/notify`、`/receive`、`/exception`、`PATCH /shipments/:id`、`GET /shipments/by-style`（`shipments.controller.ts`）。
- 前端 `api.ts` 定义了 `markNotified`、`markShipmentReceived`、`markShipmentException`、`updateShipment`，但**全仓没有任何调用**（knip 也把它们列为 unused）。
- 发货页只有"发货/撤回/查看详情"（`shipments.tsx:620-660`）；订单详情明确写"发货即完结（不登记运单、不跟踪签收）"（`order-detail.tsx:302`）。
- 发货 UI 也不采集快递公司/运单号/面单照片（`ShipOrderDto` 这些字段保留但前端不传）。

**影响**
- 如果业务确实"发货即完结"，那么 `RECEIVED`、`LOGISTICS_EXCEPTION`、运单号、通知客户、面单照片这些模型/接口/状态都是冗余，应该删除或在文档里明确"仅历史兼容"。
- 如果业务需要跟踪签收/异常，那么 UI 缺入口，订单会永远停在"已发货"，"物流异常"无法登记，全局搜索运单号也永远搜不到。
- 两种情况下都存在"代码说的能力"和"用户能做的事"不一致，容易误导维护者。

**建议**
1. 产品确认：是否跟踪签收/异常。
2. 若需要：补"签收/异常/补录运单"按钮与表单，发货时采集快递公司/运单号。
3. 若不需要：删除 `RECEIVED/LOGISTICS_EXCEPTION` 的写接口、`ShipOrderDto` 的运单字段、`markNotified` 等前端死代码，并在 README 标注"历史兼容"。

### 5.2 P2 级

#### P2-1 编辑订单不更新客户地址簿

- 建单后 `syncCustomerFromOrder()` 会把收件人/地址同步到客户档案（`orders.service.ts:134,139-213`）。
- 编辑订单（`update()`）只改订单，不调用同步（`orders.service.ts:567-762`）。
- 影响：用户在订单里改了收件地址，客户地址簿仍是旧地址；下次下单带出旧地址，容易发错货。
- 建议：编辑收件信息时同步更新客户默认地址，或在 UI 明确"仅本单生效"。

#### P2-2 商品/客户硬删除会静默改写历史订单关联

- `products.remove()` 直接 `prisma.product.delete`（`products.service.ts:91-95`）；`customers.remove()` 直接 `prisma.customer.delete`（`customers.service.ts:46-50`）。
- Schema 中 `SalesOrder.product`、`SalesOrder.customer`、`SalesOrderItem.product` 都是可选关系且未声明 `onDelete`（`schema.prisma:79-85,136-137`）。Prisma 对可选关系的默认删除行为是 **SetNull**。
- 本轮用临时库实测：删除商品后 `SalesOrder.productId=null`、`SalesOrderItem.productId=null`；删除客户后 `SalesOrder.customerId=null`。
- 影响：
  - 历史订单的"按档口/按商品"归属丢失，报表档口维度出现"未关联档口"。
  - 删除客户后，订单统计从"按客户"变成"散客/未建档"。
  - 用户看到的"删除后不可恢复"只针对商品/客户本身，不会提示历史订单被改。
- 建议：改为软删除（`status='deleted'`，项目已有该约定但从未使用），或删除前检查引用并禁止删除；至少 UI 明确提示影响范围。

#### P2-3 前端错误提示基本不可用

- `api` 只有请求拦截器，没有响应拦截器（`web/src/lib/api.ts:4-15`）。
- 全局 `handleServerError` 读取 `error.response.data.title`（`handle-server-error.ts:22-24`），但 Nest 默认错误体是 `{ message, error, statusCode }`，没有 `title` → 落到英文兜底 `Something went wrong!`。
- 大量页面写 `onError: (e) => toast.error(e.message)`（订单删除、发货、售后、商品/客户/档口/自提、系统参数等），axios 的 `e.message` 是 `Request failed with status code 400`，不是后端中文原因。
- 同时 QueryClient 的全局 `mutations.onError` 也会调用 `handleServerError`（`main.tsx:39-49`），与页面局部 `onError` 叠加，**可能弹两个 toast**（一个英文兜底 + 一个 axios 文案）。
- 403 分支在 `main.tsx:67-69` 被注释掉，非管理员操作系统参数时没有明确提示。
- 建议：加响应拦截器统一提取 `response.data.message`（数组则 join）；删除页面重复的 `onError` 或统一封装 `toastApiError`；403 给出"需要管理员权限"。

#### P2-4 指标口径不一致，看板/报表/统计互相对不上

| 指标 | 现状 | 问题 |
| --- | --- | --- |
| 看板"今日款式数" | `todayItems.length`，且查询未排除已取消订单（`dashboard.service.ts:45-48,168`） | 统计的是明细行数，含取消单 |
| 看板"今日发货" | `logisticsLeg.count`，未排除 `CANCELLED`（`dashboard.service.ts:49-51`） | 撤回发货后仍计入 |
| 看板"今日毛利" | `todayReceived - todayCost - todayFreightCost`（`dashboard.service.ts:172`） | 不扣退款，与订单统计的 `profit` 口径不同 |
| 看板账龄 | `ageHours` 用 `updatedAt`（`dashboard.service.ts:107`） | 任何编辑都会重置"超 24h/48h" |
| 报表 `topProducts` | 主表 `groupBy`（`reports.service.ts:49-56`） | 多款订单金额归首款 |
| 报表 `payable` | 与 `received` 完全相同（`reports.service.ts:74,79`） | 字段无意义 |
| 报表 `reportCount` | 明细行数（`reports.service.ts:102`） | 命名像"报单数"，语义错 |
| 订单统计 `paymentCount` | 订单行数（`orders.service.ts:526`） | 收款环节已下线，字段无意义 |

建议：统一一份"营收/成本/退款/毛利"口径文档，看板与统计共用同一聚合函数；删掉 `payable/paymentCount/reportCount` 等历史字段；账龄改用 `createdAt/orderedAt`。

#### P2-5 看板图表标题与内容不符

- 卡片标题是"近 30 日订单金额"（`daily-board.tsx:167`）。
- 图表只画了 `<Bar dataKey='orders' name='订单量'>`（`daily-board.tsx:178`），后端返回的 `amount` 完全没渲染；右侧 `YAxis` 也是空的。
- 影响：用户以为看到金额趋势，实际看到的是订单量。
- 建议：补 `amount` 的 Bar/Line（用右轴），或把标题改成"近 30 日订单量"。

#### P2-6 非法日期参数会直接 500

- `orders.list`、`orders.stats`、`pickup.list` 用 `new Date(`${dateFrom}T00:00:00`)`，DTO 只做 `@IsString`（`orders.service.ts:222-231,290-296`、`pickup.service.ts:59-70`）。
- `CreateRevisitDto.contactedAt` 也没有 `@IsDate`/`@Type`（`aftersale.dto.ts:8-18`）。
- 传入 `dateFrom=abc` 时 `new Date('abcT00:00:00')` 是 `Invalid Date`，Prisma 抛：

```text
Invalid value for argument `gte`: Provided Date object is invalid. Expected Date.
```

- 影响：URL 被手工篡改或前端拼错日期时，接口 500 而不是 400；日志里是一串 Prisma 错误。
- 建议：DTO 用 `@Matches(/^\d{4}-\d{2}-\d{2}$/)` + 业务层校验 `Number.isNaN(date.getTime())`，统一抛 400。

#### P2-7 上传图片通过静态目录公开，未鉴权

- `main.ts:37` 用 `app.useStaticAssets(join(process.cwd(),'uploads'), { prefix:'/api/uploads/' })` 暴露上传目录。
- 上传接口本身有 `JwtAuthGuard`（`uploads.module.ts:20`），但**静态文件请求不经过 Nest 守卫**；任何拿到 URL 的人都能直接访问。
- 上传内容包含订单确认截图、面单照片、售后照片等，可能含姓名、电话、地址。
- 文件名为 `时间戳-8位随机hex.ext`，不易枚举，但 URL 会出现在页面/日志/复制分享中。
- 另外只校验扩展名，不校验 MIME/魔数（`uploads.module.ts:34-41`），可上传伪装成图片的文件；虽然按扩展名返回 `image/*`，风险较低，但建议补 `file-type` 校验。
- 建议：改为受控下载接口（校验登录 + 订单归属），或至少加签名 URL/短期 token；补 `X-Content-Type-Options: nosniff`。

#### P2-8 认证与前端令牌存储偏弱

- 登录无限流/锁定（无 `@nestjs/throttler`，`package.json` 无相关依赖）。
- 改密最小长度 6（`change-password.dto.ts:9`）；种子默认 `admin/admin123`（`scripts/seed.mjs`），且 `seed.mjs` 每次运行都会把已有用户密码重置为默认值（upsert 的 `update` 含 `passwordHash`）。
- 前端 token 同时写入非 HttpOnly Cookie（名字还是模板遗留的 `thisisjustarandomstring`）和 `localStorage`（`auth-store.ts:4-27`）；Cookie 无 `Secure`/`SameSite` 属性（`cookies.ts:24-26`）。
- CORS `origin: true, credentials: true`（`main.ts:35`）；Nginx 未设置 CSP/`X-Frame-Options`/`X-Content-Type-Options`（`web/nginx.conf`）。
- 影响：XSS 可直接窃取 token；公网部署时 CORS 过宽；暴力破解无成本。
- 建议：登录限流 + 失败延迟/锁定；密码最小 8~10 位并禁止默认密码；token 改 HttpOnly Cookie（SameSite=Lax/Strict）或短期 access + refresh；收紧 CORS 白名单；加安全响应头。

#### P2-9 备份/上传/统计的超时设置偏短

- axios 全局 `timeout: 15000`（`api.ts:4-7`）。
- `downloadBlob`（备份/导出）用默认 15s（`api.ts:953-981`）；`restoreDatabase` 单独 60s（`api.ts:1012-1021`）。
- `uploadFile`（8MB 图片）也用默认 15s（`api.ts:943-951`）。
- 影响：慢网络或大库（备份/恢复上限 200MB）时，前端先超时，用户以为失败；后端可能已经成功，造成"重复点/重复上传"。
- 建议：备份/恢复单独设置 5~10 分钟；上传按大小动态设置；超时后给"可能已成功，请刷新确认"的提示。

#### P2-10 SQLite 并发与多步事务仍有不一致窗口

- 未设置 `journal_mode=WAL` 或 `busy_timeout`（全仓无相关 PRAGMA），仅售后单写流程做了有限重试（`aftersales.service.ts:508-523`）。
- `ship()` 的明细累加在事务内（`shipments.service.ts:284-351`），但运费重算、物流写入、状态流转都在事务外（`shipments.service.ts:353-441`）；任一步失败会出现"明细已加、状态/物流未同步"。
- `unship()` 同样是"作废运单 → 清零已发 → 状态回退"三步非事务（`shipments.service.ts:610-647`）。
- `orders.create()` 的客户同步在事务外（`orders.service.ts:134`）；客户不存在/写失败时订单已落库但接口 500，用户重试会重复建单。
- 建议：把 ship/unship 收进单事务（或引入 outbox/补偿）；客户同步失败不回滚订单时至少返回可识别错误；SQLite 开 WAL + busy_timeout，并对订单/发货写路径统一重试。

#### P2-11 无索引、无分页，数据量上来后查询会明显变慢

- `schema.prisma` 中 `@@index` 数量为 **0**；所有 `contains` 搜索、状态过滤、`createdAt` 区间都是全表扫描。
- `shipments.workbench` 返回全量匹配订单（含 items/legs/qc），无分页（`shipments.service.ts:76-160`）。
- `orders.stats` 把区间内所有订单读入内存聚合（`orders.service.ts:298-338`）；`reports.summary`、`dashboard.summary` 类似。
- 列表分页只有 orders/products/customers 有；pickup/aftersales/shipments 没有。
- 建议：给高频过滤列加索引（`SalesOrder.status/createdAt/customerId`、`SalesOrderItem.orderId/productName`、`LogisticsLeg.trackingNo/orderId`、`Aftersale.status/orderId`）；为 shipments/pickup/aftersales 加分页；统计改用 SQL 聚合或物化汇总。

#### P2-12 无 migrations、无自动备份、无健康检查、无维护模式

- 无 `prisma/migrations/`，靠 `db push` + 启动自愈；结构演进不可追溯、不可回滚。
- 备份只能手动点按钮或手动 `tar`（`docs/DEPLOY.md`），没有定时任务/保留策略（仅恢复前快照保留 5 份）。
- 恢复期间没有维护模式/流量摘除；正在进行的请求可能在 `$disconnect/$connect` 之间失败。
- Compose 无 `healthcheck`；Nginx 在 server 未就绪时缓存 upstream，需要手动 `restart web`（文档已注明，但属于部署脆弱点）。
- 建议：引入 migrations（或至少 schema 版本 + 变更脚本流程）；加 cron 备份 + 异地副本；恢复前切维护页/暂停写入；加 `/api/health` 与 Compose healthcheck。

#### P2-13 演示/模板代码与假数据仍在生产构建里

- 路由可达但侧边栏未暴露：`apps`、`chats`、`tasks`、`users`、`help-center`、`sign-up`、`forgot-password`、`otp`、`sign-in-2`。
- 这些页面大量使用 `@faker-js/faker` 生成假数据（`features/users/data/users.ts`、`features/tasks/data/tasks.ts`）；`@faker-js/faker` 在 `devDependencies`，却被业务源码 import。
- 设置页里 `profile`、`account`、`notifications`、`display` 都是 `showSubmittedData` 假提交，不落库；侧边栏却把它们当作正式功能。
- 构建产物里出现 480KB 的 `en-*.js` chunk，与 faker 的 en locale 相符；另有 users/tasks/chats 独立 chunk。
- 影响：包体变大；生产构建依赖 devDependency（若改用 `--prod` 安装会直接构建失败）；用户点进假页面会以为系统有功能但没保存。
- 建议：删除演示路由与依赖，或移到独立的 storybook/示例目录；设置页只保留真实功能（安全、系统参数、外观）；`faker` 移出生产依赖图。

#### P2-14 前端没有路由级鉴权，登录后展示的也不是当前用户

- `_authenticated/route.tsx` 只渲染布局，没有 `beforeLoad`/鉴权守卫（全仓搜不到 `beforeLoad`）；未登录直接访问 `/orders` 会先渲染布局，再靠 API 401 拦截跳转。
- 登录后 `auth.user` 写入 store，但侧边栏 `sidebarData.user` 与 `ProfileDropdown` 是硬编码"管理员/admin"（`sidebar-data.ts`、`profile-dropdown.tsx:35-37`），`auth.user` 从未被展示或用于角色判断。
- 影响：多用户场景下所有人看到同一个"管理员"；无法按角色隐藏管理员入口；刷新后 `user` 丢失（只持久化 token）。
- 建议：加 `beforeLoad` 守卫；从 `/auth/me` 拉当前用户并渲染；按 `role` 控制系统参数等入口。

#### P2-15 品牌与文案残留

- `web/index.html:32` 标题、`auth-layout.tsx:11` 登录页品牌、`sidebar-data.ts` 团队名均为 **Ale Studio**；`web/package.json` 名称仍是 `shadcn-admin`。
- 订单列表搜索占位符写"款号"（款号已取消）；部分设置页描述仍是英文。
- 影响：对外展示不专业，用户会怀疑是不是装错了系统。
- 建议：统一品牌名/标题/favicon；清理模板英文文案；占位符改为"款名"。

### 5.3 P3 级

| 编号 | 问题 | 证据/影响 | 建议 |
| --- | --- | --- | --- |
| P3-1 | 档口自提数量没有 `@Min(0)`，可入库负数 | `create-pickup-record.dto.ts:30-35`；负数数量会让 `remainingQty` 逻辑出现异常 | 加 `@Min(0)`（或 `@Min(1)`） |
| P3-2 | `revisitDays` 设置存了但没人用 | 全仓只有 `system.module.ts` 读写，无业务消费；UI 却写"发货 N 天后提示回访" | 实现提醒，或删掉该设置/文案 |
| P3-3 | 系统参数页描述"物流停滞阈值"，但表单没有该字段 | `system-settings.tsx:38` vs `:68-84` 只有 `revisitDays` | 补输入框，或改描述 |
| P3-4 | `SystemSettings` 类型含 `prefixReport`，后端无此键 | `api.ts:1173-1178` vs `system.module.ts:50-79` | 删掉类型字段；由于表单数据来自后端响应，当前不会触发 400，但类型是假的 |
| P3-5 | `Payment`、`ReceivingQc` 模型/接口"只读不写" | 全仓无 `payment.create/update`、无 `receivingQc.create`；`Payment` 仅详情读取/删除 | 删除死模型，或补写入流程 |
| P3-6 | `Payment` 相关字段/导出类型残留 | `paymentCount`、`exportCsv('payments')`（后端不支持 payments）、UI 类型 `PaymentItem` | 一并清理 |
| P3-7 | `products.service.setStatus()` 无路由调用 | 全仓只有定义 | 删除或接上"上/下架"按钮 |
| P3-8 | `SalesOrder.status` 的 `ARRIVED/QC_PASSED/QC_FAILED/PENDING_PAYMENT/PENDING_REPORT` 已废弃但仍参与流转/筛选 | `order-status.ts` 注释已标"历史数据出口"；shipments 仍允许从 ARRIVED/QC_PASSED 发货 | 明确"仅历史兼容"，UI 不再作为正常入口 |
| P3-9 | `product.status='deleted'`/`customer.status='deleted'` 约定从未写入 | 只有查询过滤；删除仍是硬删除 | 与 P2-2 一起改为软删除 |
| P3-10 | 单号生成存在并发碰撞风险 | `numbering.service.ts:42-62` 先扫描当日最大序号再插入；无唯一冲突重试 | 加唯一约束冲突重试（P2002）或独立序列表 |
| P3-11 | CSV 导入绕过 DTO 校验 | `system.module.ts:275-354` 直接 `prisma.create`；负数数量/非法电话/任意状态都能入库 | 复用 DTO 或显式校验 |
| P3-12 | CSV 导入受默认 100KB JSON body 限制 | Nest/Express 默认 `express.json` limit 100kb，未配置更大；大 CSV 会 413 | 改为 multipart 上传或提高该路由 body 限制 |
| P3-13 | 备份/恢复/上传超时偏短 | 见 P2-9 | 同上 |
| P3-14 | 自提不存在 id 返回 500 而非 404 | `pickup.service.ts:84-95,147-150` 用 `findUniqueOrThrow`/直接 delete | 先查再抛 `NotFoundException` |
| P3-15 | `@Type(() => Boolean)` 会把字符串 `"false"` 转成 `true` | `create-pickup-record.dto.ts:39-41`、`mark-pickup-batch.dto.ts` | 用 `@Transform` 显式解析 |
| P3-16 | 订单创建时 `productId` 不存在会触发 FK 错误 500 | `orders.service.ts:112-123` 直接用传入 `productId` | 解析不到时置空或抛 400 |
| P3-17 | 订单删除会连带删除售后/收款/日志 | `orders.service.ts:822-831` | 明确审计策略；已退款订单是否允许删需产品确认 |
| P3-18 | `PARTIALLY_SHIPPED` 在列表页显示"删除"，后端因有效运单拒绝 | `orders-list.tsx:44` 的禁删集合不含它；`orders.service.ts:816-821` 会拦 | 前端禁删集合与后端完全对齐 |
| P3-19 | 列表状态筛选缺 `SHIPPED/RECEIVED/PARTIALLY_SHIPPED/AFTER_SALE` 等 | `orders-list.tsx:33-41` 只有 7 项 | 补齐或改为下拉全状态 |
| P3-20 | 档口自提列表/售后列表无分页 | `pickup.list`、`aftersales.list` 返回全量 | 加分页 |
| P3-21 | 全局搜索/订单搜索的 `contains` 未转义 `%/_` | Prisma SQLite `contains` 生成 LIKE，输入 `%` 会变通配符 | 转义或使用全文索引 |
| P3-22 | 金额用 Float 而非 Decimal | schema 全部 `Float`；已有 `toFixed/整数分` 兜底，但跨表累加仍有理论误差 | 评估迁移 Decimal，或继续集中舍入 |
| P3-23 | 无请求日志/结构化日志/追踪 | 仅 `main.ts` 启动日志；排障只能看容器 stdout | 加请求 ID + 访问日志 + 错误日志 |
| P3-24 | 无 graceful shutdown | 未 `app.enableShutdownHooks()`；SIGTERM 时 Prisma 不一定优雅断开 | 启用 shutdown hooks |
| P3-25 | 无 OpenAPI/契约生成 | 前后端 API 类型手工维护，已出现 `SystemSettings` 漂移 | 引入 `@nestjs/swagger` 或生成客户端 |
| P3-26 | `@nestjs/observe`、`@nestjs/mau`、`deploy` 脚本为 starter 残留 | `AGENTS.md` 已注明 observe 未接线 | 删除未用依赖/脚本 |
| P3-27 | `seed.mjs` 每次运行都会重置已有管理员密码 | `scripts/seed.mjs` upsert 的 `update` 含 `passwordHash` | 改为"仅创建"，或加 `--force-reset` |
| P3-28 | 本地存在两份分叉的 `dev.db` | `server/dev.db`（25 商品/15 档口/27 自提）与 `server/prisma/dev.db`（25/15/32）；`DATABASE_URL=file:./dev.db` 按 schema 目录解析到后者 | 删除根目录副本，避免改错库/备份错库 |
| P3-29 | 18 个 `dev.db.bak-*` 与上传文件堆积 | `server/prisma` 下 18 个备份（约 2.6MB）+ `server/uploads` 约 3MB | 移出工作区或定期清理 |
| P3-30 | 未跟踪的评估/工具产物 | `PROJECT_ANALYSIS.md`、`docs/*_2026-12-22.md`、`docs/REPAIR_REPORTS/`、`acl-recovery/`、`.box-agent-scratch/`、`docs/.tmp_probe_sessions.py` | 归入 `docs/` 并提交，或加入 `.gitignore` |
| P3-31 | `.worktrees/`、`.box-agent/` 只写在 `.git/info/exclude` | 换机器/换协作者会重新出现 | 移入 `.gitignore` |
| P3-32 | server 未忽略 `coverage/` | `web/.gitignore` 有 `/coverage`，server 没有；跑覆盖率会产生未跟踪目录 | 加 `coverage/` |
| P3-33 | 文档漂移 | `server/AGENTS.md:100` 仍说"只有 products.service.spec.ts 一个单测"；实际 12 个；JWT 默认值描述未反映 fail-fast | 更新 AGENTS/README |
| P3-34 | pnpm 配置漂移 | `package.json` 的 `pnpm.onlyBuiltDependencies` 被 pnpm 11 忽略；server 已迁移到 `pnpm-workspace.yaml`，web 仅 `allowBuilds: esbuild`；本地 11.7.0 vs web 声明 12.23.0 | 统一 pnpm 版本与配置位置 |
| P3-35 | 无 health 端点、无自动备份、无监控告警 | 见 P2-12 | 同上 |
| P3-36 | Nginx 无 gzip/缓存/安全头 | `web/nginx.conf` 仅反代与 SPA fallback | 加 gzip、hashed asset 长缓存、CSP/XFO/nosniff |
| P3-37 | 容器镜像含 devDependencies | `server/Dockerfile` 把 build 阶段 `node_modules` 整体复制到 runner | 生产阶段 `pnpm prune --prod` 或多阶段只装 prod |
| P3-38 | 登录/会话文案英文 | `main.tsx` 的 `Session expired!`、`Internal Server Error!` | 中文化 |
| P3-39 | 删除用 `window.confirm`，风格不统一 | 多个页面用原生 confirm，已有 `ConfirmDialog` 未统一使用 | 统一组件 |
| P3-40 | 多款建单前端无 20 款上限提示 | 后端 `@ArrayMaxSize(20)`，前端 `addLine` 无限制 | 前端限制并提示 |

---

## 六、与既有报告的差异与修正

本轮对 `docs/` 下三份既有报告做了独立复核，确认大部分结论成立，同时修正几处容易误导的说法：

| 既有说法 | 本轮核验 | 修正 |
| --- | --- | --- |
| "把 `dev.db`/`*.bak` 移出版本库" | `git ls-files` 中没有任何 `*.db`；`.gitignore` 已含 `**/*.db*` | **它们本来就没有被跟踪**，不需要"移出版本库"；需要的是清理本地副本/分叉，见 P3-28/29 |
| "前端浏览器测试无法运行，缺 chromium" | 本轮实跑成功：29 文件/205 用例，51 失败 | 当前环境**可运行**；失败是测试与实现脱节，不是环境缺依赖 |
| "JwtAuthGuard 是全局守卫" | `app.module.ts` 没有 `APP_GUARD`；12 个控制器逐个 `@UseGuards` | 不是全局守卫；新增控制器若忘记挂会裸奔，建议改全局守卫 + `@Public` |
| "前端/后端可删状态集合不一致" | `orders-list.tsx:44` 与 `orders.service.ts:804-809` 完全一致 | 集合一致；真正的差异是 `PARTIALLY_SHIPPED` 有有效运单时前端仍显示删除（P3-18） |
| "报表 `groupBy(['productName','productName'])` 会崩" | 临时库实测可执行 | 不会崩，但是明显代码瑕疵；真正的报表问题是多款订单金额归首款（P1-3） |
| "系统参数 `prefixReport` 会导致保存 400" | 前端表单数据来自后端响应，响应里没有 `prefixReport`，因此不会发送 | 当前不会 400；但类型是假的（P3-4），若有人手工构造表单就会 400 |
| "前端测试失败是环境 flaky" | 失败文件全部是模板/演示组件或过期英文断言；`search-provider` 是缺 `QueryClientProvider` | 不是 flaky，是测试没跟上实现；业务测试是通的 |

同时确认既有报告的这些正面结论成立：

- 6 组 P0 整改（涉及 R-01/02/03/04/05/06/07/09/26）均有代码与单测证据，见第四章。
- 后端单测 12 文件/115 用例全通过；oxlint 0 error/2 warning。
- 前端 `tsc -b`、`vite build` 通过。
- 无 migrations、无 `@@index`、金额用 Float、模板残留、超大文件等结构性判断成立。

---

## 七、评分说明

| 维度 | 分数 | 打分理由 |
| --- | :---: | --- |
| 业务完整度 | 8.0 | 主链 + 多款 + 部分发货 + 撤回 + 售后退款 + 回访 + 自提 + 导入导出 + 备份恢复都在，且不是摆设 |
| 架构与分层 | 7.0 | 模块职责清楚、共享服务抽出；扣分在 `system.module.ts` 745 行、`api.ts` 1,096 行、`pickup-page` 1,432 行等超大文件，以及 `SystemModule` 未导入 `AuthModule` 却使用其守卫的"碰巧能跑"接线 |
| 核心数据正确性 | 7.0 | 退款/发货/状态机不变量强；扣分在 ship/unship/create 的多步事务边界、多款外围一致性、恢复列校验 |
| 安全与权限 | 6.0 | fail-fast、tokenVersion、AdminGuard、全控制器鉴权是加分项；扣分在公开上传、无限流、token 存储、CORS、无安全头、弱密码策略 |
| 测试与质量门禁 | 3.0 | 后端单测质量高；但 E2E 必失败、前端 25% 测试失败、CI 不跑测试、Lint 未过，门禁整体不可信 |
| 前端体验 | 5.5 | 核心页面可用、中文文案基本到位；扣分在订单分页、错误提示、假设置页、品牌残留、图表错标、原生 confirm |
| 交付与运维 | 6.5 | 非 root、回环、时区、备份恢复原子性是亮点；扣分在无 migrations/索引/WAL/自动备份/健康检查/维护模式 |
| 可维护性与文档 | 5.0 | 注释清晰、无 TODO 堆积；扣分在死代码/演示页、faker 进生产依赖图、文档漂移、工作区卫生 |

**综合 6.0/10**：作为"单管理员、内网、低频"的工具已经够用；要扩展团队/订单量/公网访问，先补 P1 与 P2-8/10/11/12。

---

## 八、整改路线图

### 阶段 0（1–3 天，止血）

1. 订单列表接分页（P1-1）。
2. 恢复后校验/补齐列，或恢复后执行 `db push` 并回滚（P1-2）。
3. CI 增加 server `tsc + vitest + oxlint`、web `tsc -b + vitest + eslint`（P1-4）。
4. 删除/重写 `app.e2e-spec.ts`；修 `search-provider` 测试的 `QueryClientProvider`；删除或更新演示页测试（P1-4）。
5. 修 4 个 ESLint error（hooks 规则）；统一 API 错误提示（P2-3）。
6. 后端 `orders.list` 等日期参数加格式校验（P2-6）。

### 阶段 1（1–2 周，核心一致性）

7. 多款订单的搜索/筛选/库存/导出/报表全部按明细处理（P1-3）。
8. 明确"是否跟踪签收/异常"：补 UI 或删死接口（P1-5）。
9. 编辑订单同步客户地址簿；商品/客户改软删除或删除前检查（P2-1/2）。
10. 统一看板/报表/统计口径；修图表标题/amount（P2-4/5）。
11. 上传图片改受控访问；登录限流、密码策略、token 存储、CORS/安全头（P2-7/8）。
12. 备份/恢复/上传超时调整；恢复期间维护模式（P2-9/12）。

### 阶段 2（2–6 周，工程化）

13. 加索引、WAL/busy_timeout、列表分页、统计 SQL 化（P2-10/11）。
14. 引入 migrations（或 schema 版本 + 变更脚本）；定时备份 + 异地副本；healthcheck（P2-12）。
15. 删除演示路由/faker/死模型/死接口；设置页只保留真实功能（P2-13）。
16. 路由级鉴权、当前用户展示、角色控制（P2-14）。
17. 拆分 `api.ts`/`pickup-page`/`order-create`/`system.module`；统一品牌（P2-15、P3-*）。

### 阶段 3（长期）

18. 结构化日志/请求追踪/错误上报；OpenAPI 契约；优雅停机（P3-23/24/25）。
19. RBAC 细分与操作审计；金额 Decimal 评估；多实例部署评估（SQLite 单写限制）。

---

## 九、结论

`shipping-system` 不是"demo 级项目"：它有真实业务闭环、有对账/退款/发货不变量、有 115 个后端单测和全链路 HTTP 测试，也有非 root 容器、回环绑定、时区、原子恢复这些"踩过坑才会做"的细节。**上一轮被视为高危的 6 项 P0 已经高质量修复，这是本轮最重要的确认。**

当前真正限制它的不是"功能不够"，而是三件事：

1. **用户能不能看到全部数据**（订单分页）；
2. **灾备能不能真的救回来**（恢复列校验）；
3. **多款订单在各页面是否一致**（搜索/库存/导出/报表）。

这三件事都不需要重写架构，属于"补齐外围一致性 + 加门禁"的工作。把阶段 0/1 做完，项目会从"能用"变成"敢长期用"；阶段 2 做完，才适合扩团队、扩订单量或开放公网。

---

## 附录 A：关键证据索引

| 主题 | 文件:行 |
| --- | --- |
| 订单默认分页 20 | `server/src/orders/orders.service.ts:217` |
| 订单搜索只查主表 | `server/src/orders/orders.service.ts:246-254` |
| 前端不传 page | `web/src/lib/api.ts:166-184`；`web/src/features/orders/orders-list.tsx:72-85` |
| 列表底部只显示 total | `web/src/features/orders/orders-list.tsx:446` |
| 恢复关键表 | `server/src/system/system.module.ts:103` |
| 恢复预校验 | `server/src/system/system.module.ts:181-205` |
| 换库后校验 | `server/src/system/system.module.ts:614-627` |
| 只自愈 PickupRecord | `server/src/prisma/prisma.service.ts:52-77` |
| tokenVersion 列 | `server/prisma/schema.prisma:18` |
| 库存只看主表 | `server/src/system/system.module.ts:746-785` |
| 导出只看主表 | `server/src/system/system.module.ts:365-413` |
| 全局搜索只看主表 | `server/src/system/system.module.ts:630-709` |
| 报表 Top 商品主表 groupBy | `server/src/reports/reports.service.ts:49-56` |
| 发货事务边界 | `server/src/shipments/shipments.service.ts:284-351,353-441` |
| 撤回非事务 | `server/src/shipments/shipments.service.ts:610-647` |
| 建单后同步客户在事务外 | `server/src/orders/orders.service.ts:134` |
| 商品/客户硬删除 | `server/src/products/products.service.ts:91-95`；`server/src/customers/customers.service.ts:46-50` |
| 可选关系默认 SetNull | `server/prisma/schema.prisma:79-85,136-137` |
| 前端错误处理读 title | `web/src/lib/handle-server-error.ts:22-24` |
| 全局 mutation onError | `web/src/main.tsx:39-49` |
| 看板毛利不扣退款 | `server/src/dashboard/dashboard.service.ts:168-172` |
| 看板账龄用 updatedAt | `server/src/dashboard/dashboard.service.ts:107` |
| 看板图表只画订单量 | `web/src/features/dashboard/daily-board.tsx:167-179` |
| 非法日期 → Prisma 错 | `server/src/orders/orders.service.ts:222-231`；`server/src/pickup/pickup.service.ts:59-70` |
| 上传静态公开 | `server/src/main.ts:37` |
| CORS | `server/src/main.ts:35` |
| token 双写 | `web/src/stores/auth-store.ts:4-27`；`web/src/lib/cookies.ts:24-26` |
| 无路由守卫 | `web/src/routes/_authenticated/route.tsx`（全仓无 `beforeLoad`） |
| 演示路由 | `web/src/routes/_authenticated/{apps,chats,tasks,users,help-center}`；`web/src/routes/(auth)/{sign-up,forgot-password,otp,sign-in-2}.tsx` |
| 假设置页 | `web/src/features/settings/{profile,account,notifications,display}` 使用 `showSubmittedData` |
| faker 进生产源码 | `web/src/features/users/data/users.ts:1`；`web/src/features/tasks/data/tasks.ts:1` |
| 品牌残留 | `web/index.html:32`；`web/src/features/auth/auth-layout.tsx:11`；`web/src/components/layout/data/sidebar-data.ts` |
| 自提负数数量 | `server/src/pickup/dto/create-pickup-record.dto.ts:30-35` |
| 单号并发 | `server/src/shared/numbering/numbering.service.ts:42-62` |
| CSV 导入绕过 DTO | `server/src/system/system.module.ts:275-354` |
| CI 无测试 | `.github/workflows/build-images.yml` |
| E2E 模板 | `server/test/app.e2e-spec.ts:18-24` |

## 附录 B：本轮实跑输出摘要

```text
server vitest:  Test Files 12 passed (12); Tests 115 passed (115)
server coverage: Statements 58.32% | Branches 42.58% | Functions 51.05% | Lines 61.14%
server oxlint:  Found 2 warnings and 0 errors (82 files)
server e2e:     1 failed (expected 200, got 404)
server tsc:     exit 0
server nest build: exit 0
web tsc -b:     exit 0
web vite build: exit 0 (built in 1.10s)
web eslint:     7 problems (4 errors, 3 warnings)
web vitest:     Test Files 12 failed | 17 passed (29); Tests 51 failed | 154 passed (205)
web knip:       6 unused files, 2 unused devDeps, 4 unused API functions, 17 unused types
```

失败的前端测试文件（按失败数）：

```text
src/context/search-provider.test.tsx                        8
src/features/tasks/components/tasks-mutate-drawer.test.tsx  6
src/features/tasks/components/tasks-multi-delete-dialog...   5
src/features/tasks/components/tasks-import-dialog...         4
src/features/users/components/users-invite-dialog...         5
src/features/users/components/users-action-dialog...         4
src/features/users/components/users-multi-delete-dialog...   4
src/features/users/components/users-delete-dialog...         2
src/features/auth/sign-in/components/user-auth-form...       4
src/features/auth/sign-up/components/sign-up-form...         4
src/features/auth/forgot-password/...form...                 3
src/features/auth/otp/components/otp-form...                 2
```

## 附录 C：评估边界声明

- 本报告基于 2026-12-23 00:00–00:20（Asia/Shanghai）时点 `main@7cd2a04` 的源码与本地实测。
- 未使用子智能体；所有检查由单一 Agent 直接执行。
- 未验证 Docker/Compose/Nginx 的实际运行，只做静态审查；部署相关结论需在目标服务器复核。
- 未接触生产数据；本地 `dev.db` 数据量很小，性能与"超过 20 条订单"的用户影响需在生产数据上验证。
- 前端测试失败数为当前环境单次实测；不同 Node/pnpm/Chromium 版本可能有细微差异，但失败原因（选择器过期、缺 Provider）是确定的。
