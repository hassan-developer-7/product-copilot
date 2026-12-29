# Product Copilot

Sign in with a seeded account to manage the catalog and review assistant proposals.
The browser uses the Next.js same-origin proxy on port 3000. NestJS listens on 3001.
Expand a product name to inspect its description. Use the archived filter to restore it.

## Local setup

Use Node 24, pnpm 10.34.10 and Docker with Compose v2. From the repository
root in Bash, create the ignored local configuration once. Keep the same
passwords when reusing the database volumes.

```bash
corepack enable pnpm
pnpm install --frozen-lockfile
test ! -e .env && (umask 077; sed -e "s/^DEV_DB_PASSWORD=$/DEV_DB_PASSWORD=$(openssl rand -hex 24)/" -e "s/^TEST_DB_PASSWORD=$/TEST_DB_PASSWORD=$(openssl rand -hex 24)/" .env.example > .env)
```

If port 5432 is occupied, set `DEV_DB_PORT=5434` in your local `.env` before
starting Compose. For an existing `.env`, add or update the two lines below
after the password definitions. Keep both passwords and `TEST_DATABASE_URL`
unchanged. Do not regenerate the file.

```dotenv
DEV_DB_PORT=5434
DATABASE_URL=postgresql://copilot_dev:${DEV_DB_PASSWORD}@127.0.0.1:${DEV_DB_PORT}/copilot
```

`DATABASE_URL` must reference `${DEV_DB_PORT}` so it uses the same host port
as Compose. The default is 5432. Both containers listen on port 5432 internally.

```bash
docker compose up -d --wait
pnpm db:generate
pnpm db:migrate
pnpm db:test
# Set the four seed fields in .env as described below before seeding.
pnpm db:seed
pnpm dev
```

Open http://localhost:3000 and sign in after migration and seeding. No live AI credentials
are needed. Prisma generation needs access to binaries.prisma.sh on a cold
install. Generate the client before starting the API.

Compose reads the root .env. To validate the schema run
`pnpm --filter api exec prisma validate`.
Development uses copilot on `DEV_DB_PORT`. Tests must use the separate copilot_test
database on 5433 via TEST_DATABASE_URL.

## Checks

```bash
curl -fsS http://localhost:3001/api/health
curl -fsS http://localhost:3000/api/health
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Both requests should return `{"status":"ok"}`. Stop development with Ctrl+C.
Use `docker compose down` to stop the databases while keeping their volumes.

## Database
From the root run `pnpm db:generate`, then `pnpm db:migrate` for development
and `pnpm db:test` before testing. Both apply committed migrations only.
API commands load the root .env automatically. Supply two distinct emails and
random passwords (12–256 characters) in the ignored seed fields and run
`pnpm db:seed`. Reruns preserve passwords and reject role conflicts. Tests
use generated fixtures and retain rows in the isolated local copilot_test database.

## Authentication
Set APP_ORIGIN to the exact browser origin. Only loopback HTTP accepts
COOKIE_SECURE=false. Production HTTPS requires secure cookies. The API counts
five failed logins per minute by socket IP and ignores forwarded IPs.
Local Next.js proxy clients share that IP and limit. Counters reset on restart.
Public deployment is blocked pending a trusted proxy boundary (ADR-002).

## Assistant
Explicitly set AI_PROVIDER=fake for local development. Use `list`, `lookup SKU`,
`describe`, `create SKU` or `update SKU` (replace SKU with a catalog code).
The last two only propose changes. For Gemini set AI_PROVIDER=gemini, AI_MODEL,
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
