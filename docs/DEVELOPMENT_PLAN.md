# Product Copilot — Development Plan

Status: Frozen scope; five relative project days, not calendar dates. Planning complete. Protect P0; defer P1/P2 if deadline tight. No public deployment requirement.

| Day | Tasks | Exit gate |
|---|---|---|
| 1 | TASK-001 monorepo bootstrap; TASK-002 provider feasibility spike and DB schema/migrations | install/build/lint/typecheck/test; isolated DB reachable; real free-tier function call verified |
| 2 | TASK-003 auth/session/CSRF; TASK-004 product query and manual writes + audit | ADMIN CRUD excluding delete; VIEWER denied; OCC and validation tests pass |
| 3 | TASK-005 approval proposal/execution and audit | exact stored payload, expiry, ownership, duplicate/stale conflicts, replay/race/rollback tests pass |
| 4 | TASK-006 bounded AI integration; TASK-007 dashboard/chat/approval UI | real read, description and proposal flow; manual browser proxy/cookie verification |
| 5 | TASK-008 security regression, CI, full-stack Docker, English README and demo | all AC-01–08 evidenced; fresh setup and CI pass; developer explains and modifies code |

## TASK-001 — Bootstrap
Create pnpm/Turbo workspace apps/web, apps/api, packages/shared; minimal Next page, Nest health route and same-origin proxy, shared Zod contract import from both. Root scripts dev/build/lint/typecheck/test. PostgreSQL 17 dev/test Compose services on loopback 5432/5433, distinct credentials/databases/volumes. .env.example and gitignore; COOKIE_SECURE local/production rules per ADR-002. Verify Prisma generation/connectivity if feasible without domain schema; no domain implementation. Basic CI skeleton with real checks, no fake passing scripts. 15-minute compatibility fallback per ADR-006. Report exact commands/results and versions. Developer independently checks proxy health and shared contract import. No real AI keys needed. Provider spike follows separately (15–30 minutes, one real model, actual quota and latency; fallback OpenRouter if needed).

## Verification matrix
- Auth: valid/invalid credentials, 401 missing/expired session, logout revocation, VIEWER 403, forged identity, Origin/CSRF, login limiter, no secrets in logs.
- Product: duplicate SKU, immutable SKU, invalid money/stock, empty PATCH, create status rejection, lifecycle/archived visibility, stable pagination, manual OCC, CREATE before null.
- Approval: no mutation before approval, owner/role denial, tampered body, expiry, stale version, duplicate SKU at approval, concurrent create/approve, replay, terminal reason/result invariants, rollback on audit failure, denied audit survives rollback, decimal JSONB roundtrip.
- AI: real read and description assistance; fake provider attempts unknown/forbidden tools, injection via stored data, invalid args, multiple proposals, call/token/size/rate/concurrency/deadline limits, provider failure; no unauthorized product changes. Stop after proposal; no extra provider call.
- Infrastructure: isolated real PostgreSQL integration via Jest/Supertest; fake provider in CI; frozen lockfile, lint/typecheck/build, dependency audit and secret scan. Manual real AI smoke tests and browser login/logout/approval via proxy. Never mark unrun tests passed.

## Acceptance traceability
| SPEC | Evidence |
|---|---|
| AC-01 | ADMIN browser/manual API flow and product tests |
| AC-02 | Real provider read tool trace and grounded response |
| AC-03 | Real description assistance, unchanged product DB |
| AC-04 | Proposal/approval exact payload integration and browser demo |
| AC-05 | VIEWER direct and forged tool denial, unchanged DB |
| AC-06 | Real PostgreSQL concurrency/replay/expiry/tamper tests |
| AC-07 | Failure mapping, correlation and audit tests |
| AC-08 | Fresh setup, green CI, English README, developer independent verification |

## Working method
One focused task/branch at a time; agree goal and plan, English Codex prompt, inspect actual diff, run relevant tests/lint/typecheck, developer independently verifies one small change, commit verified work. Never accept agent claims as evidence. Record failures and blockers. Do not change frozen scope silently. README at completion documents setup, env, migrations/seed, tests, demo and limitations. P1 responsive polish/audit viewer/approval history/stats/recorded demo only after P0; P2 deployment/streaming/dark mode/history/advanced charts optional.
