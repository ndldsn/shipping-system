# 前端（web）

出货管理系统前端。React + Vite 单页应用，构建产物由 nginx 托管，`/api` 反代到后端。

## 技术栈

| 用途 | 选型 |
| --- | --- |
| UI 框架 | React 19 |
| 构建 | Vite 8 |
| 路由 | TanStack Router 1.x（文件式路由，`src/routes/`） |
| 数据请求 | TanStack Query 5 + axios（`src/lib/api.ts`） |
| 样式 | TailwindCSS 4 + Radix UI（shadcn/ui 组件体系） |
| 表单校验 | react-hook-form 7 + Zod 4 |
| 测试 | Vitest 4（浏览器模式，Playwright） |
| Lint / 格式 | ESLint 10 / Prettier |

## 本地开发

包管理器是 **pnpm**（`package.json` 里 `packageManager` 已锁定版本，`pnpm-lock.yaml` 为唯一锁文件）。

```bash
pnpm install
pnpm dev        # http://localhost:5173
```

开发服务器需要后端同时运行在 `localhost:3000`。`vite.config.ts` 已把 `/api` 代理到 `http://localhost:3000`，无需配置跨域。后端的启动方式见 `../docs/DEPLOY.md` 附录 B。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 开发服务器 |
| `pnpm build` | `tsc -b && vite build`，产物在 `dist/` |
| `pnpm preview` | 预览构建产物 |
| `pnpm lint` | ESLint |
| `pnpm format` | Prettier 写入 |
| `pnpm test` | Vitest（无头浏览器） |
| `pnpm test:browser:install` | 首次跑测试前安装 Chromium |

## 目录结构

```
src/
├── routes/          文件式路由（TanStack Router 自动生成 routeTree.gen.ts）
├── features/        按业务域划分的页面与组件
├── components/      通用组件（layout / ui / 业务公共件）
├── lib/api.ts       全部后端接口的类型定义与调用封装
└── assets/          静态资源与图标
```

业务页面位于 `src/features/`，与侧边栏导航一一对应：仪表盘、销售订单（含新建/详情/统计）、发货管理、售后管理、商品款式、客户管理、档口管理、档口自提、统计分析、基础数据、设置。

`src/features/` 下另有 `apps`、`chats`、`tasks`、`users` 四个目录及其路由，是初始化时沿用的上游示例页，**未接入侧边栏导航、也不调用本系统接口**。改动业务时不必参照它们。

## 与后端对接

- 接口基础路径取自 `import.meta.env.VITE_API_BASE`，缺省为 `/api`。
- 所有请求封装集中在 `src/lib/api.ts`，类型与后端 DTO 手动保持一致，改动接口时两边要同步。
- 文件上传走 `POST /api/uploads`（8MB 上限，仅 jpg/png/webp/gif）；数据库恢复走 `POST /api/system/restore`（200MB 上限）。这两处的反代层限制见 `../docs/DEPLOY.md` 第 3.3 节。

## 部署

前端不单独部署，随 `docker compose` 一起走：镜像由 GitHub Actions 构建并推到 Docker Hub，容器内用 nginx 托管 `dist/` 并反代 `/api`。完整步骤见 `../docs/DEPLOY.md`。

`nginx.conf` 是容器内实际生效的反代配置（`Dockerfile` 里拷到 `/etc/nginx/conf.d/default.conf`），改动上传大小或超时策略请改这个文件，而不是宿主机配置。
