/**
 * Tenants usage reads each workspace's credit status with the key source it really runs on, so an
 * own-key (BYOK) workspace shows no quota (found in the e2e run: it showed 15,000 / platform).
 * Fake DB, fake credits and platform services.
 */
import { AiTenantsUsageService } from './ai-tenants-usage.service.js';
import { DEFAULT_AI_CREDITS, creditBalance } from '../utils/ai-credits.util.js';
import type { AiPlatformSettings } from '../utils/ai-platform.util.js';

const VENTAIQ = '11111111-1111-4111-8111-111111111111';
const BYOK = '55555555-5555-4555-8555-555555555555';
const PLAIN = '22222222-2222-4222-8222-222222222222';

function setup(platformAi: AiPlatformSettings) {
  const orgs = [
    {
      id: BYOK,
      name: 'Own Key Co',
      slug: 'own-key-co',
      settings: {
        subscription: { plan: 'business', status: 'active' },
        aiSettings: { providerKeys: { gemini: 'own-key' } },
      },
    },
    {
      id: PLAIN,
      name: 'Acme',
      slug: 'acme',
      settings: { subscription: { plan: 'business', status: 'active' } },
    },
  ];
  let call = 0;
  const db = {
    db: {
      // First query: the workspaces; then day / area / top-up sums (none).
      execute: jest.fn(async () => (call++ === 0 ? orgs : [])),
    },
  };
  const status = jest.fn(async (_id: string, opts: { source?: string }) => {
    const billedBy = opts.source === 'byok' ? 'byok' : opts.source === 'org' ? 'org' : 'platform';
    return {
      enabled: true,
      exempt: false,
      billedBy,
      plan: 'business',
      period: '2026-11',
      resetsAt: null,
      balance: creditBalance(15000, 0, 0),
      warnPct: 80,
      warning: false,
      exhausted: false,
      upsell: 'none',
    };
  });
  const platform = {
    credits: jest.fn(async () => ({ ...DEFAULT_AI_CREDITS, enabled: true })),
    platform: jest.fn(async () => platformAi),
  };
  const onboarding = { ventaiqOrgId: jest.fn(async () => VENTAIQ) };
  const svc = new AiTenantsUsageService(db as any, platform as any, { status } as any, onboarding as any);
  const actor = { organizationId: VENTAIQ, role: 'owner', isSuperAdmin: false };
  return { svc, status, actor };
}

describe('AiTenantsUsageService key source', () => {
  it('an own-key workspace is read as byok: no quota, not near quota', async () => {
    const { svc, status, actor } = setup({ enabled: true, byokMode: 'optional', byokOrgs: {}, ai: {} });
    const r = await svc.report(actor);
    expect(status).toHaveBeenCalledWith(BYOK, expect.objectContaining({ source: 'byok' }));
    expect(status).toHaveBeenCalledWith(PLAIN, expect.objectContaining({ source: 'platform' }));
    const byok = r.rows.find((x: any) => x.organizationId === BYOK)!;
    expect(byok.byok).toBe(true);
    expect(byok.billedBy).toBe('byok');
    expect(byok.credits.unlimited).toBe(true);
    expect(byok.credits.quota).toBeNull();
    const plain = r.rows.find((x: any) => x.organizationId === PLAIN)!;
    expect(plain.byok).toBe(false);
    expect(plain.credits.quota).toBe(15000);
  });

  it('platform keys off: every workspace runs on its own settings (org)', async () => {
    const { svc, status, actor } = setup({ enabled: false, byokMode: 'off', byokOrgs: {}, ai: {} });
    await svc.report(actor);
    expect(status).toHaveBeenCalledWith(PLAIN, expect.objectContaining({ source: 'org' }));
  });

  it('BYOK off: a saved own key is ignored, the platform pays', async () => {
    const { svc, status, actor } = setup({ enabled: true, byokMode: 'off', byokOrgs: {}, ai: {} });
    await svc.report(actor);
    expect(status).toHaveBeenCalledWith(BYOK, expect.objectContaining({ source: 'platform' }));
  });
});
