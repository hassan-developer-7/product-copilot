process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';
process.env.COOKIE_SECURE = 'false';
process.env.AI_PROVIDER = 'fake';
for (const key of [
  'AI_PROVIDER_RPM_LIMIT',
  'AI_PROVIDER_DAILY_LIMIT',
  'AI_ACTOR_PROVIDER_RPM_LIMIT',
  'AI_ACTOR_PROVIDER_DAILY_LIMIT',
])
  process.env[key] = '';
