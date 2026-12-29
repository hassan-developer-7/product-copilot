import { fixture, origin } from './fixture';
import { cookieConfig } from '../src/auth';
import { createHash, randomUUID } from 'node:crypto';
let f: Awaited<ReturnType<typeof fixture>>;
beforeAll(async () => {
  f = await fixture();
});
afterAll(() => f.app.close());
test('session hashing, absolute expiry, trusted role, CSRF and revocation', async () => {
  const { actor, response, headers, credentials } = await f.account();
  expect(Object.keys(response.body).sort()).toEqual(['email', 'id', 'role']);
  expect(response.body.role).toBe('ADMIN');
  const cookie = response.headers['set-cookie'][0];
  for (const attr of ['HttpOnly', 'Path=/', 'SameSite=Lax', 'Expires='])
    expect(cookie.includes(attr)).toBe(true);
  expect(cookie.includes('Secure')).toBe(false);
  const session = await f.db.session.findFirstOrThrow({
    where: { userId: actor.id },
  });
  expect(
    session.tokenHash ===
      createHash('sha256').update(headers.Cookie.split('=')[1]).digest('hex'),
  ).toBe(true);
  expect(
    Math.abs(session.expiresAt.getTime() - Date.now() - 28800000),
  ).toBeLessThan(5000);
  await f.http.get('/api/auth/me').expect(401);
  await f.http
    .get('/api/auth/me')
    .set('Cookie', 'copilot=' + 'a'.repeat(64))
    .expect(401);
  for (const forged of [{ role: 'ADMIN' }, { userId: actor.id }])
    await f.http
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ ...credentials, ...forged })
      .expect(400);
  await f.db.user.update({ where: { id: actor.id }, data: { role: 'VIEWER' } });
  const me = await f.http
    .get('/api/auth/me')
    .set(headers)
    .set('x-role', 'ADMIN')
    .expect(200);
  expect(me.body.role).toBe('VIEWER');
  await f.http
    .post('/api/auth/logout')
    .set('Cookie', headers.Cookie)
    .send({})
    .expect(403);
  await f.http
    .post('/api/auth/logout')
    .set({ ...headers, Origin: 'https://other.invalid' })
    .send({})
    .expect(403);
  await f.http.post('/api/auth/logout').set(headers).send({}).expect(201);
  await f.http.get('/api/auth/me').set(headers).expect(401);
  expect(await f.db.session.count({ where: { userId: actor.id } })).toBe(0);
});
test('viewer login and expiration', async () => {
  const { headers, actor, response } = await f.account('VIEWER');
  expect(response.body.role).toBe('VIEWER');
  await f.db.session.updateMany({
    where: { userId: actor.id },
    data: { expiresAt: new Date(0) },
  });
  await f.http.get('/api/auth/me').set(headers).expect(401);
});
test('cookie configuration fails closed', () => {
  const env = { APP_ORIGIN: 'https://shop.example', NODE_ENV: 'production' };
  expect(cookieConfig(env).options.secure).toBe(true);
  expect(
    cookieConfig({ ...env, APP_ORIGIN: origin, COOKIE_SECURE: 'false' }).options
      .secure,
  ).toBe(false);
  for (const v of ['false', '0', ''])
    expect(() => cookieConfig({ ...env, COOKIE_SECURE: v })).toThrow();
  expect(() =>
    cookieConfig({ ...env, APP_ORIGIN: 'http://shop.example' }),
  ).toThrow();
});
test('generic failures and five failures per IP despite spoofed headers', async () => {
  const { credentials } = await f.account();
  for (let i = 0; i < 6; i++) {
    const password = randomUUID();
    const r = await f.http
      .post('/api/auth/login')
      .set('Origin', origin)
      .set('X-Forwarded-For', '10.0.0.' + i)
      .set('X-Real-IP', '192.0.2.' + i)
      .set('Forwarded', 'for=192.0.2.' + i)
      .send({
        email: i % 2 ? credentials.email : 'unknown@test.example',
        password,
      })
      .expect(i === 5 ? 429 : 401);
    if (i < 5) expect(r.body.code).toBe('UNAUTHORIZED');
    const logs = await f.db.auditLog.findMany({
      where: { correlationId: r.body.correlationId },
    });
    expect(logs).toHaveLength(1);
    expect(JSON.stringify([r.body, logs]).includes(password)).toBe(false);
  }
});
