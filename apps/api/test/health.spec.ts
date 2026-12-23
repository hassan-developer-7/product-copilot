import request from 'supertest';
import { healthResponseSchema } from '@copilot/shared';
import { createApp } from '../src/app';

describe('health contract', () => {
  it('accepts the minimal response', () => {
    expect(healthResponseSchema.parse({ status: 'ok' })).toEqual({ status: 'ok' });
  });

  it.each([{}, { status: 'down' }, { status: 'ok', internal: true }])(
    'rejects %j', (body) => {
      expect(healthResponseSchema.safeParse(body).success).toBe(false);
    },
  );
});

it('serves the contract under exactly one API prefix', async () => {
  const app = await createApp();
  try {
    await app.init();
    const http = request(app.getHttpServer());
    await http.get('/api/health').expect(200, { status: 'ok' });
    await http.get('/api/api/health').expect(404);
  } finally {
    await app.close();
  }
});
