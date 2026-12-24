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
pnpm dev
```

Open http://localhost:3000 and look for **API ok**. No AI or seed credentials
are needed. Prisma generation needs access to binaries.prisma.sh on a cold
install. The health apps run independently of the generated client.

Compose reads the root .env. To expand the local URLs for a Prisma command,
use a subshell with the trusted, locally generated file, for example
`(set -a; source .env; pnpm --filter api exec prisma validate)`.
Development uses copilot on `DEV_DB_PORT`. Tests must use the separate copilot_test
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
