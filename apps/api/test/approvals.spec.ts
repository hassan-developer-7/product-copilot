import { ApprovalExecutionService } from '../src/approvals';
import { fixture } from './fixture';
import { randomUUID } from 'node:crypto';
import { ApprovalProposalService } from '../src/proposals';
import { Audit } from '../src/audit';
import { ProductService } from '../src/products';
let f: Awaited<ReturnType<typeof fixture>>;
type Account = Awaited<ReturnType<typeof f.account>>;
let owner: Account,
  other: Account,
  viewer: Account,
  service: ApprovalProposalService;
beforeAll(async () => {
  f = await fixture();
  owner = await f.account();
  other = await f.account();
  viewer = await f.account('VIEWER');
  service = f.app.get(ApprovalProposalService);
});
afterAll(() => f.app.close());
const data = () => ({
  sku: randomUUID().slice(0, 12).toUpperCase(),
  name: 'New',
  price: '12.3',
  category: 'Demo',
  stock: 9,
});
const propose = (input = data(), user = owner) =>
  service.propose(user.actor, { operation: 'CREATE_PRODUCT', data: input });
const update = (sku: string) =>
  service.propose(owner.actor, {
    operation: 'UPDATE_PRODUCT',
    data: { sku, changes: { price: '2' } },
  });
const path = (id: string) => '/api/approvals/' + id;
const act = (id: string, action = 'approve', user = owner, body = {}) =>
  f.http
    .post(path(id) + '/' + action)
    .set(user.headers)
    .send(body);
const state = (id: string) =>
  f.db.approval.findUniqueOrThrow({ where: { id } });
test('ownership, strict bodies, pending immutability and replay under contention', async () => {
  await expect(propose(data(), viewer)).rejects.toThrow('FORBIDDEN');
  const { id, sku } = await propose();
  const initial = await state(id);
  expect(initial.expiresAt.getTime() - initial.createdAt.getTime()).toBeCloseTo(
    900000,
    -3,
  );
  expect(initial.payload).toMatchObject({
    request: { data: { price: '12.30' } },
  });
  for (const user of [viewer, other]) {
    await f.http.get(path(id)).set(user.headers).expect(403);
    await act(id, 'approve', user).expect(403);
  }
  await act(id, 'approve', owner, { payload: { price: '1' } }).expect(400);
  expect(await state(id)).toEqual(initial);
  expect(await f.db.product.count({ where: { sku } })).toBe(0);
  const [a, b] = await Promise.all([act(id).expect(201), act(id).expect(201)]);
  expect(a.body).toEqual(b.body);
  expect(await state(id)).toMatchObject({
    status: 'APPROVED',
    result: { price: '12.30', version: 1 },
  });
  await act(id, 'approve', other).expect(403);
  await act(id, 'reject').expect(409);
  expect(await f.db.product.count({ where: { sku } })).toBe(1);
  expect(
    await f.db.auditLog.count({
      where: { approvalId: id, action: 'CREATE_PRODUCT' },
    }),
  ).toBe(1);
  const change = await update(sku);
  await act(change.id).expect(201);
  await act(change.id).expect(201);
  expect((await act(id)).body.result.version).toBe(1);
  expect(await f.db.product.findUnique({ where: { sku } })).toMatchObject({
    version: 2,
  });
  expect((await state(change.id)).result).toMatchObject({
    version: 2,
    price: '2.00',
  });
});
test('concurrent duplicate proposals preserve winner and audit rejection', async () => {
  const input = data();
  const cards = await Promise.all([
    propose(input),
    propose({ ...input, name: 'Other' }),
  ]);
  const replies = await Promise.all(cards.map((c) => act(c.id)));
  expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
  const id = cards[replies.findIndex((r) => r.status === 409)].id;
  expect(await state(id)).toMatchObject({
    status: 'REJECTED',
    reasonCode: 'DUPLICATE_SKU',
    result: null,
  });
  expect(
    await f.db.product.findMany({ where: { sku: input.sku } }),
  ).toMatchObject([
    {
      version: 1,
      name: replies.find((r) => r.status === 201)!.body.result.name,
    },
  ]);
  expect(
    await f.db.auditLog.count({
      where: { approvalId: id, reasonCode: 'DUPLICATE_SKU' },
    }),
  ).toBe(1);
});
test('stale version rejects without changing current values', async () => {
  const product = await f.app.get(ProductService).manual(owner.actor, data());
  const { id } = await update(product.sku);
  await f.app
    .get(ProductService)
    .manual(
      owner.actor,
      { changes: { stock: 5 }, expectedVersion: 1 },
      product.id,
    );
  await act(id).expect(409);
  expect(await state(id)).toMatchObject({
    status: 'REJECTED',
    reasonCode: 'STALE_PRODUCT_VERSION',
  });
  const row = await f.db.product.findUniqueOrThrow({
    where: { id: product.id },
  });
  expect([row.version, row.stock, row.price.toFixed(2)]).toEqual([
    2,
    5,
    '12.30',
  ]);
});
test('human rejection and expiry prevent execution', async () => {
  const a = await propose(),
    b = await propose();
  await act(a.id, 'reject').expect(201);
  await act(a.id, 'reject').expect(409);
  await act(a.id).expect(409);
  expect((await state(a.id)).reasonCode).toBe('USER_REJECTED');
  await f.db.approval.update({
    where: { id: b.id },
    data: { expiresAt: new Date(0) },
  });
  await act(b.id).expect(410);
  expect(await state(b.id)).toMatchObject({
    status: 'EXPIRED',
    reasonCode: 'APPROVAL_EXPIRED',
  });
  expect(
    await f.db.product.count({ where: { sku: { in: [a.sku, b.sku] } } }),
  ).toBe(0);
});
test.each(['audit', 'mutation'])(
  '%s failure rolls back claim and product',
  async (kind) => {
    const { id, sku } = await propose();
    const spy =
      kind === 'audit'
        ? jest.spyOn(f.app.get(Audit), 'record').mockRejectedValueOnce(Error())
        : jest
            .spyOn(f.app.get(ProductService), 'write')
            .mockRejectedValueOnce(Error());
    const r = await act(id).expect(500);
    spy.mockRestore();
    expect(await state(id)).toMatchObject({ status: 'PENDING', result: null });
    expect(await f.db.product.count({ where: { sku } })).toBe(0);
    expect(
      await f.db.auditLog.count({
        where: { correlationId: r.body.correlationId, outcome: 'FAILED' },
      }),
    ).toBe(1);
  },
);
test('approval rechecks current role even with a formerly trusted actor', async () => {
  const former = await f.account();
  const { id } = await propose(data(), former);
  await f.db.user.update({
    where: { id: former.actor.id },
    data: { role: 'VIEWER' },
  });
  await expect(
    f.app
      .get(ApprovalExecutionService)
      .resolve(former.actor, id, 'approve', {}),
  ).rejects.toThrow('FORBIDDEN');
  expect((await state(id)).status).toBe('PENDING');
});
test('a queued approval cannot execute after expiring behind a row lock', async () => {
  const { id, sku } = await propose();
  let pending!: Promise<number>;
  await f.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Approval" WHERE id=${id}::uuid FOR UPDATE`;
    pending = act(id).then((r) => r.status);
    // Wait for this transaction to actually block a second database connection.
    for (let i = 0; i < 100; i++) {
      const [row] = await tx.$queryRaw<
        { waiting: boolean }[]
      >`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS waiting`;
      if (row.waiting) {
        await tx.approval.update({
          where: { id },
          data: { expiresAt: new Date(0) },
        });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw Error('Expected approval contention');
  });
  expect(await pending).toBe(410);
  expect((await state(id)).status).toBe('EXPIRED');
  expect(await f.db.product.count({ where: { sku } })).toBe(0);
});
