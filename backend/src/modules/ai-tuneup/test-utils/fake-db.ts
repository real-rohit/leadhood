import { SQL, StringChunk } from 'drizzle-orm';

/** Flatten a drizzle sql`` object to its text with ? for every bound parameter. */
export function sqlText(q: unknown): string {
  const walk = (chunk: unknown): string => {
    if (chunk instanceof SQL) return chunk.queryChunks.map(walk).join('');
    if (chunk instanceof StringChunk) return chunk.value.join('');
    if (chunk && typeof chunk === 'object' && 'queryChunks' in (chunk as any)) return ((chunk as any).queryChunks as unknown[]).map(walk).join('');
    if (chunk && typeof chunk === 'object' && 'value' in (chunk as any) && Array.isArray((chunk as any).value)) return ((chunk as any).value as string[]).join('');
    return '?';
  };
  return walk(q).replace(/\s+/g, ' ').trim();
}

export type Responder = { match: RegExp; rows: unknown[] | ((text: string) => unknown[]) };

/**
 * A db stub for the catalogue checks: `execute(sql)` answers from the first responder whose regex
 * matches the flattened SQL text, else []. Records every executed statement in `calls`.
 */
export function fakeDb(responders: Responder[] = []) {
  const calls: string[] = [];
  const db = {
    calls,
    execute: jest.fn(async (q: unknown) => {
      const text = sqlText(q);
      calls.push(text);
      const hit = responders.find((r) => r.match.test(text));
      if (!hit) return [];
      return typeof hit.rows === 'function' ? hit.rows(text) : hit.rows;
    }),
  };
  return db;
}
