# AGENTS.md — Product Copilot

## Read first
Read docs/SPEC.md, docs/ARCHITECTURE.md, docs/AI_SECURITY.md and docs/DEVELOPMENT_PLAN.md before changing code. All six ADRs frozen. Work only on assigned task; stop and report contradictions or critical blockers. Do not invent requirements. English code, docs and commit messages.

## Architecture
pnpm/Turborepo, apps/web Next.js, apps/api NestJS modular monolith, packages/shared public Zod contracts and inferred types only. One PostgreSQL application database; isolated real test database. No Redis, queues, microservices, agent frameworks, CQRS or generic repository abstractions. Use explicit module boundaries; AI may inject read and proposal capabilities only, never Prisma, ProductService or ApprovalExecutionService. No circular dependencies. Backend owns security. Keep implementation small and explainable.

## Non-negotiable security
- Never expose credentials in frontend, Git, logs, prompts or cache. Use env placeholders and ignore actual env files. No public known seed passwords.
- Authenticate session and derive actor server-side. Enforce authorization in guards and domain services. Strict Zod at HTTP, tool and service boundaries; reject unknown fields and empty PATCH. No client status on create; server DRAFT. SKU immutable. Decimal strings across serialization; no floating-point money.
- AI has exactly four allowlisted tools, no SQL/shell/database/external requests or admin access. Validate and authorize each invocation even if model ignores prompt. Apply all AI_SECURITY budgets; one proposal per request, stop after proposal, stateless chat.
- All AI writes require explicit human ADMIN owner approval. Immutable stored payload, 15-minute TTL, atomic conditional claim and product OCC, transaction includes success audit/result. No direct mutation from AI. Duplicate SKU first committed write wins; no upsert; stale/duplicate reject with reason and 409. Replay returns stored result. Denied/failed audit outside rollback. CREATE before null. Never delete products or audit logs.
- Same-origin proxy, exact Origin checks, HttpOnly cookie, Secure production HTTPS; COOKIE_SECURE=false only local loopback HTTP per ADR-002. Never weaken security to make tests pass.

## Implementation and verification
Use approved baseline; if major version compatibility friction exceeds 15 minutes during bootstrap, choose latest compatible stable version and document reason, actual version and evidence in ADR-006. Pin lockfile. No other architecture changes without approval. Use real PostgreSQL for transaction/race tests; never reset or migrate a non-test DB destructively. Fake provider for CI; real smoke separately. Do not skip tests, suppress errors, use fake passing scripts or claim unrun checks passed. Do not commit/push unless explicitly authorized. Preserve unrelated changes.

For each task: state plan and files, implement focused diff, run actual checks, report commands and exit/results, summarize changed files, limitations and remaining risks, suggest one independent developer verification. Keep secrets redacted. Do not perform next task automatically. Final README is required; no additional planning documents beyond the five approved files.
