import { z } from 'zod';

const envSchema = z.object({
  NEXT_PUBLIC_API_URL: z.string().url().default('http://localhost:4000/api'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
});

/**
 * While the app runs on several domains (ventaiq.ai, ventaiq.si, ventaiq.in), the browser
 * calls the API on its own domain: app.ventaiq.ai → api.ventaiq.ai. Only domains
 * listed in NEXT_PUBLIC_API_DOMAINS are switched; anything else keeps the build URL.
 */
export function sameDomainApiUrl(configured: string, pageHost?: string): string {
  const domains = (process.env.NEXT_PUBLIC_API_DOMAINS || '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  const host = (pageHost || '').toLowerCase();
  if (!domains.length || !host) return configured;
  try {
    const url = new URL(configured);
    const pageDomain = domains.find((d) => host === d || host.endsWith(`.${d}`));
    const apiDomain = domains.find(
      (d) => url.hostname === d || url.hostname.endsWith(`.${d}`),
    );
    if (!pageDomain || !apiDomain || pageDomain === apiDomain) return configured;
    url.hostname = url.hostname.slice(0, -apiDomain.length) + pageDomain;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return configured;
  }
}

const validateEnv = () => {
  const configured = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
  const result = envSchema.safeParse({
    NEXT_PUBLIC_API_URL:
      typeof window !== 'undefined'
        ? sameDomainApiUrl(configured, window.location.hostname)
        : configured,
    NODE_ENV: process.env.NODE_ENV,
  });

  if (!result.success) {
    console.error('❌ Invalid frontend environment variables:');
    console.error(JSON.stringify(result.error.format(), null, 2));
    throw new Error('Invalid environment configuration');
  }

  return result.data;
};

export const env = validateEnv();
export type Env = z.infer<typeof envSchema>;
