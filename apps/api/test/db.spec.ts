import { randomUUID } from 'node:crypto';
import { verify } from 'argon2';
import { Db } from '../src/db';
import { databaseUrl } from '../src/environment';
import { seed } from '../src/seed';
const db = new Db();
afterAll(() => db.$disconnect());
const env = {
  SEED_ADMIN_EMAIL: randomUUID() + '@test.example',
  SEED_VIEWER_EMAIL: randomUUID() + '@test.example',
  SEED_ADMIN_PASSWORD: randomUUID(),
  SEED_VIEWER_PASSWORD: randomUUID(),
};
const product = {
  sku: randomUUID().replaceAll('-', '').toUpperCase(),
  name: 'Fixture',
  category: 'Tests',
  price: '12.30',
  stock: 1,
};
test('isolated database and exact decimal, unique SKU', async () => {
  expect(await db.$queryRaw`SELECT current_database() as name`).toEqual([
    { name: 'copilot_test' },
  ]);
  const row = await db.product.create({ data: product });
  expect(row.price.toFixed(2)).toBe('12.30');
  await expect(db.product.create({ data: product })).rejects.toMatchObject({
    code: 'P2002',
  });
});
test.each([
  { price: '-0.01' },
  { price: '100000000.00' },
  { stock: -1 },
  { stock: 1000001 },
  { version: 0 },
])('product constraint %j', async (invalid) => {
  await expect(
    db.product.create({
      data: {
        ...product,
        ...invalid,
        sku: randomUUID().replaceAll('-', '').toUpperCase(),
      },
    }),
  ).rejects.toThrow();
});
test('seed normalizes, preserves Argon2id hashes and roles, enforces uniqueness and FK', async () => {
  await seed(db, {
    ...env,
    SEED_ADMIN_EMAIL: ' ' + env.SEED_ADMIN_EMAIL.toUpperCase() + ' ',
  });
  const where = { email: env.SEED_ADMIN_EMAIL };
  const user = await db.user.findUniqueOrThrow({ where });
  expect(user.passwordHash.startsWith('$argon2id$')).toBe(true);
  expect(await verify(user.passwordHash, env.SEED_ADMIN_PASSWORD)).toBe(true);
  await seed(db, { ...env, SEED_ADMIN_PASSWORD: randomUUID() });
  expect(
    (await db.user.findUniqueOrThrow({ where })).passwordHash ===
      user.passwordHash,
  ).toBe(true);
  await expect(
    seed(db, {
      ...env,
      SEED_ADMIN_EMAIL: env.SEED_VIEWER_EMAIL,
      SEED_VIEWER_EMAIL: env.SEED_ADMIN_EMAIL,
    }),
  ).rejects.toThrow('role conflict');
  await expect(seed(db, {})).rejects.toThrow('Invalid seed');
  await expect(
    db.user.create({
      data: { ...where, passwordHash: 'invalid', role: 'VIEWER' },
    }),
  ).rejects.toMatchObject({ code: 'P2002' });
  const data = {
    userId: user.id,
    tokenHash: randomUUID(),
    expiresAt: new Date(),
  };
  await db.session.create({ data });
  await expect(db.session.create({ data })).rejects.toMatchObject({
    code: 'P2002',
  });
  await expect(
    db.session.create({
      data: { ...data, tokenHash: randomUUID(), userId: randomUUID() },
    }),
  ).rejects.toMatchObject({ code: 'P2003' });
  const proposal = {
    requestedById: user.id,
    operation: 'CREATE_PRODUCT' as const,
    payload: {},
    expiresAt: new Date(),
    correlationId: randomUUID(),
  };
  const row = await db.approval.create({ data: proposal });
  for (const change of [
    { status: 'APPROVED' as const },
    { status: 'EXPIRED' as const, resolvedAt: new Date() },
    { status: 'REJECTED' as const },
    { baseVersion: 1 },
  ]) {
    await expect(
      db.approval.update({ where: { id: row.id }, data: change }),
    ).rejects.toThrow();
  }
});
test('refuses missing, ambiguous or development targets', () => {
  const url = databaseUrl(true);
  for (const target of [
    undefined,
    url.replace('5433', '5432'),
    url + '?host=localhost',
    url.replace('/copilot_test', '/copilot'),
  ])
    expect(() => databaseUrl(true, { TEST_DATABASE_URL: target })).toThrow();
  expect(() =>
    databaseUrl(true, { TEST_DATABASE_URL: url, DATABASE_URL: url }),
  ).toThrow();
});
