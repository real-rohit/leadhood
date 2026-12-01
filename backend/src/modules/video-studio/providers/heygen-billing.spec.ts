import { heygenBilledSeconds, HeygenVideoProvider } from './heygen.provider.js';
import { HEYGEN_PLATFORM_USD_PER_SECOND, platformGroupLooks } from './heygen-platform.client.js';
import { findModelSpec } from './price-table.js';

describe('HeyGen clip billing', () => {
  it('charges the real length when known, else the estimate (never 0 s)', () => {
    expect(heygenBilledSeconds(12_300, 30)).toBe(13);
    expect(heygenBilledSeconds(null, 18)).toBe(18);
    expect(heygenBilledSeconds(0, 0)).toBe(30);
    expect(heygenBilledSeconds(200, 10)).toBe(1);
  });

  it('uses the highest HeyGen engine price (Avatar V twin, $7.20/min)', () => {
    expect(HEYGEN_PLATFORM_USD_PER_SECOND).toBeCloseTo(0.12, 6);
  });

  it('pre-flight estimate is never 0', () => {
    const p = new HeygenVideoProvider();
    expect(p.estimateUsd('heygen-avatar', 20)).toBeCloseTo(2.4, 4);
    expect(p.estimateUsd()).toBeGreaterThan(0);
  });

  it('an org without its own connection never counts as own key', async () => {
    const mcp: any = { connection: async () => ({ organizationId: 'other', status: 'active', enabled: true }) };
    expect(await new HeygenVideoProvider(mcp).ownKey('org-1')).toBe(false);
    const own: any = { connection: async () => ({ organizationId: 'org-1', status: 'active', enabled: true }) };
    expect(await new HeygenVideoProvider(own).ownKey('org-1')).toBe(true);
  });

  it('Higgsfield Seedance is priced at least at the fal.ai standard rate', () => {
    expect(findModelSpec('higgsfield', 'seedance-2.0')!.usdPerSecond).toBeGreaterThanOrEqual(0.3034);
  });
});

describe('platform private looks', () => {
  it('maps an avatar group answer to the list shape with its group', () => {
    const looks = platformGroupLooks(
      { data: { avatar_list: [{ avatar_id: 'a1', avatar_name: 'Me' }, { avatar_id: 'a2', status: 'pending' }, {}] } },
      'g1',
    );
    expect(looks).toEqual([
      { id: 'a1', avatar_id: 'a1', name: 'Me', group_id: 'g1', preview_image_url: null, status: 'completed' },
      { id: 'a2', avatar_id: 'a2', name: null, group_id: 'g1', preview_image_url: null, status: 'pending' },
    ]);
  });
});
