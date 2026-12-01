import { textCallCostUsd } from '../ai/utils/ai-call-cost.util.js';
import { sql } from 'drizzle-orm';

/**
 * Every read and write of the episode tables runs inside `withOrg`: a transaction with
 * `app.current_org_id` set, so the row-level security policies of migration 0458 let the session see
 * only this org's rows (a second wall behind the org filter each query also carries).
 */
export async function withOrg<T>(
  db: any,
  organizationId: string,
  fn: (tx: any) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx: any) => {
    await tx.execute(
      sql`select set_config('app.current_org_id', ${organizationId}, true)`,
    );
    return fn(tx);
  });
}

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** YYYY-MM-DD of `d` in a time zone. */
export function dateKeyIn(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** Cost of one model call from its model name and usage (the provider is read from the model name). */
export function callCostUsd(
  model: string,
  usage: {
    promptTokens?: number;
    completionTokens?: number;
    cachedTokens?: number;
  },
): number {
  const m = String(model || '').toLowerCase();
  const provider = m.startsWith('claude')
    ? 'claude'
    : m.startsWith('gemini')
      ? 'gemini'
      : m.startsWith('gpt') || /^o\d/.test(m)
        ? 'openai'
        : '';
  if (!provider) return 0;
  try {
    return textCallCostUsd(provider, model, usage);
  } catch {
    return 0;
  }
}
