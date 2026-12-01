import {
  DEFAULT_LANDING_PROOF,
  STONE_EXPERT_ORG_ID,
  VENTAIQ_ORG_ID,
  anonymousLabel,
  loadLandingProofSettings,
  parseLandingProofSettings,
  pickProof,
  type OrgUsage,
} from './landing-proof.util';

const ORG_B = '11111111-2222-4333-8444-555555555555';
const ORG_C = '66666666-7777-4888-9999-aaaaaaaaaaaa';

const usage = (over: Partial<OrgUsage>): OrgUsage => ({
  organizationId: ORG_B,
  companyName: 'Sharma Tiles',
  industry: 'Tiles',
  aiMessages: 1000,
  chats: 300,
  afterHours: 200,
  followups: 100,
  medianReplySeconds: 20,
  ...over,
});

describe('landing proof', () => {
  it('defaults: Stone eXpert named, Leadhood hidden', () => {
    expect(DEFAULT_LANDING_PROOF.namedOrgIds).toContain(STONE_EXPERT_ORG_ID);
    expect(DEFAULT_LANDING_PROOF.hiddenOrgIds).toContain(VENTAIQ_ORG_ID);
  });

  it('a busy workspace shows up on its own, by industry only', () => {
    const items = pickProof([usage({})], DEFAULT_LANDING_PROOF);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: 'A tiles business', named: false, aiMessages: 1000 });
  });

  it('shows the name only when a super admin turned it on', () => {
    const items = pickProof([usage({ organizationId: STONE_EXPERT_ORG_ID, companyName: 'Stone eXpert' })], DEFAULT_LANDING_PROOF);
    expect(items[0]).toMatchObject({ label: 'Stone eXpert', named: true });
  });

  it('skips workspaces under the bar and hidden ones; busiest first; at most maxShown', () => {
    const settings = parseLandingProofSettings({ maxShown: 2 });
    const items = pickProof(
      [
        usage({ organizationId: ORG_B, aiMessages: 600 }),
        usage({ organizationId: ORG_C, aiMessages: 5000, industry: 'Granite' }),
        usage({ organizationId: STONE_EXPERT_ORG_ID, companyName: 'Stone eXpert', aiMessages: 8000 }),
        usage({ organizationId: VENTAIQ_ORG_ID, aiMessages: 99999 }),
        usage({ organizationId: '99999999-8888-4777-8666-555555555555', aiMessages: 100 }),
      ],
      settings,
    );
    expect(items.map((i) => i.label)).toEqual(['Stone eXpert', 'A granite business']);
  });

  it('anonymous label', () => {
    expect(anonymousLabel('Marble and Granite')).toBe('A marble and granite business');
    expect(anonymousLabel('  Interior   design ')).toBe('An interior design business');
    expect(anonymousLabel(null)).toBe('A business on Leadhood');
  });

  it('checks input and keeps fields left out', () => {
    const s = parseLandingProofSettings({ minChats: 50 });
    expect(s.minChats).toBe(50);
    expect(s.minAiMessages).toBe(DEFAULT_LANDING_PROOF.minAiMessages);
    expect(() => parseLandingProofSettings({ maxShown: 0 })).toThrow(/maxShown/);
    expect(() => parseLandingProofSettings({ namedOrgIds: ['nope'] })).toThrow(/namedOrgIds/);
    expect(loadLandingProofSettings({ maxShown: 'x' })).toEqual(parseLandingProofSettings(null));
  });
});
