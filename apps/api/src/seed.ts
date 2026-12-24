import { z } from 'zod';
import { hash, argon2id } from 'argon2';
import { Db } from './db';
const email = z.string().trim().toLowerCase().pipe(z.email());
const password = z
  .string()
  .min(12)
  .max(256)
  .refine((v) => !!v.trim());
const config = z.object({
  SEED_ADMIN_EMAIL: email,
  SEED_ADMIN_PASSWORD: password,
  SEED_VIEWER_EMAIL: email,
  SEED_VIEWER_PASSWORD: password,
});
export async function seed(db: Db, env: NodeJS.ProcessEnv) {
  const result = config.safeParse(env);
  if (
    !result.success ||
    result.data.SEED_ADMIN_EMAIL === result.data.SEED_VIEWER_EMAIL
  )
    throw Error('Invalid seed configuration');
  const data = result.data;
  await db.$transaction(async (tx) => {
    for (const role of ['ADMIN', 'VIEWER'] as const) {
      const email = data[`SEED_${role}_EMAIL`];
      const existing = await tx.user.findUnique({ where: { email } });
      if (existing && existing.role !== role) throw Error('Seed role conflict');
      if (!existing)
        await tx.user.create({
          data: {
            email,
            role,
            passwordHash: await hash(data[`SEED_${role}_PASSWORD`], {
              type: argon2id,
            }),
          },
        });
    }
  });
}
if (require.main === module) {
  const db = new Db();
  seed(db, process.env)
    .catch(() => {
      console.error('Seed failed. Check database and seed configuration.');
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
