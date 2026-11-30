import {
  DEFAULT_AI_CREDITS,
  creditAnchorDay,
  creditBalance,
  creditPeriod,
  creditsForCostUsd,
  mediaCostUsd,
  mediaPriceOverride,
  mediaQuoteUsd,
  overflowCredits,
  parseAiCreditsSettings,
  periodRange,
} from './ai-credits.util.js';
import { AiCreditsExhaustedError, AiSpendCapExceededError, isCreditsError, isServiceCapError } from './ai-spend-cap.util.js';

describe('credit conversion', () => {
  it("owner's example: 3,000 credits ≈ ₹2,000 list; at margin 2 they cover ₹1,000 real cost", () => {
    const s = DEFAULT_AI_CREDITS;
    const usdFor1000Inr = 1000 / s.usdInr;
    expect(creditsForCostUsd(usdFor1000Inr, s)).toBeCloseTo(3000, 2);
  });

  it('a higher margin takes more credits for the same cost', () => {
    const lo = creditsForCostUsd(0.01, { ...DEFAULT_AI_CREDITS, margin: 2 });
    const hi = creditsForCostUsd(0.01, { ...DEFAULT_AI_CREDITS, margin: 3 });
    expect(hi).toBeCloseTo(lo * 1.5, 3);
    expect(creditsForCostUsd(0, DEFAULT_AI_CREDITS)).toBe(0);
  });
});

describe('periods (India time)', () => {
  it('month in IST; trial is one period', () => {
    expect(creditPeriod('growth', new Date('2026-11-30T19:00:00Z'))).toBe('2026-12'); // 00:30 IST on 1 Dec
    expect(creditPeriod('growth', new Date('2026-11-30T18:00:00Z'))).toBe('2026-11');
    expect(creditPeriod('trial')).toBe('trial');
    const r = periodRange('2026-12')!;
    expect(r.from.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(r.to.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });

  it('a paid plan’s credit month starts on its payment day', () => {
    // Paid 21 Nov: 28 Nov and 20 Dec are in the 21 Nov – 21 Dec month, 21 Dec starts the next one.
    expect(creditPeriod('starter', new Date('2026-11-28T10:00:00Z'), 21)).toBe('2026-11@21');
    expect(creditPeriod('starter', new Date('2026-12-20T18:00:00Z'), 21)).toBe('2026-11@21'); // 23:30 IST 20 Dec
    expect(creditPeriod('starter', new Date('2026-12-20T18:30:00Z'), 21)).toBe('2026-12@21'); // 00:00 IST 21 Dec
    expect(creditPeriod('starter', new Date('2027-01-05T10:00:00Z'), 21)).toBe('2026-12@21'); // across the year
    const r = periodRange('2026-11@21')!;
    expect(r.from.toISOString()).toBe('2026-11-20T18:30:00.000Z'); // 00:00 IST 21 Nov
    expect(r.to.toISOString()).toBe('2026-12-20T18:30:00.000Z'); // 00:00 IST 21 Dec
    // Anchor 1 keeps the old calendar keys (no change for plans without a payment day).
    expect(creditPeriod('starter', new Date('2026-11-28T10:00:00Z'), 1)).toBe('2026-11');
  });

  it('short months start on their last day (anchor 31)', () => {
    expect(creditPeriod('growth', new Date('2027-02-28T10:00:00Z'), 31)).toBe('2027-02@31');
    expect(creditPeriod('growth', new Date('2027-02-27T10:00:00Z'), 31)).toBe('2027-01@31');
    const r = periodRange('2027-01@31')!;
    expect(r.from.toISOString()).toBe('2027-01-30T18:30:00.000Z'); // 00:00 IST 31 Jan
    expect(r.to.toISOString()).toBe('2027-02-27T18:30:00.000Z'); // 00:00 IST 28 Feb
  });

  it('anchor day from the billing period start, else the paid-until date (India time)', () => {
    expect(creditAnchorDay('2026-12-21T11:18:34Z')).toBe(21);
    expect(creditAnchorDay('2026-12-20T19:00:00Z')).toBe(21); // 00:30 IST 21 Dec
    expect(creditAnchorDay('2026-12-23T10:00:00Z', '2026-11-21T10:00:00Z')).toBe(21); // period start wins
    expect(creditAnchorDay(null)).toBe(1);
    expect(creditAnchorDay('not a date')).toBe(1);
  });
});

describe('balance and top-ups', () => {
  it('plan credits first, then top-ups', () => {
    expect(creditBalance(3000, 1000, 0).left).toBe(2000);
    expect(creditBalance(3000, 3500, 2500).left).toBe(2500); // 500 already taken from packs
    expect(creditBalance(3000, 3000, 0).left).toBe(0);
  });

  it('only the part beyond the plan comes from top-ups', () => {
    expect(overflowCredits(3000, 2990, 20)).toBe(10);
    expect(overflowCredits(3000, 3100, 20)).toBe(20);
    expect(overflowCredits(3000, 100, 20)).toBe(0);
  });

  it('used % counts packs bought', () => {
    expect(creditBalance(1000, 800, 0).usedPct).toBe(80);
    expect(creditBalance(1000, 1000, 0).usedPct).toBe(100);
  });
});

describe('voice / video prices', () => {
  const prices = DEFAULT_AI_CREDITS.mediaPrices;
  it('ElevenLabs per 1,000 characters, video per second, faceless cheaper than AI video', () => {
    const voice = mediaCostUsd(prices, 'elevenlabs', 'eleven_multilingual_v2', { characters: 450 });
    const video = mediaCostUsd(prices, 'gemini', 'veo-3-fast-generate-001', { seconds: 30 });
    // ElevenLabs wildcard = the dearest TTS table model ($0.10 / 1k characters).
    expect(voice).toBeCloseTo(0.045, 3);
    expect(video).toBeCloseTo(4.5, 3);
    expect(voice).toBeLessThan(video);
  });

  it('exact model, then prefix, then vendor default; unknown vendor costs 0', () => {
    const p = { 'kling:*': { usdPerSecond: 0.1 }, 'kling:pro*': { usdPerSecond: 0.3 }, 'kling:pro-2': { usdPerSecond: 0.5 } };
    expect(mediaCostUsd(p, 'kling', 'pro-2', { seconds: 10 })).toBe(5);
    expect(mediaCostUsd(p, 'kling', 'pro-1', { seconds: 10 })).toBe(3);
    expect(mediaCostUsd(p, 'kling', 'std', { seconds: 10 })).toBe(1);
    expect(mediaCostUsd(p, 'nobody', 'x', { seconds: 10 })).toBe(0);
  });
});

describe('System Console override rows (one price for quote and charge)', () => {
  const p = {
    'fal:*': { usdPerSecond: 0.01 },
    'fal:fal-ai/kling-video/v2.1/pro': { usdPerSecond: 0.2 },
    'fal:fal-ai/luma*': { usdPerSecond: 0.3 },
    'elevenlabs:eleven_flash*': { usdPer1kChars: 0.06 },
  };

  it('an exact or prefix row overrides the table; the vendor wildcard never does', () => {
    expect(mediaPriceOverride(p, 'fal', 'fal-ai/kling-video/v2.1/pro')).toEqual({ usdPerSecond: 0.2 });
    expect(mediaPriceOverride(p, 'fal', 'fal-ai/luma-dream-machine/ray-2')).toEqual({ usdPerSecond: 0.3 });
    expect(mediaPriceOverride(p, 'fal', 'fal-ai/wan/v2.2-a14b')).toBeNull();
    expect(mediaPriceOverride(p, 'fal', null)).toBeNull();
  });

  it('quote = override x amount, else the table price (a cheap wildcard cannot under-charge)', () => {
    expect(mediaQuoteUsd(p, 'fal', 'fal-ai/kling-video/v2.1/pro', { seconds: 5 }, 0.49)).toBe(1);
    expect(mediaQuoteUsd(p, 'fal', 'fal-ai/wan/v2.2-a14b', { seconds: 5 }, 0.5)).toBe(0.5);
    expect(mediaQuoteUsd(p, 'elevenlabs', 'eleven_flash_v2_5', { characters: 2000 }, 0.1)).toBe(0.12);
    // A row that prices another unit (per second for characters) falls back to the table.
    expect(mediaQuoteUsd(p, 'fal', 'fal-ai/luma-x', { characters: 1000 }, 0.07)).toBe(0.07);
  });

  it('accepts fal / Replicate model ids with slashes as keys', () => {
    const s = parseAiCreditsSettings({ mediaPrices: { 'fal:fal-ai/kling-video/v2.1/pro': { usdPerSecond: 0.1 }, 'replicate:kwaivgi/*': { usdPerSecond: 0.2 } } });
    expect(s.mediaPrices['fal:fal-ai/kling-video/v2.1/pro']).toEqual({ usdPerSecond: 0.1 });
    expect(s.mediaPrices['replicate:kwaivgi/*']).toEqual({ usdPerSecond: 0.2 });
    expect(() => parseAiCreditsSettings({ mediaPrices: { 'fal:a*b': { usdPerSecond: 1 } } })).toThrow(/vendor:model/);
    expect(() => parseAiCreditsSettings({ mediaPrices: { 'fal:': { usdPerSecond: 1 } } })).toThrow(/vendor:model/);
  });

  it('defaults: the Studio default Veo model and AI photos have a price; no misleading video wildcards', () => {
    const d = DEFAULT_AI_CREDITS.mediaPrices;
    expect(mediaCostUsd(d, 'gemini', 'veo-3.1-fast-generate-preview', { seconds: 8 })).toBeCloseTo(0.8, 6);
    expect(mediaCostUsd(d, 'gemini', 'veo-3.1-lite-generate-preview', { seconds: 8 })).toBeCloseTo(0.4, 6);
    expect(mediaCostUsd(d, 'gemini', 'veo-3.1-generate-preview', { seconds: 8 })).toBeCloseTo(3.2, 6);
    expect(mediaCostUsd(d, 'gemini', 'gemini-3.1-flash-image-preview', { calls: 1 })).toBeCloseTo(0.068, 6);
    for (const v of ['fal', 'replicate', 'runway', 'higgsfield', 'kling', 'luma']) expect(d[`${v}:*`]).toBeUndefined();
  });
});

describe('settings validation', () => {
  it('fields left out keep their value; bad input is refused', () => {
    const s = parseAiCreditsSettings({ margin: 2.5, planCredits: { starter: 4000 } });
    expect(s.margin).toBe(2.5);
    expect(s.planCredits.starter).toBe(4000);
    expect(s.planCredits.growth).toBe(7000);
    expect(() => parseAiCreditsSettings({ margin: -1 })).toThrow(/margin/);
    expect(() => parseAiCreditsSettings({ planCredits: { gold: 1 } })).toThrow(/unknown plan/);
    expect(() => parseAiCreditsSettings({ exemptOrgIds: ['x'] })).toThrow(/organization ids/);
  });

  it('defaults: off, three exempt orgs, packs from ₹2,000', () => {
    expect(DEFAULT_AI_CREDITS.enabled).toBe(false);
    expect(DEFAULT_AI_CREDITS.exemptOrgIds).toHaveLength(3);
    expect(Math.min(...DEFAULT_AI_CREDITS.topupPacks.map((p) => p.priceInr))).toBe(2000);
  });
});

describe('AiCreditsExhaustedError', () => {
  it('looks like a spend cap to old callers, is org-wide, never a per-service skip', () => {
    const e = new AiCreditsExhaustedError('org', 0);
    expect(e).toBeInstanceOf(AiSpendCapExceededError);
    expect(e.name).toBe('AiSpendCapExceededError');
    expect(isCreditsError(e)).toBe(true);
    expect(isServiceCapError(e)).toBe(false);
    expect(isServiceCapError(new AiCreditsExhaustedError('org', 0, 0, 'byok_key'))).toBe(false);
    expect(isServiceCapError(new AiSpendCapExceededError('org', 1, 2, false, 'replies'))).toBe(true);
  });
});

describe('US dollar credits (workspaces outside India)', () => {
  const u = jest.requireActual('./ai-credits.util.js');

  it('gives the USD grant only to paid plans of a USD workspace', () => {
    const s = u.DEFAULT_AI_CREDITS;
    expect(u.grantForOrg(s, 'org', 'starter', 'USD')).toBe(10000);
    expect(u.grantForOrg(s, 'org', 'business', 'USD')).toBe(50000);
    expect(u.grantForOrg(s, 'org', 'starter', 'INR')).toBe(3000);
    expect(u.grantForOrg(s, 'org', 'starter')).toBe(3000);
    // Trial and custom are the same everywhere; a per-org grant wins in both.
    expect(u.grantForOrg(s, 'org', 'trial', 'USD')).toBe(1000);
    expect(u.grantForOrg(s, 'org', 'custom', 'USD')).toBe(7000);
    expect(u.grantForOrg({ ...s, orgGrants: { org: 42 } }, 'org', 'starter', 'USD')).toBe(42);
  });

  it('a setting saved before USD prices gets the shipped USD numbers', () => {
    const s = u.loadAiCreditsSettings({ enabled: true, planCredits: { growth: 8000 } });
    expect(s.planCreditsUsd).toEqual({ starter: 10000, growth: 23000, business: 50000 });
    expect(s.topupPacksUsd.map((p: { priceUsd: number }) => p.priceUsd)).toEqual([25, 60, 120]);
  });

  it('prices every shipped USD pack above India and above its real cost', () => {
    const s = u.DEFAULT_AI_CREDITS;
    const indiaUsdPerCredit = Math.max(...s.topupPacks.map((p: { priceInr: number; credits: number }) => p.priceInr / p.credits)) / s.usdInr;
    for (const p of s.topupPacksUsd) {
      expect(p.priceUsd / p.credits).toBeGreaterThan(indiaUsdPerCredit);
      expect(p.priceUsd * (1 - u.USD_PAYMENT_COST_SHARE)).toBeGreaterThan(u.creditsCostUsd(p.credits, s) * 2);
    }
    // 10,000 credits cost Leadhood $37.88 at the shipped margin.
    expect(u.creditsCostUsd(10000, s)).toBeCloseTo(37.88, 2);
  });

  it('refuses a USD pack below cost, also when the margin or the dollar rate changes later', () => {
    expect(() => u.parseAiCreditsSettings({ topupPacksUsd: [{ id: 'a', priceUsd: 10, credits: 5000 }] })).toThrow(/topupPacksUsd: "a" sells 5000 credits for \$10, below their real AI cost/);
    expect(() => u.parseAiCreditsSettings({ margin: 0.5 })).toThrow(/below their real AI cost/);
    expect(() => u.parseAiCreditsSettings({ topupPacksUsd: [] })).toThrow('non-empty list');
    expect(() => u.parseAiCreditsSettings({ planCreditsUsd: { trial: 5 } })).toThrow('unknown plan');
    const ok = u.parseAiCreditsSettings({ topupPacksUsd: [{ priceUsd: 50, credits: 5000 }], planCreditsUsd: { starter: 12000 } });
    expect(ok.topupPacksUsd).toEqual([{ id: 'u1', priceUsd: 50, credits: 5000 }]);
    expect(ok.planCreditsUsd).toEqual({ starter: 12000, growth: 23000, business: 50000 });
  });
});
