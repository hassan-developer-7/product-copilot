import { createApp } from './app';

async function bootstrap() {
  const app = await createApp();
  await app.listen(3001, process.env.API_HOST ?? '127.0.0.1');
}

void bootstrap();
