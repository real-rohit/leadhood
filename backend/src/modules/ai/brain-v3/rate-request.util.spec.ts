import { resolveUnitSettings } from '../../products/units/length-units.util.js';
import { buildBrainTools } from './brain-v3-tools.js';
import { findUnbackedStockClaims } from './hard-limit-checks.util.js';
import {
  decideHandover,
  decideTurnHandover,
  rateRequestFromInput,
  rateRequestsOf,
  rateTaskTitle,
  resolveRateSettings,
  shapeSearchResult,
  teamRatesBlock,
} from './rate-request.util.js';

const ON = resolveRateSettings(undefined);
const RANGES = resolveRateSettings({ showRanges: true });
const OFF = resolveRateSettings({ enabled: false });
const STONE_UNITS = resolveUnitSettings({ thickness: { defaultUnit: 'mm', smallBelow: 5, smallUnit: 'cm' } });
const NO_UNITS = resolveUnitSettings(undefined);

const lot = (id: string, basePrice: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Lot ${id}`,
  categoryName: 'Family A',
  basePrice,
  unit: 'sq ft',
  currency: 'INR',
  description: 'Finish: Polished\nThickness: 2',
  ...extra,
});

describe('F4 rate on request', () => {
  it('defaults: on, no ranges, no group', () => {
    expect(ON).toEqual({ enabled: true, showRanges: false, groupId: null });
    expect(resolveRateSettings({ groupId: 'not-a-uuid' }).groupId).toBeNull();
  });

  it('search result: thickness gets its unit, a price-on-request lot gets the plain rule', () => {
    const { content, onRequestIds } = shapeSearchResult(
      { products: [lot('a', 'Price on Request'), lot('b', '190')], categories: [{ name: 'Family A', priceRange: '₹150 to ₹400' }] },
      { rates: ON, units: STONE_UNITS },
    );
    expect(onRequestIds).toEqual(['a']);
    expect(content.products[0].description).toContain('Thickness: 2 cm (20 mm)');
    expect(content.priceOnRequestNote).toMatch(/request_rate/);
    expect(content.priceOnRequestNote).toMatch(/Never give a figure or a range/);
    // Ranges off: the category range never sits next to an on-request lot.
    expect(content.categories[0].priceRange).toBeUndefined();
    expect(content.products[0].familyRateRange).toBeUndefined();
  });

  it('ranges on: the family range from the business data, marked as other lots', () => {
    const { content } = shapeSearchResult(
      { products: [lot('a', 'Price on Request'), lot('b', '190'), lot('c', '320')] },
      { rates: RANGES, units: STONE_UNITS },
    );
    expect(content.products[0].familyRateRange).toMatch(/^INR 190 to 320 per sq ft \(other lots/);
    expect(content.priceOnRequestNote).toMatch(/familyRateRange/);
  });

  it('no unit setting: the value is said as stored, never guessed', () => {
    const { content } = shapeSearchResult({ products: [lot('a', '190')] }, { rates: ON, units: NO_UNITS });
    expect(content.products[0].description).toContain('Thickness: 2 (unit not stated)');
    expect(content.priceOnRequestNote).toBeUndefined();
  });

  it('the stock check accepts "20 mm available" for a stored "Thickness: 2" (default cm)', () => {
    const { content } = shapeSearchResult({ products: [lot('a', '190')] }, { rates: ON, units: resolveUnitSettings({ thickness: { defaultUnit: 'cm' } }) });
    const tool = [JSON.stringify(content)];
    expect(findUnbackedStockClaims('Yes, 20 mm is available in this lot.', tool)).toEqual([]);
    expect(findUnbackedStockClaims('Haan, 20 mm available hai.', tool)).toEqual([]);
    expect(findUnbackedStockClaims('हाँ, 20 mm उपलब्ध है।', tool)).toEqual([]);
    expect(findUnbackedStockClaims('Yes, 18 mm is available.', tool)).toEqual(['18 mm']);
  });

  it('a rate-only hand-over becomes a rate request; real reasons still hand over', () => {
    const base = { settingsEnabled: true, draftHandover: true, escalation: false, offerHandOver: false, rateRequested: true, safeBlockedChecks: [], onRequestInPlay: true };
    expect(decideHandover(base)).toMatchObject({ handover: false, rateRequest: true });
    expect(decideHandover({ ...base, escalation: true })).toMatchObject({ handover: true });
    expect(decideHandover({ ...base, offerHandOver: true })).toMatchObject({ handover: true });
    // Flag off: today's behaviour.
    expect(decideHandover({ ...base, settingsEnabled: false })).toMatchObject({ handover: true, rateRequest: false });
    // Safe form for an amount on an on-request lot → rate request; any other blocked check → person.
    expect(decideHandover({ ...base, draftHandover: true, rateRequested: false, safeBlockedChecks: ['ungrounded_money'] })).toMatchObject({ handover: false, rateRequest: true });
    expect(decideHandover({ ...base, safeBlockedChecks: ['ungrounded_money', 'delivery_promise'] })).toMatchObject({ handover: true });
    expect(decideHandover({ ...base, rateRequested: false, onRequestInPlay: false, safeBlockedChecks: ['ungrounded_money'] })).toMatchObject({ handover: true });
    // No rate asked and the model handed over for something else → hand over.
    expect(decideHandover({ ...base, rateRequested: false, onRequestInPlay: true })).toMatchObject({ handover: true, rateRequest: false });
  });

  it('a blocked turn always goes to a person', () => {
    const effects = { escalation: null, offers: [], rateRequests: [], onRequestIds: ['a'], productsById: new Map([['a', { name: 'Lot a' }]]) };
    expect(decideTurnHandover({ outcome: 'blocked', draft: { handover: false } }, effects, ON).handover).toBe(true);
    expect(rateRequestsOf(effects)).toEqual([{ productIds: ['a'], productNames: ['Lot a'], quantity: '', city: '', use: '', note: '' }]);
  });

  it('request_rate input: only this turn\'s lots; the task title in English', () => {
    const byId = new Map([['a', { name: 'Sofa Model Lisbon' }]]);
    const r = rateRequestFromInput({ productIds: ['a', 'zzz'], quantity: '3 seater x 2', city: 'Pune', use: 'living room', note: '' }, byId)!;
    expect(r.productIds).toEqual(['a']);
    expect(rateTaskTitle(r)).toBe('Rate needed: Sofa Model Lisbon, 3 seater x 2, Pune');
    expect(rateRequestFromInput({ productIds: ['zzz'] }, byId)).toBeNull();
  });

  it('a rate the team wrote on the task becomes a source block', () => {
    const block = teamRatesBlock([
      { title: 'Rate needed: Lot a, 2500 sq ft, Cuttack', remarks: '₹245 per sq ft ex-factory', at: '2026-11-25T10:00:00Z' },
      { title: 'Rate needed: Lot b', remarks: 'will check', at: '2026-11-25T10:00:00Z' },
    ]);
    expect(block).toContain('Lot a, 2500 sq ft, Cuttack: ₹245 per sq ft ex-factory (team, 2026-11-25)');
    expect(block).not.toContain('Lot b');
    expect(teamRatesBlock([])).toBe('');
  });

  it('request_rate is offered only when the setting is on (flag off = no tool)', () => {
    const config: any = { handbook: [], briefing: 'x', examples: [], hardPolicySummary: '' };
    const names = (on: boolean) =>
      buildBrainTools({ config, draftProforma: false, catalogCards: false, marketing: false, categories: [], colors: [], rateRequests: on }).map((t) => t.name);
    expect(names(true)).toContain('request_rate');
    expect(names(false)).not.toContain('request_rate');
    const send = buildBrainTools({ config, draftProforma: false, catalogCards: false, marketing: false, categories: [], colors: [], rateRequests: true }).find((t) => t.name === 'send_reply')!;
    expect(JSON.stringify(send.input_schema)).toMatch(/A rate on request/);
    expect(OFF.enabled).toBe(false);
  });
});
