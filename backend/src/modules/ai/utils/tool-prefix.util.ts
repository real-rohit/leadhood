import * as crypto from 'crypto';

/**
 * Roadmap R1 KPI: md5 of the reply-loop tool array. Saved in every turn's diagnostics so prod can
 * count distinct tool prefixes per day (target: one per stage, changing only on a catalog edit).
 */
export function stableToolsHash(tools: unknown[] | null | undefined): string | null {
  if (!tools?.length) return null;
  return crypto.createHash('md5').update(JSON.stringify(tools)).digest('hex');
}
