import {
  DEFAULT_AI_CREDITS,
  DEFAULT_ONBOARDING_CREDITS,
  buildOnboardingCostsReport,
  creditsForCostUsd,
  isOnboardingOperation,
  loadAiCreditsSettings,
  onboardingCostArea,
  onboardingCostsCsv,
  onboardingWindow,
  parseAiCreditsSettings,
  splitOnboardingOperations,
} from './ai-credits.util.js';

describe('onboarding credit settings (§9.1)', () => {
  it('defaults: on, 14 days, 1,000 credits, the tagged operations', () => {
    expect(DEFAULT_AI_CREDITS.onboarding).toEqual({
      enabled: true,
      days: 14,
      capCredits: 1000,
      operations: [
        'product_profile',
        'embedding',
        'category_definition',
        'marketing_site_copy',
        'marketing_site_art',
        'marketing_site_fixes',
        'onboarding_*',
      ],
    });
  });

  it('settings saved before §9.1 get the onboarding defaults', () => {
    const saved = { ...DEFAULT_AI_CREDITS } as Record<string, unknown>;
    delete saved.onboarding;
    expect(loadAiCreditsSettings(saved).onboarding).toEqual(DEFAULT_ONBOARDING_CREDITS);
    expect(parseAiCreditsSettings({ margin: 3 }, saved as any).onboarding).toEqual(DEFAULT_ONBOARDING_CREDITS);
  });

  it('a change keeps the fields left out and checks the input', () => {
    const s = parseAiCreditsSettings({ onboarding: { days: 7, operations: ['Product_Profile', 'setup_*', 'setup_*'] } });
    expect(s.onboarding).toEqual({ enabled: true, days: 7, capCredits: 1000, operations: ['product_profile', 'setup_*'] });
    expect(() => parseAiCreditsSettings({ onboarding: { days: 0 } })).toThrow('onboarding.days');
    expect(() => parseAiCreditsSettings({ onboarding: { capCredits: 1.5 } })).toThrow('onboarding.capCredits');
    expect(() => parseAiCreditsSettings({ onboarding: { operations: ['*'] } })).toThrow('onboarding.operations');
    expect(() => parseAiCreditsSettings({ onboarding: { operations: 'embedding' } })).toThrow('onboarding.operations');
    expect(() => parseAiCreditsSettings({ onboarding: { enabled: 'yes' } })).toThrow('onboarding.enabled');
  });

  it('operation match: exact names and prefix*', () => {
    const ops = DEFAULT_ONBOARDING_CREDITS.operations;
    expect(isOnboardingOperation(ops, 'product_profile')).toBe(true);
    expect(isOnboardingOperation(ops, 'onboarding_phone_setup')).toBe(true);
    expect(isOnboardingOperation(ops, 'embedding')).toBe(true);
    // Not tagged: chat replies, AI product photos, vendor work.
    expect(isOnboardingOperation(ops, 'chat_reply')).toBe(false);
    expect(isOnboardingOperation(ops, 'product_image_generation')).toBe(false);
    expect(isOnboardingOperation(ops, 'vendor_photo_describe')).toBe(false);
    expect(isOnboardingOperation(ops, '')).toBe(false);
    expect(splitOnboardingOperations(['a', 'b_*'])).toEqual({ exact: ['a'], prefixes: ['b_'] });
  });
});

describe('onboarding window', () => {
  const created = new Date('2026-11-01T10:00:00Z');

  it('open for 14 days from creation', () => {
    expect(onboardingWindow(created, undefined, 14, new Date('2026-11-14T09:00:00Z'))).toMatchObject({ open: true, status: 'in_progress' });
    const after = onboardingWindow(created, undefined, 14, new Date('2026-11-15T10:00:01Z'));
    expect(after).toMatchObject({ open: false, status: 'ended' });
    expect(after.endsAt.toISOString()).toBe('2026-11-15T10:00:00.000Z');
  });

  it('ends early when onboarding is marked done', () => {
    const w = onboardingWindow(created, '2026-11-03T08:00:00.000Z', 14, new Date('2026-11-04T00:00:00Z'));
    expect(w).toMatchObject({ open: false, status: 'done' });
    expect(w.endsAt.toISOString()).toBe('2026-11-03T08:00:00.000Z');
  });

  it('ignores a bad done date', () => {
    expect(onboardingWindow(created, 'yesterday', 14, new Date('2026-11-02T00:00:00Z')).open).toBe(true);
  });
});

describe('onboarding cost report (§9.2)', () => {
  it('areas', () => {
    expect(onboardingCostArea('product_profile')).toBe('photo');
    expect(onboardingCostArea('embedding')).toBe('embedding');
    expect(onboardingCostArea('marketing_site_art')).toBe('website');
    expect(onboardingCostArea('category_definition')).toBe('text');
    expect(onboardingCostArea('onboarding_voice_intro', 'elevenlabs')).toBe('voice');
    expect(onboardingCostArea('onboarding_intro_video', 'kling')).toBe('video');
    expect(onboardingCostArea('onboarding_video_script')).toBe('video');
    // Video Studio: only AI clips are video; narration / dubbing are voice, pictures photo.
    expect(onboardingCostArea('video_studio_ai_video', 'self_hosted')).toBe('video');
    expect(onboardingCostArea('video_studio_tts', 'self_hosted')).toBe('voice');
    expect(onboardingCostArea('video_studio_translate', 'elevenlabs')).toBe('voice');
    expect(onboardingCostArea('video_studio_image', 'gemini')).toBe('photo');
    expect(onboardingCostArea('video_studio_script', 'claude')).toBe('text');
  });

  const report = () =>
    buildOnboardingCostsReport({
      from: '2026-11-01',
      to: '2026-11-11',
      plan: null,
      settings: DEFAULT_AI_CREDITS,
      now: new Date('2026-11-11T00:00:00Z'),
      orgs: [
        { id: 'a', name: 'Acme', slug: 'acme', plan: 'trial', createdAt: new Date('2026-11-02T00:00:00Z'), completedAt: '2026-11-05T00:00:00Z' },
        { id: 'b', name: '=Bad, Name', slug: 'b', plan: 'starter', createdAt: new Date('2026-11-09T00:00:00Z'), completedAt: undefined },
      ],
      usage: [
        { organizationId: 'a', operationType: 'product_profile', provider: 'gemini', calls: 10, usd: 0.5, paidCredits: 132 },
        { organizationId: 'a', operationType: 'embedding', provider: 'gemini', calls: 40, usd: 0.1, paidCredits: 26.4 },
        { organizationId: 'a', operationType: 'marketing_site_copy', provider: 'claude', calls: 2, usd: 0.4, paidCredits: 0 },
      ],
    });

  it('per org: cost by area, credits at margin, status', () => {
    const r = report();
    const acme = r.rows.find((x) => x.organizationId === 'a')!;
    expect(acme).toMatchObject({ status: 'done', calls: 52, usd: 1, inr: 88, paidByVentaiq: 158.4 });
    expect(acme.byArea.photo).toEqual({ usd: 0.5, inr: 44 });
    expect(acme.byArea.embedding).toEqual({ usd: 0.1, inr: 8.8 });
    expect(acme.byArea.website).toEqual({ usd: 0.4, inr: 35.2 });
    expect(acme.credits).toBeCloseTo(creditsForCostUsd(1, DEFAULT_AI_CREDITS), 2); // 264
    const b = r.rows.find((x) => x.organizationId === 'b')!;
    expect(b).toMatchObject({ status: 'in_progress', calls: 0, usd: 0, credits: 0 });
    expect(r.rows[0].organizationId).toBe('a'); // most expensive first
  });

  it('totals and the average per onboarding', () => {
    const r = report();
    expect(r.totals).toMatchObject({ onboardings: 2, withAiUse: 1, calls: 52, usd: 1, inr: 88, credits: 264 });
    expect(r.average).toEqual({ usd: 0.5, inr: 44, credits: 132 });
  });

  it('CSV: header, a row per org, totals, average; names are quoted and formulas defused', () => {
    const csv = onboardingCostsCsv(report());
    const lines = csv.trim().split('\n');
    expect(lines[0]).toMatch(/^organization,organization_id,plan,exempt,created_at/);
    expect(lines).toHaveLength(5);
    expect(lines.some((l) => l.startsWith(`"'=Bad, Name"`))).toBe(true);
    expect(lines[3]).toMatch(/^TOTAL,/);
    expect(lines[4]).toMatch(/^AVERAGE per onboarding,/);
  });
});
