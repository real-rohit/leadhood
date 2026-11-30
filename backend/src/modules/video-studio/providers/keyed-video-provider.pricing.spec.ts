jest.mock('./video-provider.http.js', () => ({
  ...jest.requireActual('./video-provider.http.js'),
  downloadClipToTempFile: jest.fn(async () => ({ path: '/tmp/vs-clip-test/clip.mp4', mime: 'video/mp4' })),
}));

import { FalVideoProvider } from './fal.provider.js';
import { findModelSpec } from './price-table.js';
import { mediaQuoteUsd, type MediaPrice } from '../../ai/utils/ai-credits.util.js';

/** AiCoreService.mediaQuoteUsd over a given System Console price table. */
function fakeAi(prices: Record<string, MediaPrice>) {
  return {
    mediaQuoteUsd: jest.fn(async (vendor: string, model: string, amount: { seconds?: number }, tableUsd: number) =>
      mediaQuoteUsd(prices, vendor, model, amount, tableUsd),
    ),
  };
}

const KLING_PRO = 'fal-ai/kling-video/v2.1/pro';

describe('keyed video providers: the quote is the charge', () => {
  it('quotes the table price for the snapped length when System Console has no row', async () => {
    const p = new FalVideoProvider(fakeAi({ 'fal:*': { usdPerSecond: 0.01 } }) as never);
    // 7 s snaps to 5 s (Kling takes 5 or 10); $0.098 a second; the cheap wildcard is ignored.
    expect(await p.quoteUsd(KLING_PRO, 7)).toBeCloseTo(0.49, 6);
    expect(p.estimateUsd(KLING_PRO, 7)).toBeCloseTo(0.49, 6);
  });

  it('an exact System Console row changes the quote AND the cost of the finished clip', async () => {
    const p = new FalVideoProvider(fakeAi({ [`fal:${KLING_PRO}`]: { usdPerSecond: 0.2 } }) as never);
    expect(await p.quoteUsd(KLING_PRO, 10)).toBe(2);
    const done = await (p as any).finished({ video: { url: 'https://v.fal.media/x.mp4' } }, findModelSpec('fal', KLING_PRO), 10);
    expect(done).toMatchObject({ done: true, costUsd: 2 });
  });

  it('a finished clip of unknown length is charged as the longest clip (never too little)', async () => {
    const p = new FalVideoProvider(fakeAi({}) as never);
    const done = await (p as any).finished({ video: { url: 'https://v.fal.media/x.mp4' } }, findModelSpec('fal', KLING_PRO), null);
    expect(done.costUsd).toBeCloseTo(0.98, 6); // 10 s x $0.098
  });

  it('falls back to the table price when the price lookup fails', async () => {
    const p = new FalVideoProvider({ mediaQuoteUsd: jest.fn().mockRejectedValue(new Error('redis down')) } as never);
    expect(await p.quoteUsd(KLING_PRO, 5)).toBeCloseTo(0.49, 6);
    expect(await p.quoteUsd('not-a-model', 5)).toBe(0);
  });
});

describe("keyed video providers: the org's own key", () => {
  it('ownKey follows AiCoreService.videoProviderKeyInfo', async () => {
    const info = jest.fn();
    const p = new FalVideoProvider({ videoProviderKeyInfo: info } as never);
    info.mockResolvedValueOnce({ key: 'k', ownKey: true });
    expect(await p.ownKey('org-1')).toBe(true);
    info.mockResolvedValueOnce({ key: 'k', ownKey: false });
    expect(await p.ownKey('org-1')).toBe(false);
    info.mockResolvedValueOnce(null);
    expect(await p.ownKey('org-1')).toBe(false);
    expect(info).toHaveBeenCalledWith('org-1', 'fal');
  });
});
