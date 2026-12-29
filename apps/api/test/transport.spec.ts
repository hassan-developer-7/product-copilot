import { AiService } from '../src/ai';
import { GeminiProvider, definitions } from '../src/provider';
import { AiRequestLimiter } from '../src/limits';
import { AiToolExecutor } from '../src/tools';
import { fixture } from './fixture';

let f: Awaited<ReturnType<typeof fixture>>;
const provider = new GeminiProvider();
const generate = (signal = new AbortController().signal) =>
  provider.generate({
    contents: [{ role: 'user', parts: [{ text: 'demo' }] }],
    tools: definitions(true),
    signal,
  });
const response = (part = {}, finishReason = 'STOP') =>
  Response.json({
    candidates: [
      {
        content: { role: 'model', parts: [part] },
        finishReason,
        ...(finishReason === 'CONTINUATION' && {
          continuationToken: 'checkpoint',
        }),
      },
    ],
  });
const read = {
  functionCall: { name: 'listProducts', args: { search: 'unmatched-test' } },
};
const mockHttp = () =>
  jest.spyOn(global, 'fetch').mockRejectedValue(Error('offline'));
let http: ReturnType<typeof mockHttp>;
beforeAll(async () => {
  f = await fixture();
});
afterAll(() => f.app.close());
beforeEach(() => {
  jest.replaceProperty(process, 'env', {
    ...process.env,
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'synthetic',
    AI_MODEL: 'gemini-test',
    AI_PROVIDER_RPM_LIMIT: '10',
    AI_PROVIDER_DAILY_LIMIT: '20',
  });
  http = mockHttp();
});
afterEach(() => {
  const calls = http.mock.calls;
  jest.restoreAllMocks();
  for (const [, init] of calls)
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
});
test('one POST for text', async () => {
  http.mockResolvedValueOnce(response({ text: 'hello' }));
  await expect(generate()).resolves.toEqual({ text: 'hello' });
  expect(http).toHaveBeenCalledTimes(1);
});
test('one POST and no partial result for continuation', async () => {
  http.mockResolvedValueOnce(response(read, 'CONTINUATION'));
  await expect(generate()).rejects.toMatchObject({ status: 503 });
  expect(http).toHaveBeenCalledTimes(1);
});
test('one POST for a native call', async () => {
  http.mockResolvedValueOnce(response(read));
  await expect(generate()).resolves.toMatchObject({
    calls: [read.functionCall],
  });
  expect(http).toHaveBeenCalledTimes(1);
});
test.each([429, 500, 503, 0])('one POST on failure %i', async (status) => {
  if (status)
    http.mockResolvedValueOnce(
      Response.json({ error: { code: status } }, { status }),
    );
  await expect(generate()).rejects.toMatchObject({
    status: status === 429 ? 429 : 503,
  });
  expect(http).toHaveBeenCalledTimes(1);
});
test('pre-cancelled invocation sends nothing', async () => {
  await expect(generate(AbortSignal.abort())).rejects.toMatchObject({
    status: 503,
  });
  expect(http).not.toHaveBeenCalled();
});
test('timeout during POST prevents late proposal or continuation', async () => {
  const { actor } = await f.account();
  const controller = new AbortController();
  jest.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(controller.signal);
  const executor = f.app.get(AiToolExecutor);
  const execute = jest.spyOn(executor, 'execute');
  http.mockImplementationOnce(async () => {
    controller.abort();
    return response({
      functionCall: {
        name: 'proposeCreateProduct',
        args: {
          sku: 'DEMO',
          name: 'Demo',
          category: 'Test',
          price: '1',
          stock: 1,
        },
      },
    });
  });
  const ai = new AiService(provider, new AiRequestLimiter(), executor);
  await expect(ai.chat(actor, { message: 'demo' })).rejects.toMatchObject({
    status: 504,
  });
  await new Promise((resolve) => setImmediate(resolve));
  expect(execute).not.toHaveBeenCalled();
  expect(
    await f.db.approval.count({ where: { requestedById: actor.id } }),
  ).toBe(0);
  expect(http).toHaveBeenCalledTimes(1);
});
test('each explicit turn reserves before POST and quota denial sends nothing', async () => {
  const { actor } = await f.account('VIEWER');
  const limiter = new AiRequestLimiter();
  const reserve = jest.spyOn(limiter, 'provider');
  const ai = new AiService(provider, limiter, f.app.get(AiToolExecutor));
  process.env.AI_PROVIDER_RPM_LIMIT = '2';
  process.env.AI_ACTOR_PROVIDER_RPM_LIMIT = '2';
  http
    .mockResolvedValueOnce(response(read))
    .mockResolvedValueOnce(response({ text: 'done' }));
  await expect(ai.chat(actor, { message: 'demo' })).resolves.toMatchObject({
    message: 'done',
  });
  expect(http).toHaveBeenCalledTimes(2);
  expect(reserve).toHaveBeenCalledTimes(2);
  for (let i = 0; i < 2; i++)
    expect(reserve.mock.invocationCallOrder[i]).toBeLessThan(
      http.mock.invocationCallOrder[i],
    );
  await expect(ai.chat(actor, { message: 'again' })).rejects.toMatchObject({
    status: 429,
  });
  expect(http).toHaveBeenCalledTimes(2);
});
test.each(['STOP', undefined])(
  'token with finish state %s fails closed',
  async (finishReason) => {
    http.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: { role: 'model', parts: [read] },
            finishReason,
            continuationToken: 'demo',
          },
        ],
      }),
    );
    await expect(generate()).rejects.toMatchObject({ status: 503 });
    expect(http).toHaveBeenCalledTimes(1);
  },
);
test('failed HTTP attempt spends the actor reservation and leaves the other actor capacity', async () => {
  process.env.AI_ACTOR_PROVIDER_RPM_LIMIT = '1';
  const a = await f.account(),
    b = await f.account();
  const ai = new AiService(
    provider,
    new AiRequestLimiter(),
    f.app.get(AiToolExecutor),
  );
  const input = { message: 'demo' };
  await expect(ai.chat(a.actor, input)).rejects.toMatchObject({ status: 503 });
  expect(http).toHaveBeenCalledTimes(1);
  await expect(ai.chat(a.actor, input)).rejects.toMatchObject({ status: 429 });
  expect(http).toHaveBeenCalledTimes(1);
  http.mockResolvedValueOnce(response({ text: 'ok' }));
  await expect(ai.chat(b.actor, input)).resolves.toMatchObject({
    message: 'ok',
  });
  expect(http).toHaveBeenCalledTimes(2);
});
