# 部署手册（Docker Compose + GitHub Actions + Docker Hub）

代发订单系统（shipping-system）的构建与部署说明。技术栈：

- **server**：NestJS 12（ESM）+ Prisma + SQLite，监听容器内 `3000`，启动时自动 `prisma db push` 建表
- **web**：React + Vite 构建静态产物，由 nginx 托管，`/api` 反代到 `server:3000`，容器内 `80`
- **数据**：全部落在 `./data`（`dev.db` SQLite + `uploads/` 上传文件）

---

## 1. 本地开发（不用 Docker）

```bash
# 后端
cd server
cp .env.example .env 2>/dev/null || echo 'DATABASE_URL="file:./dev.db"\nJWT_SECRET=*** JWT_SECRET="change-me"\nPORT=3000' > .env
pnpm install
npx prisma db push && node scripts/seed.mjs   # 建表 + 建 admin（admin/admin123）
pnpm build && node dist/main                  # 或 pnpm start:dev

# 前端
cd web
pnpm install
pnpm dev                                       # http://localhost:5173
```

---

## 2. 手动 Docker Compose 部署

在能访问源码的机器上（或先 `git clone` / `rsync` 同步代码）：

```bash
# 配置密钥（项目根 .env，docker compose 自动读取）
openssl rand -hex 32
cat > .env <<'EOF'
JWT_SECRET=***
WEB_PORT=8080
EOF

# 构建并启动（server 首启自动 prisma db push 建表）
docker compose up -d --build
docker compose logs -f server      # 确认建表与 Nest 启动成功，Ctrl+C 退出

# 首次建 admin 账号（默认 admin/admin123，建议改密码）
docker compose exec server node scripts/seed.mjs
# 或自定义：
docker compose exec -e SEED_USERNAME=admin -e SEED_PASSWORD='***' server node scripts/seed.mjs
```

访问 `http://<服务器IP>:8080/`（`WEB_PORT`）登录使用。

---

## 3. GitHub Actions 自动构建镜像 → Docker Hub

`.github/workflows/build-images.yml` 会在 **push 到 `main`、打 `v*` tag、或手动触发** 时，构建 `server` 与 `web` 两个镜像（`linux/amd64` + `linux/arm64` 双架构）并推送到 Docker Hub。

### 3.1 准备
- **Docker Hub 账号** + **Personal Access Token**（CI 登录必须用 PAT，不能用账号密码）
- GitHub 仓库 → Settings → Secrets and variables → Actions，添加两个 secret：
  - `DOCKERHUB_USERNAME`：你的 Docker Hub 用户名
  - `DOCKERHUB_TOKEN`：上面生成的 PAT

### 3.2 触发
```bash
git remote add origin git@github.com:<you>/shipping-system.git
git push -u origin main          # 自动触发 CI，产出 ...:latest
git tag v1.0.0 && git push --tags   # 版本化发布，产出 1.0.0 / 1.0-dev 等 tag
```

### 3.3 产出的镜像
- `<DOCKERHUB_USERNAME>/shipping-system-server:latest`（及版本号）
- `<DOCKERHUB_USERNAME>/shipping-system-web:latest`

在仓库 Actions 页可看每次构建日志；多架构用 buildx + GHA 缓存加速。

---

## 4. 服务器部署（拉 CI 镜像）

CI 出镜像后，服务器**不再本地 build**，直接拉取：

```bash
# 项目根 .env
SERVER_IMAGE=<你的hub用户名>/shipping-system-server:latest
WEB_IMAGE=<你的hub用户名>/shipping-system-web:latest
JWT_SECRET=***
WEB_PORT=8080

# 首次
docker compose pull
docker compose up -d
docker compose exec server node scripts/seed.mjs   # 仅首次建 admin

# 以后更新（CI 已出最新 latest）
docker compose pull
docker compose up -d
```

> 锁定版本：`.env` 里 `SERVER_IMAGE=...:1.0.0`（对应 `v1.0.0` tag 的镜像），避免 `latest` 漂移。

> 监听范围：`docker-compose.yml` 默认把 web 映射为 `127.0.0.1:${WEB_PORT}:80`，只监听宿主机回环地址，外网需经第 5 节的前置反代访问。若不需要反代、想直接暴露端口，把该行改回 `"${WEB_PORT:-8080}:80"`。

---

## 5. HTTPS / 反向代理

当前 `web/nginx.conf` 只 `listen 80`（compose 映射到 `WEB_PORT`）。正式上域名 + 加密，二选一：

### 方案 A：前置反代（推荐，容器零改动）
在宿主机或云 LB 用 Nginx / Caddy / 云厂商 LB 做 443 + TLS，把流量转到容器的 `WEB_PORT`：

```nginx
# 宿主机 Nginx 示例
server {
  listen 443 ssl http2;
  server_name shop.example.com;
  ssl_certificate     /etc/letsencrypt/live/shop.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/shop.example.com/privkey.pem;
  location / {
    proxy_pass http://127.0.0.1:8080;   # 容器 WEB_PORT
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
  }
}
```
Caddy 更省心：`shop.example.com { reverse_proxy 127.0.0.1:8080 }`（自动 HTTPS）。

### 方案 B：容器 nginx 直接做 443
`web/nginx.conf` 加一个 `server` 块：
```nginx
server {
  listen 443 ssl;
  server_name shop.example.com;
  ssl_certificate     /etc/nginx/ssl/fullchain.pem;
  ssl_certificate_key /etc/nginx/ssl/privkey.pem;
  root /usr/share/nginx/html;
  index index.html;
  location /api/ {
    proxy_pass http://server:3000/api/;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
  location / { try_files $uri $uri/ /index.html; }
}
```
并在 `docker-compose.yml` 的 `web` 服务挂载证书与端口：
```yaml
  web:
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./certs:/etc/nginx/ssl:ro
```

---

## 6. 备份与排障

- **备份**：数据都在 `./data/`（`dev.db` + `uploads/`），定期 `cp -r data/ /backup/$(date +%F)/`。恢复 = 停服务 → 覆盖回 `data/` → 起服务。
- **看日志**：`docker compose logs -f`
- **重启**：`docker compose restart`
- **只更新前端**：`docker compose pull && docker compose up -d web`
- **Prisma 在 alpine 报 openssl/musl 错误**：把 `server/Dockerfile` 的 `node:22-alpine` 换成 `node:22`（Debian），重新构建/推送。
- **端口被占**：改 `.env` 的 `WEB_PORT`。
- **改 JWT_SECRET 后**：旧 token 全部失效，所有客户端需重新登录。

## 7. 注意事项

- **SQLite 单文件**：只跑单 `server` 实例，**不要**起多个 server 副本并发写同一 `dev.db`。
- **敏感文件**：`.env`、`*.db`、`data/`、`uploads/` 已被 `.gitignore` / `.dockerignore` 排除，勿手动 `git add -f`。
- **升级前**：建议先备份 `data/`；`prisma db push` 只同步 schema，不自动跑数据迁移脚本（`server/scripts/*.mjs` 需按需手动执行）。
