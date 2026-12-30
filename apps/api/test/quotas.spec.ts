import { AiRequestLimiter } from '../src/limits';
import { AiProvider } from '../src/provider';
import { fixture } from './fixture';

let limiter: AiRequestLimiter;
let now: number;
function configure(
  rpm: number,
  daily: number,
  actorRpm: number,
  actorDaily: number,
) {
  Object.assign(process.env, {
    AI_PROVIDER_RPM_LIMIT: String(rpm),
    AI_PROVIDER_DAILY_LIMIT: String(daily),
    AI_ACTOR_PROVIDER_RPM_LIMIT: String(actorRpm),
    AI_ACTOR_PROVIDER_DAILY_LIMIT: String(actorDaily),
  });
}
beforeEach(() => {
  jest.replaceProperty(process, 'env', { ...process.env });
  configure(3, 6, 2, 3);
  limiter = new AiRequestLimiter();
  now = Date.UTC(2026, 1, 1);
});
afterEach(() => {
  jest.restoreAllMocks();
});
const reserve = (id: string) => limiter.provider(id);
const denied = (id: string) =>
  expect(() => reserve(id)).toThrow('PROVIDER_LIMIT');
test('actor and global rejection leave the other budget untouched', () => {
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  reserve('a');
  reserve('a');
  denied('a');
  reserve('b');
  denied('b');
  denied('c');
  now += 59999;
  denied('b');
  now++;
  reserve('a');
  denied('a');
  reserve('b');
  reserve('b');
  now += 60000;
  for (const id of ['a', 'b', 'c']) denied(id);
  now += 86400000;
  reserve('a');
  reserve('b');
});
test('odd daily budget leaves one unused, midnight preserves sliding minute', () => {
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  process.env.AI_PROVIDER_DAILY_LIMIT = '3';
  process.env.AI_ACTOR_PROVIDER_DAILY_LIMIT = '';
  process.env.AI_PROVIDER_RPM_LIMIT = '1';
  process.env.AI_ACTOR_PROVIDER_RPM_LIMIT = '';
  now -= 120000;
  reserve('a');
  now += 60000;
  denied('a');
  reserve('b');
  now += 59999;
  denied('b');
  now++;
  reserve('b');
});
test('concurrent attempts cannot oversubscribe either limit', async () => {
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  const attempts = await Promise.allSettled(
    Array.from({ length: 50 }, (_, i) =>
      Promise.resolve().then(() => reserve(i < 25 ? 'a' : 'b')),
    ),
  );
  expect(
    attempts.slice(0, 25).filter((x) => x.status === 'fulfilled'),
  ).toHaveLength(2);
  expect(attempts.filter((x) => x.status === 'fulfilled')).toHaveLength(3);
});
test.each([
  [1, 1, 1, 1],
  [2, 5, 1, 3],
  [2, 6, 3, 2],
  [0, 6, 1, 2],
  [2, 6, 1.5, 2],
  [2, 6, 1, 0],
  [100001, 6, 1, 2],
])('invalid quota settings fail closed %#', (...values) => {
  const [rpm, daily, actorRpm, actorDaily] = values;
  configure(rpm, daily, actorRpm, actorDaily);
  expect(() => limiter.onModuleInit()).toThrow('PROVIDER_UNAVAILABLE');
  expect(() => reserve('a')).toThrow('PROVIDER_UNAVAILABLE');
});
test('fake HTTP chat charges failed calls by session despite forged identity', async () => {
  configure(2, 4, 1, 2);
  const f = await fixture();
  try {
    const a = await f.account('VIEWER'),
      b = await f.account();
    const generate = jest
      .spyOn(f.app.get(AiProvider), 'generate')
      .mockRejectedValueOnce(Error());
    const chat = (user: typeof a, extra = {}) =>
      f.http
        .post('/api/ai/chat')
        .set(user.headers)
        .set('X-Forwarded-For', b.actor.id)
        .send({ message: 'describe', ...extra });
    await chat(a).expect(503);
    await chat(a, { actorId: b.actor.id }).expect(400);
    await chat(a, { role: 'ADMIN' }).expect(400);
    const rejected = await chat(a).expect(429);
    expect(rejected.body.code).toBe('PROVIDER_LIMIT');
    expect(generate).toHaveBeenCalledTimes(1);
    await chat(b).expect(201);
    expect(generate).toHaveBeenCalledTimes(2);
  } finally {
    await f.app.close();
  }
});
