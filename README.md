# Product Copilot

A full-stack AI-assisted product catalog management platform built with **Next.js**, **NestJS**, **PostgreSQL**, and **Prisma**. Teams can manage products, restore archived items, and interact with a guarded AI assistant that proposes catalog changes for human review before anything is saved.

## Key Features

- **Product Catalog Management:** Create, inspect, update, archive, and restore catalog items via a Next.js web interface backed by a NestJS API through a same-origin proxy.
- **Human-in-the-Loop AI Assistant:** Supports catalog lookups, descriptions, and write proposals (`create SKU`, `update SKU`) requiring explicit human review before saving. Runs locally with a deterministic `fake` provider (no API key needed) or **Google Gemini** in live mode.
- **Defense-in-Depth Security & Quotas:** Strict `APP_ORIGIN` checks, cookie security, socket-IP login rate limiting, sliding-window global/per-actor RPM and daily AI quotas, and UTF-8 input byte budgets. See [`docs/AI_SECURITY.md`](docs/AI_SECURITY.md).
- **Reproducible Local & Test Environments:** Docker Compose setup with isolated dev and test PostgreSQL databases, migration-only workflows, automated checks (`lint`, `typecheck`, `test`, `build`), and Playwright browser regression tests.

## Tech Stack

- **Frontend:** Next.js (Same-Origin Proxy, Port `3000`), TypeScript
- **Backend:** NestJS (Port `3001`), TypeScript, Prisma ORM
- **Database:** PostgreSQL (Docker Compose v2)
- **AI Integration:** Pluggable provider (`fake` for local dev / `gemini` for live mode)
- **Tooling & QA:** Node 24, pnpm `10.34.10`, Docker Compose, Automated Test Suite, Python Playwright

> **Note on Live Deployment:** Public deployment is intentionally blocked pending a trusted proxy boundary (`ADR-002`). The full stack runs locally in minutes with zero external AI credentials using the steps below.

## Quick Usage

Sign in with a seeded account to manage the catalog and review assistant proposals.
The browser uses the Next.js same-origin proxy on port 3000. NestJS listens on 3001.
Expand a product name to inspect its description. Use the archived filter to restore it.

## Quick start with Docker Compose

Use Docker with Compose v2, Bash and OpenSSL. Run commands from the repository
root. For a fresh checkout, create a private configuration once. If you have
an existing configuration or database volumes, keep the original passwords.

```bash
(umask 077; set -C
 while IFS= read -r line; do
   case "$line" in
     DEV_DB_PASSWORD=|TEST_DB_PASSWORD=|SEED_ADMIN_PASSWORD=|SEED_VIEWER_PASSWORD=)
       line="$line$(openssl rand -hex 24)" ;;
   esac
   printf '%s\n' "$line"
 done < .env.example > .env)
```

Set distinct valid emails in `SEED_ADMIN_EMAIL` and `SEED_VIEWER_EMAIL`.
Keep the generated passwords private. Leave `AI_PROVIDER` empty for a
keyless catalog demo. Chat requires Gemini in the production containers.
Use the local development instructions for deterministic chat without a key.

```bash
docker compose config --quiet
docker compose up -d --build --wait web
docker compose run --rm --build seed
curl -fsS http://localhost:3000/api/health
```

Open http://localhost:3000 and sign in with a seeded account. The health
request should return `{"status":"ok"}`. Starting web brings up PostgreSQL 17
and the internal API. The API applies committed migrations before listening.
The optional seed container creates missing users, preserves existing
passwords and rejects role conflicts. Run it on first setup.

The browser sends `/api/*` to Next.js. The web image builds its rewrite with
`API_INTERNAL_URL=http://api:3001`. Rebuild if the destination changes.
Only web and PostgreSQL publish host ports, both on loopback. The API
uses `API_HOST=0.0.0.0` inside Docker and defaults to loopback on the host.

Use `docker compose ps` to check health. Run `docker compose down` to stop
the stack and retain data. Avoid `down -v` because it removes database volumes.

## Local development and testing

Use Node 24, pnpm 10.34.10 and the same private configuration. Stop the
containerized apps first to free port 3000. Set `AI_PROVIDER=fake` and
keep `NODE_ENV=development` for local chat. Leave `API_INTERNAL_URL` at
the loopback value in [.env.example](.env.example).

```bash
corepack enable pnpm
pnpm install --frozen-lockfile
docker compose up -d --wait db db-test
pnpm db:generate
pnpm db:migrate
pnpm db:test
pnpm db:seed
pnpm dev
```

Prisma may need access to binaries.prisma.sh on first setup. API commands
load the root configuration. If 5432 is busy, set `DEV_DB_PORT=5434` before
starting Compose. Keep the port variable in `DATABASE_URL` so it follows the
host mapping. The application uses `copilot`. Tests require the separate
`TEST_DATABASE_URL` for `copilot_test` on loopback port 5433. They use a
fake provider and retain fixture rows. Run `pnpm db:test` after migration changes.

Check both endpoints while development is running, then stop it with Ctrl+C
before building.

```bash
curl -fsS http://localhost:3001/api/health
curl -fsS http://localhost:3000/api/health
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Environment and security

Keep real values in the ignored root `.env`. Use independent hex database
passwords and unique seed passwords (12–256 characters). Keep credentials
out of browser code, build arguments and logs. Use `docker compose config
--quiet` because rendered configuration can expose secrets.

Set APP_ORIGIN to the exact browser origin. Only loopback HTTP accepts
COOKIE_SECURE=false. Production HTTPS requires secure cookies. The API counts
five failed logins per minute by socket IP and ignores forwarded IPs.
Local Next.js proxy clients share that IP and limit. Counters reset on restart.
Public deployment is blocked pending a trusted proxy boundary (ADR-002).

## Assistant
Explicitly set AI_PROVIDER=fake for local development. Use `list`, `lookup SKU`,
`describe`, `create SKU` or `update SKU` (replace SKU with a catalog code).
As ADMIN, try `create DEMO-001`. Check that the product is absent before
approval, approve the card, then look up the draft. Only the requesting
ADMIN can approve within 15 minutes. VIEWER can read and request descriptions.
Use synthetic catalog data for live provider checks.

For Gemini set AI_PROVIDER=gemini, AI_MODEL,
GEMINI_API_KEY, AI_PROVIDER_RPM_LIMIT (1–100000) and AI_PROVIDER_DAILY_LIMIT
(minimum 2) within your verified account quotas. Optional AI_ACTOR_PROVIDER_RPM_LIMIT
defaults to half the global RPM rounded up, capped at 10. Set it no higher than
global RPM. AI_ACTOR_PROVIDER_DAILY_LIMIT defaults to half the daily quota
rounded down and may only be lowered. See docs/AI_SECURITY.md for details.
Live availability and quota require separate verification.
Limits are per process, reset on restart, and count calls per sliding minute and
UTC day. Each request counts serialized UTF-8 bytes plus 256 per call against
the cumulative input budget. This conservative estimate can end a turn early.


For the optional browser regression, start the web build on 127.0.0.1:3000
and run `python3 apps/web/test/dashboard.py` with Python Playwright and
Chromium installed. The script intercepts API calls and needs no credentials.
