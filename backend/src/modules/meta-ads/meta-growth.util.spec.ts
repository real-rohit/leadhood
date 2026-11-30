import { readAudienceSettings, sha256 } from './meta-audiences.rules.js';
import { metaPhoneDigits } from './meta-signals.util.js';
import { cplWarnings, readCplSettings } from './meta-cpl-alerts.service.js';
import { catalogItem } from './meta-catalog.service.js';
import { formAnswerLabel, formQuestionKey, metaFormAnswersToFacts } from '../leads/utils/lead-qualification.util.js';
import { cleanUsername } from '../social/growth/social-competitors.service.js';

describe('Meta growth helpers', () => {
  it('normalises phones the way Meta hashes them', () => {
    // Audiences use the one Meta phone rule of M0 (meta-signals.util.ts) since package M2.
    expect(metaPhoneDigits('+91 98251 00020')).toBe('919825100020');
    expect(metaPhoneDigits('9825100020')).toBe('919825100020');
    expect(metaPhoneDigits('09825100020')).toBe('919825100020');
    expect(metaPhoneDigits('12345')).toBeNull();
    expect(sha256('919825100020')).toHaveLength(64);
    expect(readAudienceSettings({ lookalikeRatio: 0.07 }).lookalikeRatio).toBe(0.07);
    expect(readAudienceSettings({ lookalikeRatio: 0.2 }).lookalikeRatio).toBe(0.01);
  });

  it('warns only for active ads over the limit after the minimum spend', () => {
    const s = readCplSettings({ enabled: true, maxCostPerLead: 300, minSpend: 500 });
    const rows = [
      { objectId: '1', objectName: 'A', spend: 3000, leads: 5, cpl: 600, funnel: { qualified: 1, costPerQualified: 3000 } },
      { objectId: '2', objectName: 'B', spend: 3000, leads: 20, cpl: 150, funnel: { qualified: 5, costPerQualified: 600 } },
      { objectId: '3', objectName: 'C', spend: 900, leads: 0, cpl: null, funnel: { qualified: 0, costPerQualified: null } },
      { objectId: '4', objectName: 'D', spend: 400, leads: 0, cpl: null, funnel: { qualified: 0, costPerQualified: null } },
      { objectId: '5', objectName: 'E', spend: 5000, leads: 1, cpl: 5000, funnel: { qualified: 0, costPerQualified: null } },
    ];
    const w = cplWarnings(rows, s, new Set(['1', '2', '3', '4']));
    expect(w.map((x) => [x.adId, x.reason])).toEqual([
      ['1', 'cpl'],
      ['3', 'no_leads'],
    ]);
  });

  it('builds catalog items only with a photo and a price', () => {
    const p = { id: 'p1', name: 'Alaska Granite', description: null, basePrice: '110', currency: 'INR' };
    expect(catalogItem(p, null, 'https://x', 'SRS')).toBeNull();
    expect(catalogItem({ ...p, basePrice: '0' }, 'https://img', 'https://x', 'SRS')).toBeNull();
    expect(catalogItem(p, 'https://img', 'https://x', 'SRS')).toMatchObject({ price: '110.00 INR', description: 'Alaska Granite' });
  });

  it('uses the owner form mapping before the automatic match', () => {
    const q = 'approximate_square_feet_requirement?';
    expect(formQuestionKey(q)).toBe('quantity_sqft');
    expect(formQuestionKey(q, { [q]: { field: 'ignore' } })).toBeNull();
    expect(formAnswerLabel(q, 'more_than_5000_sq.ft', { [q]: { answers: { 'more_than_5000_sq.ft': 'Above 5000 sqft' } } })).toBe('Above 5000 sqft');
    expect(
      metaFormAnswersToFacts([{ name: 'city', values: ['Surat'] }, { name: q, values: ['below_2000_sq.ft'] }], { city: { field: 'ignore' } }),
    ).toEqual({ quantity_sqft: 'below 2000 sq.ft' });
  });

  it('cleans Instagram usernames', () => {
    expect(cleanUsername('https://www.instagram.com/stone.world/')).toBe('stone.world');
    expect(cleanUsername('@Marble_House')).toBe('marble_house');
    expect(cleanUsername('not a name!')).toBeNull();
  });
});
