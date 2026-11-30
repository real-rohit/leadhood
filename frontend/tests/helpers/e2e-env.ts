/**
 * Shared env for Phase 2–3 Playwright smokes.
 * Override via env when running against staging/prod-like local stacks.
 */
export const E2E = {
  apiBase: process.env.E2E_API_URL || 'http://127.0.0.1:4000/api',
  webBase: process.env.E2E_WEB_URL || 'http://127.0.0.1:3000',
  email: process.env.E2E_EMAIL || 'harshit@gmail.com',
  password: process.env.E2E_PASSWORD || '123456',
  databaseUrl:
    process.env.E2E_DATABASE_URL ||
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres@localhost:5433/whatsapp_crm',
};

export function authHeaders(token: string, orgId?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (orgId) headers['x-organization-id'] = orgId;
  return headers;
}
