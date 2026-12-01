function pgCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code || e.cause?.code;
}

function pgMessage(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const e = err as { message?: string; cause?: { message?: string } };
  return `${e.message || ''} ${e.cause?.message || ''}`;
}

/** Postgres undefined_table or undefined_column, including drizzle-wrapped causes. */
export function isPgUndefinedTable(err: unknown): boolean {
  const code = pgCode(err);
  const msg = pgMessage(err);
  return (
    code === '42P01' ||
    code === '42703' ||
    /relation .* does not exist/i.test(msg) ||
    /column .* does not exist/i.test(msg)
  );
}

export function isMissingBroadcastsRelation(err: unknown): boolean {
  if (!isPgUndefinedTable(err)) return false;
  return /broadcast/i.test(pgMessage(err));
}
