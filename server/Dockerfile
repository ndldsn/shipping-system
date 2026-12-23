FROM node:22 AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM node:22 AS build
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# 在会被丢弃的构建阶段完成生成、编译和生产依赖裁剪，
# 避免 dev 依赖进入最终镜像的 node_modules 层或留下白化层。
RUN pnpm exec prisma generate \
  && pnpm build \
  && pnpm prune --prod \
  && node node_modules/prisma/build/index.js generate

# 运行时使用同版本 Debian slim（glibc），Prisma 引擎兼容性与完整版一致；
# 完整版 node:22 自带的编译工具链只留在上面的构建阶段，不进入最终镜像。
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    DEBIAN_FRONTEND=noninteractive
# 统一容器时区为上海：日界、单号日期与「今日」统计按北京时间计算（R-09）
ENV TZ=Asia/Shanghai
RUN apt-get update \
  && apt-get install -y --no-install-recommends tzdata openssl ca-certificates \
  && ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd -r app && useradd -r -g app app
COPY --from=build --chown=app:app /app/package.json ./package.json
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --from=build --chown=app:app /app/prisma ./prisma
COPY --from=build --chown=app:app /app/scripts ./scripts
USER app
EXPOSE 3000
CMD ["sh", "-c", "node scripts/migrate.mjs && exec node dist/main.js"]
