# shipping-system 部署手册（Docker Compose）

代发订单系统的生产部署说明。本文基于实际部署验证整理，**从零到可用只需一节命令**。

## 0. 架构与前置条件

### 0.1 架构

| 服务 | 技术栈 | 容器内端口 | 说明 |
| --- | --- | --- | --- |
| `server` | NestJS 12 + Prisma + SQLite | `3000` | 启动时自动执行 `scripts/migrate.mjs`（迁移/老库接管）；**只在 compose 内网暴露，不映射宿主机** |
| `web` | React + Vite 静态产物 + nginx | `80` | `/api` 反代到 `server:3000`；映射到宿主机回环 `127.0.0.1:${WEB_PORT}` |

数据全部落在宿主机 `./data/`：`dev.db`（SQLite）+ `uploads/`（上传文件），容器重启不丢。

```
外网 → 宿主机 Nginx/Caddy (443) → 127.0.0.1:${WEB_PORT} → web 容器 nginx → server:3000
```

### 0.2 前置条件

- Linux 服务器，已安装 Docker + `docker compose` 插件
- 能从 Docker Hub 拉到 `ndldsn/shipping-system-server:latest`、`ndldsn/shipping-system-web:latest`（公开仓库，无需 `docker login`）
- 对外只开放 80/443；宿主机 `WEB_PORT` 只绑回环，不直接暴露公网
- **确认 `WEB_PORT` 没被占用**：`ss -tlnp | grep ':8080'`（若有输出，换个端口，如 8181）

---

## 1. 快速部署（从零开始）

服务器**只需要 `docker-compose.yml` 和 `.env` 两个文件**，不用 clone 整个仓库（镜像从 Docker Hub 拉）。

```bash
cd /srv/shipping-system   # 换成你的部署目录

# 1.1 下载 compose 文件
curl -fsSL -o docker-compose.yml \
  https://raw.githubusercontent.com/ndldsn/shipping-system/main/docker-compose.yml

# 1.2 写 .env
SECRET=$(openssl rand -hex 32)
cat > .env <<EOF
SERVER_IMAGE=ndldsn/shipping-system-server:latest
WEB_IMAGE=ndldsn/shipping-system-web:latest
JWT_SECRET=$SECRET
WEB_PORT=8080
EOF

# 1.3 建数据目录
mkdir -p data/uploads

# 1.4 【关键】修正数据目录属主
#     容器以非 root 的 app 用户运行，当前镜像 uid/gid 为 999:999。
#     属主不对会导致 Prisma 报 "unable to open database file: /data/dev.db" 并无限重启。
docker run --rm ndldsn/shipping-system-server:latest sh -c 'id -u app; id -g app'
chown -R 999:999 data
ls -ld data data/uploads

# 1.5 拉镜像并启动
docker compose pull
docker compose up -d

# 1.6 等 server 健康后再启动 web
#     compose 已配置 /api/health 健康检查，web 在 server healthy 后启动；
#     若仍遇到 502，再手动 restart web 重新解析 upstream。
docker compose ps                 # 确认 server 状态为 Up (healthy)
docker compose restart web

# 1.7 初始化管理员（仅首次）
docker compose exec server node scripts/seed.mjs
# 自定义密码：
# docker compose exec -e SEED_PASSWORD='你的强密码' server node scripts/seed.mjs

# 1.8 验证（必须走 web，不要直连 3000 —— 见第 2.1 节）
curl -s -X POST http://127.0.0.1:8080/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin123"}'
# 返回 {"token":"...","user":{...}} 即部署成功
```

> 上面 `WEB_PORT=8080`，如果你的 8080 被占用，改成 8181 等，并把第 1.8 步的 URL 同步改掉。

成功后：`admin/admin123` 登录，**请立即改密码**（第 1.7 步的自定义密码命令，或登录后修改）。

---

## 2. 关键设计说明

### 2.1 为什么不要直连 `127.0.0.1:3000` 验证

compose 里 `server` 只有 `expose: 3000`，**没有 `ports` 映射到宿主机**，宿主机根本访问不到它。如果服务器上恰好有别的容器占用了宿主机 3000（例如本例中的 `business-manager`），`curl 127.0.0.1:3000` 会打到错误的服务，出现 `Wrong password` 之类的假象。

正确做法：通过 web 容器反代验证，即 `http://127.0.0.1:${WEB_PORT}/api/auth/login`。

### 2.2 为什么 web 只监听回环

`docker-compose.yml` 默认把 web 映射为 `127.0.0.1:${WEB_PORT}:80`，外网无法直接访问，必须由宿主机 Nginx/Caddy 反代（第 3 节）。这样后端和前端都不直接暴露公网，只留 80/443 入口。

若不需要反代、想直接暴露端口，把该行改回 `"${WEB_PORT:-8080}:80"`（不推荐生产环境）。

### 2.3 镜像来源

镜像由 GitHub Actions（`.github/workflows/build-images.yml`）在 push 到 main / 打 `v*` tag 时构建，多架构（amd64 + arm64）推送到 Docker Hub。服务器只拉不构建。

---

## 3. 对外访问：反向代理配置

### 3.1 Nginx（推荐）

```nginx
server {
    listen 80;
    server_name shop.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name shop.example.com;
    ssl_certificate     /etc/letsencrypt/live/shop.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/shop.example.com/privkey.pem;

    # 请求体上限：必须 ≥ 200MB，否则「数据库恢复」功能会在这一层被 413 拦掉。
    # 完整链路见 2.4 节：宿主机 200m → 容器内 nginx 10m（恢复接口单独 200m）→ 后端 8m / 200m。
    client_max_body_size 200m;

    # 上传大文件时放宽超时，避免慢网络下请求体传输被掐断
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    location / {
        proxy_pass http://127.0.0.1:8080;   # = WEB_PORT
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

前端 API 用相对路径 `/api`，容器内 nginx 已处理 `/api` → `server:3000`，宿主机**不用**单独配 `/api`。

配好 `nginx -t && systemctl reload nginx`，浏览器访问域名即可。

### 3.2 Caddy

```caddyfile
shop.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

Caddy 自动申请 HTTPS 证书，最省事。它默认不限请求体大小，所以不用像 Nginx 那样配 `client_max_body_size`；如果自行加过限制，请确保 ≥ 200MB，否则数据库恢复会失败。

### 3.3 上传大小限制链路（排障必看）

上传相关接口的大小限制分布在三处，任何一处设小都会导致 413 或 `File too large`。改动任何一层都要同步：

| 层 | 限制 | 位置 |
| --- | --- | --- |
| 宿主机 Nginx | 200m | 本文 3.1 的 `client_max_body_size` |
| web 容器 nginx | 全局 10m；`/api/system/restore` 单独 200m | `web/nginx.conf` |
| 后端 multer | 图片 8MB；数据库恢复 200MB | `server/src/uploads/uploads.module.ts`、`server/src/system/system.module.ts` |

- **图片上传**（`POST /api/uploads`）：实际生效上限是 8MB，容器 nginx 的 10m 只是留出 multipart 开销余量。只接受 `jpg / jpeg / png / webp / gif`，其它扩展名返回 400。
- **数据库恢复**（`POST /api/system/restore`）：实际生效上限 200MB，只接受 `.db` 且校验 SQLite 文件头。

若页面提示上传失败，先看 `docker compose logs --tail=50 web`：出现 `client intended to send too large body` 说明卡在容器 nginx；出现 `File too large` 则是后端 multer。

---

## 4. 日常运维

### 4.1 更新到新版本

```bash
cd /srv/shipping-system
docker compose pull
docker compose up -d
docker compose restart web   # 保险起见，重解析 upstream，避免 502
docker compose ps
```

> 固定版本：把 `.env` 里镜像改成 `:1.0.0` 或 `:sha-xxxxxxx`，避免 `latest` 漂移。

### 4.2 备份与恢复

```bash
# 备份
tar czf /backup/shipping-$(date +%F).tar.gz /srv/shipping-system/data

# 数据库一致性快照（保留最近 30 份，可挂 crontab）
docker compose exec server node scripts/backup.mjs
# 0 3 * * * cd /srv/shipping-system && docker compose exec -T server node scripts/backup.mjs

# 恢复：停服务 → 覆盖 data → 起服务
docker compose down
tar xzf /backup/shipping-YYYY-MM-DD.tar.gz -C /
# 恢复后重新修正属主
chown -R 999:999 /srv/shipping-system/data
docker compose up -d
docker compose restart web
```

### 4.3 常用命令

```bash
docker compose ps                    # 状态
docker compose logs -f server        # 后端日志
docker compose logs -f web           # 前端日志
docker compose restart server        # 重启后端
docker compose down                  # 停止并移除容器（数据保留）
docker compose exec server node scripts/seed.mjs   # 建/重置管理员
curl -fsS http://127.0.0.1:8080/api/health           # 健康检查
```

> `scripts/seed.mjs` 对已存在账号默认只恢复启用状态，不重置密码；确需重置请加 `--force-reset`。

---

## 5. 排障（含实战踩坑）

### 5.1 启动报 `port is already allocated`

宿主机 `WEB_PORT` 被别的进程/容器占用（常见于 nas 上已有 searxng 等占 8080）。

```bash
ss -tlnp | grep ':8080'
docker ps -a | grep 8080
```
改 `.env` 的 `WEB_PORT`（如 8181），同步改反代配置，再 `docker compose up -d`。

### 5.2 server 无限重启，日志 `unable to open database file: /data/dev.db`

数据目录属主不对，容器内 `app` 用户（uid/gid 999）无写权限。

```bash
docker run --rm ndldsn/shipping-system-server:latest sh -c 'id -u app; id -g app'
chown -R 999:999 data
docker compose restart server
docker compose logs --tail=50 server   # 看到 "API listening on http://localhost:3000/api" 即成功
```

### 5.3 web 返回 502 Bad Gateway

web 容器在 server 尚未就绪时启动，nginx 缓存了解析失败的 upstream。

```bash
docker compose exec web getent hosts server   # 应返回容器 IP
docker compose restart web                    # 重解析
```

### 5.4 登录返回 `Wrong password` 但实际密码没错

多半是 `curl` 打到了宿主机 3000 上的其他服务。server 未映射宿主机端口，请走 web：`http://127.0.0.1:${WEB_PORT}/api/auth/login`。

### 5.5 其他

- **改 JWT_SECRET 后**：旧 token 全部失效，客户端需重新登录。
- **Prisma 在 alpine 报 openssl/musl 错误**：server 基础镜像已用 `node:22`（Debian），若自建镜像请确保不用 alpine。
- **数据目录权限**：新增子目录/文件后如再遇写失败，重跑 `chown -R 999:999 data`。

---

## 6. 注意事项

- **SQLite 单实例**：只跑一个 server 副本，**不要** scale 多个实例并发写同一个 `dev.db`。
- **敏感文件**：`.env`、`*.db`、`data/`、`uploads/` 已被 `.gitignore` / `.dockerignore` 排除，勿 `git add -f`。
- 数据库结构由 `prisma/migrations/` + `scripts/migrate.mjs` 管理；数据修复脚本（`server/scripts/*.mjs`）仍需按需手动执行。
- **升级前备份** `data/`。

---

## 附录 A：GitHub Actions 与镜像标签

- 触发：push 到 `main`、打 `v*` tag、手动 `workflow_dispatch`
- 产出：`ndldsn/shipping-system-server` 和 `ndldsn/shipping-system-web`，双架构
- 标签：`latest`（main 推送与版本发布时更新）、`sha-<短提交>`、`1.0.0` / `1.0`（打 `v1.0.0` tag 时）
- CI 需要 secrets：`DOCKERHUB_USERNAME`、`DOCKERHUB_TOKEN`（PAT）

## 附录 B：本地开发（不用 Docker）

```bash
# 后端
cd server
cp .env.example .env    # 默认值可直接跑本地开发；生产请改 JWT_SECRET（openssl rand -hex 32）
pnpm install
npx prisma generate && node scripts/migrate.mjs && node scripts/seed.mjs
pnpm build && node dist/main

# 前端（另开终端）
cd web
pnpm install
pnpm dev        # http://localhost:5173，vite 已配 /api -> localhost:3000 代理
```

`.env` 中**只有 `DATABASE_URL`、`JWT_SECRET`、`JWT_EXPIRES_SECONDS`、`PORT` 四个键会被读取**，`scripts/seed.mjs` 另外读 `SEED_USERNAME` / `SEED_PASSWORD`。注意 token 有效期键名是 `JWT_EXPIRES_SECONDS`（秒），写成 `JWT_EXPIRES="7d"` 不会生效。
