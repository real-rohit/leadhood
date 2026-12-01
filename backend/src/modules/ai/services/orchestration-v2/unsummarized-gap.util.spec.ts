import {
  buildUnsummarizedGapBlock,
  GAP_BLOCK_HEADER,
  MAX_GAP_BLOCK_CHARS,
  MAX_GAP_CUSTOMER_LINE_CHARS,
  MAX_GAP_LINE_CHARS,
} from './unsummarized-gap.util';

const row = (senderType: string, content: string, i: number) => ({
  senderType,
  content,
  createdAt: new Date(Date.UTC(2026, 10, 2, 10, i)),
});

describe('buildUnsummarizedGapBlock', () => {
  it('is empty without rows', () => {
    expect(buildUnsummarizedGapBlock([])).toBe('');
  });

  it('renders C: / A: lines in the given order, through historyLineText', () => {
    const out = buildUnsummarizedGapBlock([
      row('customer', 'Alaska white ka rate?', 0),
      row('user', JSON.stringify({ message: '₹245 sqft', images: [{ url: 'https://x/a.jpg', caption: 'Alaska White' }] }), 1),
    ]);
    expect(out).toBe(`${GAP_BLOCK_HEADER}\nC: Alaska white ka rate?\nA: ₹245 sqft [sent photos: Alaska White]`);
  });

  it('clips our lines to 160 chars and customer lines to 350 (their requirement list is the question)', () => {
    expect(MAX_GAP_LINE_CHARS).toBe(160);
    expect(MAX_GAP_CUSTOMER_LINE_CHARS).toBe(350);
    const ours = buildUnsummarizedGapBlock([row('user', 'y'.repeat(400), 0)]).split('\n')[1];
    expect(ours.length).toBe(163); // "A: " + 159 + "…"
    const theirs = buildUnsummarizedGapBlock([row('customer', 'y'.repeat(400), 0)]).split('\n')[1];
    expect(theirs.length).toBe(353); // "C: " + 349 + "…"
    const short = buildUnsummarizedGapBlock([row('customer', 'y'.repeat(300), 0)]).split('\n')[1];
    expect(short).toBe(`C: ${'y'.repeat(300)}`);
  });

  it('drops the OLDEST lines past 20 lines / 1200 chars and says so', () => {
    const rows = Array.from({ length: 25 }, (_, i) => row(i % 2 ? 'user' : 'customer', `line ${i}`, i));
    const out = buildUnsummarizedGapBlock(rows);
    const lines = out.split('\n');
    expect(lines[1]).toBe('- … earlier lines not shown');
    expect(lines).toHaveLength(22);
    expect(lines[2]).toBe('A: line 5');
    expect(lines.at(-1)).toBe('C: line 24');
    const big = buildUnsummarizedGapBlock(Array.from({ length: 15 }, (_, i) => row('customer', 'z'.repeat(150), i)));
    expect(big.length).toBeLessThanOrEqual(MAX_GAP_BLOCK_CHARS + GAP_BLOCK_HEADER.length + 40);
    expect(big).toContain('- … earlier lines not shown');
  });

  it('shows the truncated marker when the caller cut the query short', () => {
    const out = buildUnsummarizedGapBlock([row('customer', 'hi', 0)], { truncatedAtStart: true });
    expect(out.split('\n')[1]).toBe('- … earlier lines not shown');
  });
});
