/** Keyset pagination keeps large snapshots bounded per database query. Null means all matches. */
export async function collectLeadIdPages(
  loadPage: (
    afterId: string | null,
    limit: number,
  ) => PromiseLike<Array<{ id: string }>>,
  max: number | null,
): Promise<string[]> {
  const ids: string[] = [];
  let afterId: string | null = null;
  while (max === null || ids.length < max) {
    const limit = max === null ? 1000 : Math.min(1000, max - ids.length);
    const rows = await loadPage(afterId, limit);
    if (!rows.length) break;
    ids.push(...rows.map((row) => row.id));
    afterId = rows[rows.length - 1].id;
    if (rows.length < limit) break;
  }
  return ids;
}
