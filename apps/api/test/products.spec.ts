import { fixture } from './fixture';
import { randomUUID } from 'node:crypto';
import { Audit } from '../src/audit';
import { ProductService } from '../src/products';
const path = '/api/products';
const body = {
  sku: 'sku_' + randomUUID().slice(0, 12),
  name: 'Boot',
  price: '23.5',
  stock: 10,
  category: 'Shoes',
};
let f: Awaited<ReturnType<typeof fixture>>;
let headers: Record<string, string>;
beforeAll(async () => {
  f = await fixture();
  headers = (await f.account()).headers;
});
afterAll(() => f.app.close());
test('guards, service authorization and denial audit', async () => {
  const viewer = await f.account('VIEWER');
  await f.http.get(path).expect(401);
  await f.http.get(path).set(viewer.headers).expect(200);
  const denied = await f.http
    .post(path)
    .set({ ...viewer.headers, 'X-Role': 'ADMIN' })
    .send(body)
    .expect(403);
  expect(
    await f.db.auditLog.count({
      where: { correlationId: denied.body.correlationId, outcome: 'DENIED' },
    }),
  ).toBe(1);
  expect(() => f.app.get(ProductService).manual(viewer.actor, body)).toThrow(
    'FORBIDDEN',
  );
});
test.each([
  { price: '1.234' },
  { price: 2 },
  { stock: -1 },
  { stock: 1000001 },
  { status: 'DRAFT' },
  { id: 'x' },
  { sku: 'ß123' },
  { price: '-1' },
])('reject create %j', async (invalid) => {
  await f.http
    .post(path)
    .set(headers)
    .send({ ...body, ...invalid })
    .expect(400);
});
test('canonical create, audit, duplicate protection, OCC and lifecycle', async () => {
  const { http, db } = f;
  const created = await http
    .post(path)
    .set(headers)
    .send({ ...body, sku: ' ' + body.sku + ' ' })
    .expect(201);
  const { id, sku } = created.body;
  expect(created.body).toMatchObject({
    sku: body.sku.toUpperCase(),
    price: '23.50',
    version: 1,
    status: 'DRAFT',
  });
  await http
    .post(path)
    .set(headers)
    .send({ ...body, name: 'Other' })
    .expect(409);
  expect(
    await db.auditLog.findFirst({ where: { productId: id } }),
  ).toMatchObject({
    before: null,
    after: { price: '23.50' },
    source: 'MANUAL',
  });
  const patch = (expectedVersion: number, changes: unknown) =>
    http
      .patch(path + '/' + id)
      .set(headers)
      .send({ expectedVersion, changes });
  for (const bad of [
    {},
    { sku },
    { version: 1 },
    { price: '0.101' },
    { unknown: true },
  ])
    await patch(1, bad).expect(400);
  await patch(1, { status: 'DRAFT' }).expect(409);
  const race = await Promise.all([
    patch(1, { price: '4' }),
    patch(1, { price: '5' }),
  ]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await db.product.findUnique({ where: { id } })).toMatchObject({
    version: 2,
    name: body.name,
  });
  expect(
    await db.auditLog.findFirst({
      where: { productId: id, action: 'UPDATE_PRODUCT' },
    }),
  ).toMatchObject({
    before: { price: '23.50' },
    after: { price: expect.stringMatching(/^[45]\.00$/) },
  });
  const list = async (query: object) =>
    (
      await http
        .get(path)
        .set(headers)
        .query({ search: sku, ...query })
        .expect(200)
    ).body.items;
  expect(
    await list({ category: 'Shoes', maxStock: 10, minPrice: '4', limit: 1 }),
  ).toHaveLength(1);
  expect(await list({ offset: 1 })).toHaveLength(0);
  await patch(2, { status: 'ARCHIVED' }).expect(200);
  expect(await list({})).toHaveLength(0);
  expect(await list({ status: 'ARCHIVED' })).toHaveLength(1);
  await patch(3, { status: 'ACTIVE' }).expect(409);
  await patch(3, { status: 'DRAFT', name: 'bad' }).expect(409);
  await patch(3, { status: 'DRAFT' }).expect(200);
  await patch(3, { stock: 0 }).expect(409);
  expect(await db.product.findUnique({ where: { id } })).toMatchObject({
    version: 4,
    status: 'DRAFT',
    stock: 10,
  });
});
test('success audit failure rolls back create, independent failure survives', async () => {
  const sku = randomUUID().slice(0, 10).toUpperCase();
  jest
    .spyOn(f.app.get(Audit), 'record')
    .mockRejectedValueOnce(Error('internal'));
  const r = await f.http
    .post(path)
    .set(headers)
    .send({ ...body, sku })
    .expect(500);
  expect(await f.db.product.count({ where: { sku } })).toBe(0);
  expect(
    await f.db.auditLog.count({
      where: { correlationId: r.body.correlationId, outcome: 'FAILED' },
    }),
  ).toBe(1);
});
