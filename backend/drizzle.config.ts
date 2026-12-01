import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'drizzle-kit';
import { resolve } from 'path';

// drizzle-kit does not load .env on its own
loadEnv({ path: resolve(process.cwd(), '.env'), quiet: true });

export default defineConfig({
  schema: './src/core/database/schema/index.ts',
  out: './src/core/database/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/whatsapp_crm?schema=public',
  },
  verbose: true,
});
