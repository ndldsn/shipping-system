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
RUN npx prisma generate && pnpm build

FROM node:22 AS runner
WORKDIR /app
ENV NODE_ENV=production
# 统一容器时区为上海：日界、单号日期与「今日」统计按北京时间计算（R-09）
ENV TZ=Asia/Shanghai
RUN apt-get update \
  && apt-get install -y --no-install-recommends tzdata \
  && ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable && groupadd -r app && useradd -r -g app app
COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/scripts ./scripts
RUN pnpm prune --prod \
  && node node_modules/prisma/build/index.js generate
USER app
EXPOSE 3000
CMD ["sh", "-c", "node scripts/migrate.mjs && node dist/main.js"]
