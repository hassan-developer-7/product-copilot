# Product Copilot

This bootstrap serves a Next.js landing page on port 3000. It requests
`/api/health` through a same-origin rewrite to NestJS on port 3001.
Both apps validate the response with the strict Zod contract in
`packages/shared`. Health reports API availability only.

## Local setup

Use Node 24, pnpm 10.34.10 and Docker with Compose v2. From the repository
root in Bash, create the ignored local configuration once. Keep the same
passwords when reusing the database volumes.

```bash
corepack enable pnpm
pnpm install --frozen-lockfile
test ! -e .env && (umask 077; sed -e "s/^DEV_DB_PASSWORD=$/DEV_DB_PASSWORD=$(openssl rand -hex 24)/" -e "s/^TEST_DB_PASSWORD=$/TEST_DB_PASSWORD=$(openssl rand -hex 24)/" .env.example > .env)
docker compose up -d --wait
pnpm db:generate
pnpm dev
```

Open http://localhost:3000 and look for **API ok**. No AI or seed credentials
are needed. Prisma generation needs access to binaries.prisma.sh on a cold
install. The health apps run independently of the generated client.

Compose reads the root .env. To expand the local URLs for a Prisma command,
use a subshell with the trusted, locally generated file, for example
`(set -a; source .env; pnpm --filter api exec prisma validate)`.
Development uses copilot on 5432. Tests must use the separate copilot_test
database on 5433 via TEST_DATABASE_URL. No migrations or seeds exist yet.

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
