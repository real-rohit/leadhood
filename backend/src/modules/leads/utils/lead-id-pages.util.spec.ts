import { collectLeadIdPages } from './lead-id-pages.util.js';

describe('large broadcast audience pagination', () => {
  const ids = Array.from({ length: 50_000 }, (_, i) =>
    String(i).padStart(8, '0'),
  );
  const page = jest.fn(async (afterId: string | null, limit: number) => {
    const start = afterId === null ? 0 : Number(afterId) + 1;
    return ids.slice(start, start + limit).map((id) => ({ id }));
  });
  beforeEach(() => page.mockClear());

  it('includes all 50,000 recipients with no duplicates and bounded queries', async () => {
    const snapshot = await collectLeadIdPages(page, null);
    expect(snapshot).toEqual(ids);
    expect(new Set(snapshot).size).toBe(50_000);
    expect(page.mock.calls.every(([, limit]) => limit <= 1000)).toBe(true);
  });

  it('preserves caps for other lead ID consumers', async () => {
    expect(await collectLeadIdPages(page, 1501)).toEqual(ids.slice(0, 1501));
    expect(page.mock.calls.map(([, limit]) => limit)).toEqual([1000, 501]);
  });
});
