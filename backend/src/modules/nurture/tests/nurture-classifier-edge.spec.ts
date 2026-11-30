import { cleanGeminiSchema } from '../../ai/providers/gemini.provider.js';
import {
  formatMessageForClassifier,
  normalizeClassificationSlug,
  normalizeConfidence,
  normalizeIntentSlugs,
  normalizeNurtureSummary,
  shouldRunNurtureClassify,
  normalizeIntentEntries,
  rotateIntentIds,
  expireIntents,
} from '../utils/classification-result.util.js';
import { NURTURE_CLASSIFICATION_JSON_SCHEMA } from '../services/nurture-classifier.service.js';

describe('cleanGeminiSchema nullable unions', () => {
  it('converts type:["string","null"] to string + nullable', () => {
    expect(cleanGeminiSchema({ type: ['string', 'null'] })).toEqual({
      type: 'string',
      nullable: true,
    });
  });

  it('fixes nested nullables in object schemas', () => {
    const cleaned = cleanGeminiSchema({
      type: 'object',
      properties: {
        segmentSlug: { type: ['string', 'null'] },
        engagementStatusSlug: { type: ['string', 'null'] },
      },
    });
    expect(cleaned.properties.segmentSlug).toEqual({
      type: 'string',
      nullable: true,
    });
    expect(cleaned.properties.engagementStatusSlug).toEqual({
      type: 'string',
      nullable: true,
    });
  });

  it('leaves already-correct nurture schema intact', () => {
    const cleaned = cleanGeminiSchema(NURTURE_CLASSIFICATION_JSON_SCHEMA);
    expect(cleaned.properties.segmentSlug).toEqual({
      type: 'string',
      nullable: true,
    });
    expect(cleaned.properties.intents.type).toBe('array');
    expect(cleaned.required).toEqual([
      'segmentConfidence',
      'segmentEvidence',
      'intents',
      'engagementConfidence',
      'nurtureSummary',
    ]);
  });
});

describe('classification result normalizers', () => {
  it('drops null/None/empty slugs and lowercases', () => {
    expect(normalizeClassificationSlug('Home_Buyer')).toBe('home_buyer');
    expect(normalizeClassificationSlug('null')).toBeNull();
    expect(normalizeClassificationSlug('NONE')).toBeNull();
    expect(normalizeClassificationSlug('  ')).toBeNull();
    expect(normalizeClassificationSlug(null)).toBeNull();
  });

  it('normalizes intent arrays safely', () => {
    expect(normalizeIntentSlugs(null)).toEqual([]);
    expect(normalizeIntentSlugs('price')).toEqual([]);
    expect(normalizeIntentSlugs(['Price_Enquiry', 'null', ''])).toEqual([
      'price_enquiry',
    ]);
  });

  it('normalizes confidence including 0-100 scale', () => {
    expect(normalizeConfidence(0.8)).toBe(0.8);
    expect(normalizeConfidence(80)).toBe(0.8);
    expect(normalizeConfidence('nope')).toBe(0);
    expect(normalizeConfidence(-1)).toBe(0);
  });

  it('fills nurture summary with clipped strings', () => {
    expect(normalizeNurtureSummary(null)).toEqual({
      who: '',
      wants: '',
      stuck: '',
      last_topic: '',
    });
    expect(
      normalizeNurtureSummary({
        who: 'Home Buyer',
        wants: 'pricing',
        stuck: 'waiting',
        lastTopic: 'white marble',
      }),
    ).toEqual({
      who: 'Home Buyer',
      wants: 'pricing',
      stuck: 'waiting',
      last_topic: 'white marble',
    });
  });

  it('formats classifier lines and truncates', () => {
    const line = formatMessageForClassifier('customer', '  hello   world  ', 5);
    expect(line).toBe('CUSTOMER: hello');
  });

  it('normalizes intent entries: objects with confidence, the old string form, dedupe', () => {
    expect(normalizeIntentEntries([{ slug: 'Price_Enquiry', confidence: 0.7 }, 'Visit', { slug: 'price_enquiry', confidence: 0.9 }, 'null'])).toEqual([
      { slug: 'price_enquiry', confidence: 0.7 },
      { slug: 'visit', confidence: 1 },
    ]);
    expect(normalizeIntentEntries(null)).toEqual([]);
  });

  describe('shouldRunNurtureClassify (first N, then every K)', () => {
    const base = { segmentId: null, segmentSource: null, firstMessages: 3, recheckEvery: 5, reason: 'inbound' as const };
    it('runs on each of the first N customer messages, then every K', () => {
      expect(shouldRunNurtureClassify({ ...base, customerMsgCount: 1, lastRunMsgCount: undefined }).run).toBe(true);
      expect(shouldRunNurtureClassify({ ...base, customerMsgCount: 2, lastRunMsgCount: 1 }).run).toBe(true);
      expect(shouldRunNurtureClassify({ ...base, customerMsgCount: 3, lastRunMsgCount: 2 }).run).toBe(true);
      expect(shouldRunNurtureClassify({ ...base, customerMsgCount: 4, lastRunMsgCount: 3 }).run).toBe(false);
      expect(shouldRunNurtureClassify({ ...base, customerMsgCount: 8, lastRunMsgCount: 3 }).run).toBe(true);
    });
    it('the summary job after the inline inbound run sees the same count and does not run again (first N)', () => {
      expect(shouldRunNurtureClassify({ ...base, customerMsgCount: 2, lastRunMsgCount: 2 }).run).toBe(false);
      expect(shouldRunNurtureClassify({ ...base, customerMsgCount: 2, lastRunMsgCount: 2, reason: 'summary' }).run).toBe(false);
    });
    it('a typed lead re-checks every K; a staff-set type every max(2K, 8)', () => {
      const typed = { ...base, segmentId: 'seg', segmentSource: 'ai' };
      expect(shouldRunNurtureClassify({ ...typed, customerMsgCount: 7, lastRunMsgCount: 3 }).run).toBe(false);
      expect(shouldRunNurtureClassify({ ...typed, customerMsgCount: 8, lastRunMsgCount: 3 }).run).toBe(true);
      const locked = { ...typed, segmentSource: 'human' };
      expect(shouldRunNurtureClassify({ ...locked, customerMsgCount: 12, lastRunMsgCount: 3 }).run).toBe(false);
      expect(shouldRunNurtureClassify({ ...locked, customerMsgCount: 13, lastRunMsgCount: 3 }).run).toBe(true);
    });
    it('facts / staff_edit / labels / replay / force always run; summary obeys K; zero messages never', () => {
      const typed = { ...base, segmentId: 'seg', segmentSource: 'ai', customerMsgCount: 4, lastRunMsgCount: 3 };
      for (const reason of ['facts', 'staff_edit', 'labels', 'replay', 'force'] as const) {
        expect(shouldRunNurtureClassify({ ...typed, reason }).run).toBe(true);
      }
      expect(shouldRunNurtureClassify({ ...typed, reason: 'summary' }).run).toBe(false);
      expect(shouldRunNurtureClassify({ ...typed, reason: 'summary', customerMsgCount: 9 }).run).toBe(true);
      expect(shouldRunNurtureClassify({ ...typed, force: true }).run).toBe(true);
      expect(shouldRunNurtureClassify({ ...base, customerMsgCount: 0, lastRunMsgCount: undefined }).run).toBe(false);
    });
  });

  it('rotates intents newest last, re-detection moves to the end, capped at 20', () => {
    expect(rotateIntentIds(['a', 'b', 'c'], ['b', 'd'])).toEqual(['a', 'c', 'b', 'd']);
    const many = Array.from({ length: 20 }, (_, i) => `i${i}`);
    const out = rotateIntentIds(many, ['new']);
    expect(out).toHaveLength(20);
    expect(out[0]).toBe('i1');
    expect(out[19]).toBe('new');
  });

  it('expires intents not seen for 90 days; unknown ids get now; re-detection refreshes', () => {
    const now = new Date('2026-11-02T00:00:00Z');
    const old = new Date(now.getTime() - 91 * 86_400_000).toISOString();
    const fresh = new Date(now.getTime() - 10 * 86_400_000).toISOString();
    const r = expireIntents(['a', 'b', 'c'], { a: old, b: fresh }, now);
    expect(r.ids).toEqual(['b', 'c']);
    expect(r.seenAt).toEqual({ b: fresh, c: now.toISOString() });
    const refreshed = expireIntents(['a'], { a: now.toISOString() }, now);
    expect(refreshed.ids).toEqual(['a']);
  });
});
