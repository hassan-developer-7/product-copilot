import { parse } from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// CLI, Jest and the server run from the api package.
const file = resolve('../../.env');
if (existsSync(file)) {
  const local = parse(readFileSync(file));
  for (const [key, value] of Object.entries(local)) {
    if (process.env[key] !== undefined) continue;
    process.env[key] = ['DATABASE_URL', 'TEST_DATABASE_URL'].includes(key)
      ? value.replace(
          /\$\{(DEV_DB_PORT|DEV_DB_PASSWORD|TEST_DB_PASSWORD)\}/g,
          (_, name: string) => process.env[name] ?? local[name] ?? '',
        )
      : value;
  }
}

export function databaseUrl(
  test: boolean,
  env: NodeJS.ProcessEnv = process.env,
) {
  const url = test ? env.TEST_DATABASE_URL : env.DATABASE_URL;
  if (!url) throw Error('Missing database configuration');
  if (test) {
    const u = new URL(url);
    if (
      !['postgresql:', 'postgres:'].includes(u.protocol) ||
      !['127.0.0.1', 'localhost'].includes(u.hostname) ||
      u.port !== '5433' ||
      u.pathname !== '/copilot_test' ||
      u.username !== 'copilot_test' ||
      u.search ||
      u.hash ||
      (env.DATABASE_URL && new URL(env.DATABASE_URL).pathname === u.pathname)
    )
      throw Error('Unsafe test database');
  }
  return url;
}
