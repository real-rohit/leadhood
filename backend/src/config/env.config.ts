import { z } from 'zod';

export const envSchema = z.object({
  PORT: z.coerce.number().default(4000),
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  DATABASE_URL: z
    .url()
    .default(
      'postgresql://postgres:postgres@localhost:5432/whatsapp_crm?schema=public',
    ),
  REDIS_URL: z.url().default('redis://localhost:6379'),
  FRONTEND_URL: z.url().default('http://localhost:3000'),
  JWT_SECRET: z
    .string()
    .min(32)
    .default('a_very_long_super_secret_key_of_32_characters_minimum'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32)
    .default(
      'another_very_long_super_secret_refresh_key_of_32_characters_minimum',
    ),
  JWT_ACCESS_EXPIRATION: z.string().default('15m'),
  JWT_REFRESH_EXPIRATION: z.string().default('7d'),
  EVOLUTION_API_URL: z.url().optional(),
  EVOLUTION_API_KEY: z.string().optional(),
  BACKEND_URL: z.url().default('http://localhost:4000'),
  API_PUBLIC_URL: z.url().optional(),
  // Extra API bases a WhatsApp webhook may be moved to (comma list), besides BACKEND_URL.
  WEBHOOK_BASE_URLS: z.string().optional(),
  // Vastu Map: one key for everything (GOOGLE_MAPS_API_KEY), or a browser key (website-restricted,
  // sent to signed-in users) plus a server key (IP-restricted, Roads / Geocoding from the backend only).
  GOOGLE_MAPS_API_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
  GOOGLE_MAPS_BROWSER_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
  GOOGLE_MAPS_SERVER_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
  S3_ENDPOINT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url().optional(),
  ),
  S3_ACCESS_KEY_ID: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
  S3_SECRET_ACCESS_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
  S3_BUCKET_NAME: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
  S3_REGION: z.string().default('garage'),
  S3_PUBLIC_BASE_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url().optional(),
  ),
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('true'),
  /** Public bucket for products/ keys (catalog media). Unset = same bucket as the rest. */
  S3_PRODUCTS_BUCKET_NAME: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
  S3_PRODUCTS_PUBLIC_BASE_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url().optional(),
  ),
  /** Chat media (inbound/, outbound/, action-card/) is deleted after this many days. */
  MEDIA_RETENTION_CHAT_DAYS: z.coerce.number().positive().default(90),
  /** Media of inactive/deleted products is deleted this many days after deactivation. */
  MEDIA_RETENTION_INACTIVE_PRODUCT_DAYS: z.coerce.number().positive().default(5),
  /** Copy external (Meili) product media into our storage. Enable after the R2 cutover. */
  PRODUCT_MEDIA_MIRROR_ENABLED: z.enum(['true', 'false']).default('false'),
  S3_RETENTION_CHECK_INTERVAL_MINUTES: z.coerce.number().positive().default(30),
  DISABLE_S3_RETENTION: z.enum(['true', 'false']).default('false'),
  FOLLOWUP_BACKOFF_HOURS: z.string().default('24,48,72,120,168'),
  FOLLOWUP_MIN_GAP_SECONDS: z.coerce.number().default(8),
  /** Unused for official/DoubleTick (unlimited). Kept for backwards-compatible env. */
  FOLLOWUP_MAX_PER_HOUR_PER_INSTANCE: z.coerce.number().default(25),
  FOLLOWUP_WORKER_CONCURRENCY: z.coerce.number().default(10),
  FOLLOWUP_SAFETY_NET_ENABLED: z.enum(['true', 'false']).default('true'),
  FOLLOWUP_SAFETY_NET_DAILY_CAP: z.coerce.number().default(50),
  FOLLOWUP_AUTO_LOST_ENABLED: z.enum(['true', 'false']).default('true'),
  /** Phase 3N — periodic open-lead tag/NFD/FU repair. Default off; enable for local/staging. */
  FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED: z.enum(['true', 'false']).default('true'),
  /** Leads per org per wave — keep small to avoid personal-WA bans. */
  FOLLOWUP_OPEN_LEAD_BACKFILL_BATCH: z.coerce.number().default(5),
  /**
   * Evolution (personal WA) followup / bridge sends only — not inbound AI replies.
   * DoubleTick / Instagram / Messenger followups are unthrottled (immediate).
   * Ban-safe defaults after 919252101111 ban: 60s gap, 15/hr, 100/day.
   */
  FOLLOWUP_EVOLUTION_MIN_GAP_SECONDS: z.coerce.number().default(60),
  FOLLOWUP_EVOLUTION_MAX_PER_HOUR: z.coerce.number().default(15),
  FOLLOWUP_EVOLUTION_MAX_PER_DAY: z.coerce.number().default(100),
  /** Max Evolution bridge nurture sends per org per calendar day. */
  NURTURE_EVOLUTION_BRIDGE_DAILY_CAP: z.coerce.number().default(100),
  /** Optional Firebase service-account JSON (raw or base64) for FCM pushes. */
  FIREBASE_SERVICE_ACCOUNT_JSON: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>) {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    console.error('❌ Invalid environment variables:');
    console.error(JSON.stringify(result.error.format(), null, 2));
    throw new Error('Invalid environment configuration');
  }
  return result.data;
}
