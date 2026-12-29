import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { hash } from 'argon2';
import { createApp } from '../src/app';
import { Db } from '../src/db';
export const origin = 'http://localhost:3000';
export async function fixture() {
  const app = await createApp();
  await app.init();
  const db = app.get(Db),
    http = request(app.getHttpServer());
  async function account(role: 'ADMIN' | 'VIEWER' = 'ADMIN') {
    const credentials = {
      email: randomUUID() + '@test.example',
      password: randomUUID(),
    };
    const user = await db.user.create({
      data: {
        email: credentials.email,
        passwordHash: await hash(credentials.password),
        role,
      },
    });
    const response = await http
      .post('/api/auth/login')
      .set('Origin', origin)
      .send(credentials)
      .expect(201);
    const cookie = String(response.headers['set-cookie'][0]).split(';')[0];
    const headers = { Cookie: cookie, Origin: origin };
    return {
      actor: { id: user.id, role, correlationId: randomUUID() },
      credentials,
      headers,
      response,
    };
  }
  return { app, http, db, account };
}
