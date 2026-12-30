import { defineConfig } from 'prisma/config';
import { databaseUrl } from './src/environment';
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url:
      process.env.NODE_ENV === 'test'
        ? databaseUrl(true)
        : process.env.DATABASE_URL,
  },
});
