# Product Copilot — Architecture

Status: Frozen, v1.0. ADR-001–006 accepted. SPEC.md defines scope; AI_SECURITY.md defines mandatory security controls. No implementation evidence is implied by approval.

## ADR-001 — Application structure
One GitHub repository, pnpm workspaces and Turborepo 2. Next.js web and NestJS modular monolith API, one PostgreSQL application database. No microservices, Redis, queues, Nx, remote caching or generic repository/CQRS/event bus layers.

```text
apps/web/                 Next.js UI and same-origin proxy
apps/api/                 NestJS API, prisma schema/migrations/seed, tests
packages/shared/          Public Zod contracts, inferred types, enums
 docs/                    SPEC, ARCHITECTURE, AI_SECURITY, DEVELOPMENT_PLAN
AGENTS.md                 Agent rules
compose.yaml              Local infrastructure
.github/workflows/        CI
```

Both apps depend on shared; shared depends on neither app. No Prisma models, credentials, authorization or provider implementation in shared. Browser calls /api/* on web; Next.js proxies to NestJS with the same /api prefix (no duplicate prefix). Preserve cookies, Set-Cookie, Origin and status codes. API is the security authority; do not expose it publicly in full-stack deployment. Local direct API access is for development/testing only.

## ADR-002 — Authentication
Two seeded accounts ADMIN and VIEWER; normalize email, hash passwords with Argon2id, credentials from environment, no known public defaults. Seed is idempotent and does not reset existing passwords. No registration/reset/role management. Login errors generic; limit five failed attempts/minute/IP, using trusted proxy configuration (never trust arbitrary forwarded headers). Opaque 256-bit CSPRNG token, store only SHA-256 hash in Session. Absolute lifetime eight hours; look up session and current user role on every authenticated request. Logout deletes session and clears cookie. HttpOnly, SameSite=Lax, Path=/, host-only cookie. Never log tokens/passwords. Validate exact configured APP_ORIGIN on unsafe browser methods including login/logout; reject missing or mismatched Origin. No permissive CORS. Guards authenticate/authorize HTTP; domain services independently enforce authorization using trusted actor context.

COOKIE_SECURE is a strictly parsed optional boolean, default true for production HTTPS, false for local development HTTP. Local full-stack Compose may run production builds with COOKIE_SECURE=false ONLY when APP_ORIGIN is explicit loopback HTTP and ports are bound to loopback. Reject false for non-loopback production and require HTTPS in public production. .env.example must explain this and leave COOKIE_SECURE unset or explicitly document local false; production must use true. Never infer security from untrusted forwarded headers. Cookie clearing uses matching attributes. Test actual browser proxy login/logout and CSRF.

**Public deployment remains blocked (SEC-001).** Next.js rewrites preserve supplied X-Forwarded-For and X-Real-IP. Nest sees a loopback socket for proxied traffic. Direct local callers can also reach the API. Ignore forwarding headers and share the five-failure bucket behind the proxy. This allows one client to temporarily block other logins. Before public use, isolate the API from direct traffic, configure a trusted ingress to strip and replace client address headers, restrict trust to that ingress and verify independent client buckets and spoof resistance.

## ADR-003 — Data and integrity
PostgreSQL + Prisma; five models. UUID primary keys, UTC timestamps, foreign keys with restrictive deletion for durable records. No product deletion API.

| Model | Fields |
|---|---|
| User | id, unique normalized email, passwordHash, role ADMIN/VIEWER, createdAt, updatedAt |
| Session | id, userId FK, unique tokenHash, expiresAt, createdAt |
| Product | id, unique normalized immutable sku, name, optional description, Decimal(10,2) price, integer stock, category, status DRAFT/ACTIVE/ARCHIVED, version default 1, createdAt, updatedAt |
| Approval | id, requestedById FK, operation CREATE_PRODUCT/UPDATE_PRODUCT, nullable productId FK, immutable JSONB payload, nullable baseVersion, status, expiresAt, resolvedAt?, reasonCode?, JSONB result?, correlationId, createdAt |
| AuditLog | id, nullable actorId/productId/approvalId FKs, action enum, source MANUAL/AI_APPROVED/SYSTEM, outcome SUCCESS/DENIED/FAILED, JSONB before/after nullable, toolName?, reasonCode?, correlationId, createdAt |

Approval reasonCode is a nullable enum: USER_REJECTED, DUPLICATE_SKU, STALE_PRODUCT_VERSION, BUSINESS_RULE_VIOLATION, APPROVAL_EXPIRED. PENDING has null reason/result/resolvedAt; APPROVED has result and resolvedAt, null reason; REJECTED has reason and resolvedAt, null result; EXPIRED has APPROVAL_EXPIRED and resolvedAt, null result. CREATE proposal has no target/baseVersion; UPDATE has both. Result is a strict successful execution snapshot, not an error container. Audit actions include auth, tool attempts, proposal creation/resolution and product mutations. Audit is append-only at application level, not tamper-proof against DB administrators.

Money: validate decimal strings before persistence (0–99999999.99, at most two fractional digits); use Prisma.Decimal, never Number/parseFloat for money. Canonical two-decimal strings in REST responses and JSONB payload/before/after/result. CREATE_PRODUCT before is null. SKU trim/uppercase, 3–32 ASCII letters/digits/hyphen/underscore. Product validation and lifecycle per SPEC; archived restore to DRAFT only, no simultaneous field edits on restore. Default list excludes archived. Create rejects status and assigns DRAFT server-side.

Use DB UNIQUE, FK, NOT NULL, enums and CHECK constraints (price >=0, stock 0–1000000, version >0; add approval consistency checks where practical) in migrations. Indexes: unique email/tokenHash/sku; Session(userId); Product(status,createdAt,id); Approval(requestedById,status); AuditLog(correlationId), AuditLog(productId,createdAt). Stable newest-first ordering by createdAt then id.

Every successful update atomically matches expected version and increments it; manual PATCH supplies expectedVersion; proposal baseVersion is captured server-side. Never read-compare-write without conditional update. Manual mutation and success audit share a transaction. Approval execution: authenticate ADMIN owner, check terminal state, atomically claim PENDING with expiry predicate, revalidate stored payload and domain rules, execute ProductService with same transaction client, persist result and audit, commit APPROVED together. A provisional APPROVED claim is unobservable outside transaction and must roll back on failure. No provider calls inside transaction. Replay by authorized owner returns stored result, even if original TTL has passed; no new mutation. Reject/expire atomically; terminal states never reopen. Unauthorized attempts leave approval unchanged.

Duplicate SKU on CREATE: first committed write wins via UNIQUE constraint, never upsert. Roll back failed transaction; conditionally transition still-PENDING approval to REJECTED/DUPLICATE_SKU and persist denial audit in a new transaction; return 409 without modifying existing product. Stale version follows same pattern with STALE_PRODUCT_VERSION. Respect concurrent terminal states and expiry when resolving after rollback; re-read actual state before responding. Domain rule conflict -> REJECTED/BUSINESS_RULE_VIOLATION. Transient DB failure rolls back, remains PENDING if valid; log failure outside rollback, never report success. If DB unavailable, sanitized operational logging is fallback, not proof of durable audit. No background expiry worker; enforce at access/execution. Real PostgreSQL tests must prove race, rollback and replay behavior.

## ADR-004 — Modules and API
| Module | Dependencies / responsibilities |
|---|---|
| Auth | Prisma, Audit; sessions and trusted actor |
| Products | Prisma, Audit; ProductQueryService and ProductService |
| Approvals | Products, Prisma, Audit; ApprovalProposalService and ApprovalExecutionService |
| AI | read/proposal capabilities, Audit; provider and bounded executor |
| Audit | Prisma; structured append-only events |
| Prisma | database and transaction infrastructure |

AppModule composes modules; common contains guards, pipes, filters. No circular dependencies. AI receives only ProductQueryService and ApprovalProposalService (PENDING creation only). ApprovalExecutionService is private to ApprovalsController; ProductService is used by ProductController and ApprovalExecutionService. Nest exports are module-wide: use narrow capability modules/providers or explicit injection tokens and wiring so AI does not import mutation exports. Do not rely on TypeScript types as a sandbox. No Prisma injection into AI. Shared ProductService enforces actor authorization, strict runtime validation, explicit field mapping, lifecycle, OCC and audit for both write paths. Approval proposal validates without product mutation.

| Method | Path (prefix /api) | Access |
|---|---|---|
| POST | /auth/login | Public |
| POST | /auth/logout | Authenticated |
| GET | /auth/me | Authenticated |
| GET | /products | ADMIN/VIEWER |
| GET | /products/:id | ADMIN/VIEWER |
| POST | /products | ADMIN |
| PATCH | /products/:id | ADMIN |
| POST | /ai/chat | ADMIN/VIEWER |
| GET | /approvals/:id | ADMIN owner |
| POST | /approvals/:id/approve | ADMIN owner |
| POST | /approvals/:id/reject | ADMIN owner |
| GET | /health | Public, minimal status |

Strict Zod request/query schemas and response contracts in shared; backend validation pipe plus domain validation. Create accepts sku,name,description?,price,stock,category only. PATCH accepts {expectedVersion,changes} with nonempty changes of name,description,price,stock,category,status only. Reject unknown keys at every nesting level. Product response includes public fields and version, never internal credentials. Dashboard pagination default 20 max 50, filters search/price/stock/category/status. Chat accepts {message}; response {message,approvals,correlationId}, approvals array length 0 or 1, structured server-generated id, operation, status, sku, before, proposedChanges, expiresAt. Approval action body empty strict object; id in path, actor from session, payload from DB. GET approval exposes safe owner-only snapshot and resolution. No public proposal creation or tool endpoints. No DELETE.

Errors: {statusCode,code,message,correlationId}. 400 invalid input; 401 session; 403 authorization/CSRF; 404 missing resource; 409 duplicate/stale/invalid state; 410 expired; 429 rate/concurrency; 500 unexpected; 503 provider unavailable; 504 timeout. Global filter sanitizes errors. Server generates correlation ID per HTTP request; link proposal and execution via approvalId. No raw stack/DB/provider errors.

## ADR-005 — AI provider and execution
Native Gemini Developer API via @google/genai, Flash/Flash-Lite model configured by AI_MODEL; AiProvider interface, GeminiProvider adapter, FakeAiProvider deterministic tests. Validate actual free-tier quota, model and function calling in 15–30 minute spike; OpenRouter fallback only if necessary, one real adapter. No agent frameworks, streaming or persistent history. See AI_SECURITY.md for tool contracts and exact limits. Stop after first successful proposal, return fixed message and server-built card. No further provider call. Read-only calls may continue within budget. Disable SDK automatic continuation, tool execution and retries. Each actor and global reservation permits at most one generation POST. See AI_SECURITY.md for the two-account policy. Single API instance, in-memory sliding-window and concurrency limiter; global provider-call RPM/daily budget configured to actual quota, reset on restart. Deadline covers all work; propagate cancellation, no new tools after expiry, do not release concurrency slot while abandoned work can still run. A committed proposal may survive transport failure but never mutates a product without approval.

## ADR-006 — Infrastructure and testing
Baseline: Node 24 LTS, pnpm 10, Turbo 2, Next 16, React 19, Tailwind 4, Nest 11, TS 5.9, Zod 4, PostgreSQL 17, Prisma 7, Jest 30, Supertest 7, Compose v2, GitHub Actions. Pin compatible patches and lockfile. If any baseline major causes ESM/adapter/Nest integration friction for more than 15 minutes during bootstrap, use latest compatible stable version (e.g. Prisma 6), verify build/tests and document actual version, reason and evidence in ADR-006. No security downgrade or scope change. Compatibility not yet verified.

Hybrid local: web 3000, API 3001, development DB 5432, isolated test DB 5433 via Compose. Bind local ports to loopback. Final full-stack Dockerfiles/Compose with internal API and explicit local HTTP cookie configuration. One application DB; test DB separate. Never run destructive tests against development/production; require explicit TEST_DATABASE_URL and verify isolation. Migrations reproducible; seed credentials environment-only.

.env.example contract: DATABASE_URL, TEST_DATABASE_URL, GEMINI_API_KEY, AI_MODEL, AI_PROVIDER, AI_PROVIDER_RPM_LIMIT, AI_PROVIDER_DAILY_LIMIT, AI_ACTOR_PROVIDER_RPM_LIMIT, AI_ACTOR_PROVIDER_DAILY_LIMIT, SEED_ADMIN_EMAIL/PASSWORD, SEED_VIEWER_EMAIL/PASSWORD, APP_ORIGIN, API_INTERNAL_URL, NODE_ENV, COOKIE_SECURE. Use placeholders, ignore real env files, no secrets in NEXT_PUBLIC_* or build cache. Example local APP_ORIGIN=http://localhost:3000 and COOKIE_SECURE=false; production HTTPS true. Validate config at startup; never require real AI key for fake-provider CI.

CI on PR and main push: Ubuntu, pinned Node/pnpm, frozen install, Prisma generate before typecheck/tests, lint/typecheck, unit tests, isolated PostgreSQL service + migrations, Supertest integration with fake provider, production build. No real credentials, remote cache or auto-deploy. Dependency audit and secret scan. Manual browser and real AI smoke tests required separately. See DEVELOPMENT_PLAN.md for gates. No coverage percentage target; critical paths mandatory.
