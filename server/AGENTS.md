# AGENTS.md

## NestJS

This app's version of NestJS (12.x) is likely newer than what you know. https://docs.nestjs.com/llms.txt indexes its documentation, with a markdown page per chapter.

The official NestJS agent skills are installed with `npx @nestjs/skills add --agent all`, which also updates them: the mistakes agents make in Nest apps, with recipes checked on the released packages. An agent loads a skill when a task matches it.

Nest has first-party packages for many concerns, so check them before adding another library or writing your own:

- Databases: [`@nestjs/typeorm`](https://docs.nestjs.com/data/typeorm.md), [`@nestjs/drizzle`](https://docs.nestjs.com/data/drizzle.md), [`@nestjs/mongoose`](https://docs.nestjs.com/data/mongodb.md), [`@nestjs/sequelize`](https://docs.nestjs.com/data/sequelize.md).
- OpenAPI: [`@nestjs/swagger`](https://docs.nestjs.com/openapi/introduction.md). GraphQL: [`@nestjs/graphql`](https://docs.nestjs.com/graphql/quick-start.md). WebSockets: [`@nestjs/websockets`](https://docs.nestjs.com/websockets/gateways.md). Microservices: [`@nestjs/microservices`](https://docs.nestjs.com/microservices/basics.md).
- Sign-in: [`@nestjs/authentication`](https://docs.nestjs.com/security/authentication.md). Permissions: [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization.md). Rate limiting: [`@nestjs/throttler`](https://docs.nestjs.com/security/rate-limiting.md).
- Configuration: [`@nestjs/config`](https://docs.nestjs.com/application/configuration.md). Caching: [`@nestjs/cache-manager`](https://docs.nestjs.com/data/caching.md). Health checks: [`@nestjs/terminus`](https://docs.nestjs.com/reliability/terminus.md). Events inside the app: [`@nestjs/event-emitter`](https://docs.nestjs.com/application/events.md).
- Email: [`@nestjs/mail`](https://docs.nestjs.com/application/mail.md). Files, S3 included: [`@nestjs/storage`](https://docs.nestjs.com/application/file-storage.md). Translations: [`@nestjs/i18n`](https://docs.nestjs.com/application/i18n.md).
- Retries, timeouts and circuit breakers: [`@nestjs/resilience`](https://docs.nestjs.com/reliability/resilience.md).
- Idempotency keys: [`@nestjs/idempotency`](https://docs.nestjs.com/reliability/idempotency.md). Transactional outbox: [`@nestjs/outbox`](https://docs.nestjs.com/reliability/outbox.md). Sending and receiving webhooks: [`@nestjs/webhooks`](https://docs.nestjs.com/http/webhooks.md).
- Queues: [`@nestjs/bullmq`](https://docs.nestjs.com/application/queues.md). Scheduled jobs: [`@nestjs/schedule`](https://docs.nestjs.com/application/task-scheduling.md).
- Running a scheduled job on one instance, and locks: [`@nestjs/locks`](https://docs.nestjs.com/reliability/locks.md). Processes that take days: [`@nestjs/workflows`](https://docs.nestjs.com/reliability/workflows.md).
- Language models, tools and agents: [`@nestjs/ai`](https://docs.nestjs.com/ai/overview.md). MCP servers: [`@nestjs/mcp`](https://docs.nestjs.com/mcp/overview.md).

**This project already made its choices — do not swap them out:** Prisma for data, `class-validator` for DTO validation, `passport-jwt` for auth, `@nestjs/platform-express` as the HTTP adapter. The list above is for *new* concerns only.

Validation works with Zod, Valibot, ArkType or any other Standard Schema library, with no classes or decorator metadata: `StandardSchemaValidationPipe` with `@Body({ schema })` or `@Param('id', { schema })` (https://docs.nestjs.com/application/validation.md). `class-validator` still works, through `ValidationPipe`.

A route handler can return a web `Response`, a `ReadableStream` or an async generator, and Nest streams it as it's produced (https://docs.nestjs.com/http/streaming-responses.md).

Nest's packages are ESM only, and this project is ESM too: `package.json` has `"type": "module"`, `tsconfig.json` uses `nodenext` resolution, relative imports end in `.js`, `__dirname` doesn't exist (use `import.meta.dirname`), and tests run on Vitest, so mocks are `vi.fn()`, not `jest.fn()`.

## What this app actually is

A shipping / dropship order management system (出货管理系统): orders, products, customers, stalls (档口), shipments, after-sales, reports, dashboard, and stall pickup records.

### Entry points

- `src/main.ts` — bootstraps the app. Sets the global prefix `api`, enables CORS, creates `uploads/` at runtime, serves it at `/api/uploads/`, installs a global `ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true })`, then listens on `PORT` (3000 by default). Logs `API listening on http://localhost:<port>/api` once up.
- `src/app.module.ts` — the root module. Note there is **no** `AppController` or `AppService` in `src/` (the Nest starter ships both; this project does not). Every endpoint lives in a feature module, so add new routes to a module rather than inventing a root controller.

### Modules

| Module | Path | Responsibility |
| --- | --- | --- |
| `PrismaModule` | `src/prisma/` | `PrismaService` (extends `PrismaClient`, connects on init, disconnects on destroy) |
| `AuthModule` | `src/auth/` | JWT login (`POST /api/auth/login`), `GET /api/auth/me`, `POST /api/auth/change-password`; `jwt.strategy.ts` + `jwt-auth.guard.ts` |
| `OrdersModule` | `src/orders/` | Sales orders, items, payments, order logs |
| `ProductsModule` | `src/products/` | Product catalog, with `stall` relation and `stallId` filter |
| `CustomersModule` | `src/customers/` | Customers |
| `BaseModule` | `src/base/` | Generic CRUD for the six dictionary tables, one controller parameterized by `kind`: `categories`, `colors`, `sizes`, `express`, `sourceplaces`, `materials` |
| `StallsModule` | `src/stalls/` | Stalls (档口) |
| `ShipmentsModule` | `src/shipments/` | Logistics legs, receiving QC |
| `AftersalesModule` | `src/aftersales/` | After-sales tickets |
| `DashboardModule` | `src/dashboard/` | `GET /api/dashboard/summary` only |
| `ReportsModule` | `src/reports/` | `GET /api/reports/summary` only |
| `UploadsModule` | `src/uploads/` | Image upload to `uploads/`, served at `/api/uploads/`. 8 MB cap, jpg/png/webp/gif only |
| `SystemModule` | `src/system/` | `SystemController` lives **inside `system.module.ts`**, not a separate controller file. CSV import/export (`orders`/`products`/`customers`), DB backup/restore, global ⌘K search, settings, derived stock view. `csv.parser.ts` is the CSV parser |
| `PickupModule` | `src/pickup/` | Stall pickup records — deliberately decoupled from orders and the product catalog |

Shared helpers live in `src/shared/`, not as modules:

- `src/shared/numbering/numbering.service.ts` — `NumberingService.nextOrderNo()`. Generates `DD + yymmdd + 2-digit sequence`, prefix overridable via the `prefixOrder` setting. Accepts an optional transaction client so batch creation can take numbers inside one transaction.
- `src/shared/order-state/order-status.ts` — the `OrderStatus` const map, `ORDER_STATUS_LABEL`, `ORDER_TRANSITIONS`, `canTransition()`.
- `src/shared/order-state/order-flow.service.ts` — `OrderFlowService`, enforces the transition table.

### Data

Prisma + SQLite (`prisma/schema.prisma`, 20 models). **There are no migrations** — the project uses `npx prisma db push`. The Docker image runs `npx prisma db push --skip-generate` on every container start (see `Dockerfile`), so schema changes ship automatically; one-off data fixes are hand-written scripts in `scripts/*.mjs` and must be run manually.

Because SQLite drops a column by rebuilding the table, **back up `prisma/dev.db` before any `db push` that removes or retypes a field**.

### Environment variables read by code

| Variable | Used by | Default |
| --- | --- | --- |
| `PORT` | `src/main.ts` | `3000` |
| `DATABASE_URL` | Prisma | — |
| `JWT_SECRET` | `src/auth/auth.module.ts` | `change-me-in-production` |
| `JWT_EXPIRES_SECONDS` | `src/auth/auth.module.ts` | `604800` (7 days) |
| `SEED_USERNAME` / `SEED_PASSWORD` | `scripts/seed.mjs` | `admin` / `admin123` |

`ConfigModule.forRoot({ isGlobal: true })` is registered in `app.module.ts`, so inject `ConfigService` rather than reading `process.env` directly in new code.

## Commands

Package manager is **pnpm** (`pnpm-lock.yaml`, and `web/package.json` pins `packageManager: pnpm@12.23.0`). Do not introduce npm or yarn commands.

| Command | Does |
| --- | --- |
| `pnpm build` | `nest build` |
| `pnpm start:dev` | watch mode |
| `pnpm start:prod` | `node dist/main` (runs the built output) |
| `pnpm lint` | `oxlint --type-aware src/ test/` — **oxlint, not ESLint**; config in `.oxlintrc.json` |
| `pnpm format` | Prettier |
| `pnpm test` | `vitest run` |
| `pnpm test:e2e` | `vitest run --config ./vitest.config.e2e.ts` |

Production deployment is **Docker Compose**, documented in `../docs/DEPLOY.md`. Ignore the `deploy` / `@nestjs/mau` entries in `package.json` — they are starter leftovers and unused here.

## Tests

Unit tests sit beside the code as `*.spec.ts` (`vitest.config.ts` globs `**/*.spec.ts`, `globals: true`). The e2e test is `test/app.e2e-spec.ts`, run through `vitest.config.e2e.ts`. Coverage today is thin — `src/products/products.service.spec.ts` is the only unit test — so a change to business logic is usually the first test for that module.

When a task says how to test, follow it. When it says nothing, cover the behaviour you change with focused tests rather than adding broad e2e suites.

## Production data: NestJS Observe is NOT wired up

The `@nestjs/observe` package is listed in `dependencies` (^0.3.0) but **is not imported anywhere in `src/`** — there is no `ObserveModule` in `app.module.ts`, and the app sends no telemetry. Do not claim otherwise, and do not describe production behaviour from Observe data.

If someone wants it enabled, it is a deliberate setup step, not something already in place:

- The key pair comes from `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in `.env`, which `npx @nestjs/observe link` writes. Until `OBSERVE_APP_KEY` is set, the app isn't linked and sends nothing.
- `link` opens a browser to approve a code (signing up for free if needed). If asked to run it, use `--no-browser` in the background and pass on the address and code it prints. Never write the keys yourself.
- Once linked, add `ObserveModule` to the `imports` in `src/app.module.ts` — check the installed package's own docs for the exact import and options before writing it, since nothing in this repo demonstrates it.

When a task depends on how the app behaves in production, work from real evidence rather than the code alone. Without Observe linked, ask the user to reproduce and share the failing request's status, response body, and `docker compose logs --tail=100 server` output.
