# 后端（server）

出货管理系统后端。NestJS + Prisma + SQLite，提供全部业务接口，供 `web/` 前端调用。

## 技术栈

| 用途 | 选型 |
| --- | --- |
| 框架 | NestJS 12（ESM，`nodenext` 模块解析） |
| ORM | Prisma 6 |
| 数据库 | SQLite |
| 认证 | passport-jwt + `@nestjs/jwt` |
| 校验 | class-validator + class-transformer（全局 `ValidationPipe`） |
| 测试 | Vitest 4 |
| Lint | oxlint（不是 ESLint） |

## 本地开发

```bash
pnpm install
cp .env.example .env          # 默认值可直接跑本地开发
npx prisma db push            # 项目无 migrations，用 db push 同步表结构
node scripts/seed.mjs         # 初始化管理员 admin / admin123
pnpm start:dev                # http://localhost:3000/api
```

`.env` 只有 `DATABASE_URL`、`JWT_SECRET`、`JWT_EXPIRES_SECONDS`、`PORT` 四个键会被读取；`scripts/seed.mjs` 另读 `SEED_USERNAME` / `SEED_PASSWORD`。

启动成功后日志会打印 `API listening on http://localhost:3000/api`。全部路由带 `api` 全局前缀。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm start:dev` | 监听模式启动 |
| `pnpm build` | `nest build`，产物在 `dist/` |
| `pnpm start:prod` | 运行构建产物（`node dist/main`） |
| `pnpm lint` | oxlint（含类型检查），配置见 `.oxlintrc.json` |
| `pnpm format` | Prettier |
| `pnpm test` | Vitest 单元测试 |
| `pnpm test:e2e` | Vitest e2e（`vitest.config.e2e.ts`） |

## 目录结构

```
src/
├── main.ts           启动入口：全局前缀、CORS、上传静态目录、全局校验管道
├── app.module.ts     根模块
├── prisma/           PrismaService
├── auth/             JWT 登录与守卫
├── orders/           销售订单、明细、收款、订单日志
├── products/         商品款式（关联档口）
├── customers/        客户
├── base/             基础数据（分类/颜色/尺码/快递/货源地/材质）
├── stalls/           档口
├── shipments/        发货与物流段
├── aftersales/       售后
├── dashboard/        仪表盘汇总
├── reports/          统计报表
├── uploads/          图片上传
├── system/           系统参数、备份恢复、CSV 导入导出、全局搜索
├── pickup/           档口自提（独立表，与订单/款式档案解耦）
└── shared/           单号生成、订单状态机
```

**没有 `AppController` / `AppService`**——Nest 脚手架默认会生成这两个示例文件，本项目未保留。所有接口都在上面的功能模块里，新增路由请加到对应模块，不要新建根控制器。

`system` 模块的控制器直接写在 `system.module.ts` 内，没有独立的 controller 文件。

## 数据库

`prisma/schema.prisma` 定义 20 个模型。**本项目不使用 migrations**，改 schema 后用：

```bash
npx prisma db push
```

Docker 镜像启动时会自动执行 `prisma db push --skip-generate`（见 `Dockerfile`），所以线上随容器启动自动同步表结构。一次性数据修复写成 `scripts/*.mjs`，需手动执行。

> ⚠️ SQLite 删除列会重建整张表。**删除或修改字段前务必先备份 `prisma/dev.db`**，再执行 `db push`，之后核对各表行数与接口回归。

## 与前端对接

接口统一在 `/api` 前缀下，前端通过 nginx 反代访问，不直连 3000 端口。DTO 用 class-validator 装饰器声明，全局管道开启了 `forbidNonWhitelisted`——**DTO 里没声明的字段传进来会直接 400**。

## 部署

生产用 Docker Compose 部署，服务器只拉镜像不构建。完整步骤见 `../docs/DEPLOY.md`。

`package.json` 里的 `deploy` 脚本和 `@nestjs/mau` 依赖是脚手架残留，本项目未使用；实际部署路径是 Docker Compose + GitHub Actions 构建镜像。

## 关于 NestJS Observe

`@nestjs/observe` 已列入依赖，但**源码中没有任何引用**，`app.module.ts` 里没有 `ObserveModule`，应用不会上报任何遥测数据。

如需接入，这是需要主动执行的步骤：运行 `npx @nestjs/observe link` 并把 `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` 写入 `.env`，再在 `app.module.ts` 的 `imports` 中挂载 `ObserveModule`。具体写法请查该包自身文档，本仓库没有示例。

## 更多

- 项目约定与模块细节见 `AGENTS.md`（`CLAUDE.md` 引用同一份内容）。
