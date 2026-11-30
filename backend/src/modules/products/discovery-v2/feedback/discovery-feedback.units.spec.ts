import { validateDiscoveryCase } from '../../../ai-eval/discovery/discovery-golden.js';
import type { DiscoveryV2Result, ResultLot } from '../discovery-v2.types.js';
import {
  applyStep,
  MAX_NEGATIVE,
  planStep,
  type StepPair,
} from './correction-step.util.js';
import {
  appliesWithoutApproval,
  canDecide,
  canGiveFeedback,
  mergeFeedbackSettings,
  resolveFeedbackSettings,
} from './feedback-settings.util.js';
import { buildCase, redact } from './golden-case.util.js';
import { keyMatches, requestKey } from './request-key.util.js';
import {
  isAiMessage,
  isAskedAgain,
  looksLikeRejection,
  otherProductsSent,
} from './signals.util.js';
import { matchSearchesToMessages } from './discovery-feedback.service.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const D = '44444444-4444-4444-8444-444444444444';

const lot = (id: string, name: string): ResultLot => ({
  productId: id,
  name,
  categoryName: null,
  attributes: {},
  price: { amount: 100, currency: 'INR', unit: 'sqft', onRequest: false },
  stock: { inStock: true, quantity: 10, lotsOfVariety: 1 },
  verdict: 'fits_except',
  difference: 'tone differs',
  confidence: 0.6,
  photos: [],
  videos: [],
  description: null,
  promoted: false,
});

const result = (
  lots: ResultLot[],
  answerType: DiscoveryV2Result['answerType'] = 'fits_with_difference',
): DiscoveryV2Result => ({
  engine: 'v2',
  answerType,
  askedFor: 'grey stone 18mm',
  requirement: [],
  lots,
  notStocked: [],
  blockedBy: [],
  relaxations: [],
  question: null,
  guidance: 'old',
  trace: {
    requirement: { constraints: [], searchText: '', askedFor: '', summary: [] },
    stockCheck: { kind: 'none', names: [] },
    filters: [],
    filteredCount: 0,
    candidates: [],
    verdicts: [],
    reranker: null,
    timingsMs: {},
    costUsd: 0,
  },
});

const pair = (
  id: string,
  productId: string,
  polarity: 'positive' | 'negative',
  text: string,
  at = '2026-11-20T10:00:00Z',
  role = 'owner',
): StepPair => ({
  id,
  productId,
  polarity,
  requestKey: requestKey(text),
  requestText: text,
  role,
  at,
});
const g = (t: string) => `guidance:${t}`;

describe('request keys', () => {
  it('drops filler and order, keeps numbers', () => {
    expect(requestKey('Rate of grey stone 18 mm pls')).toBe(
      requestKey('grey stone 18mm ka rate kya hai'),
    );
    expect(requestKey('grey stone 18mm')).not.toBe(
      requestKey('grey stone 20mm'),
    );
  });
  it('near-exact needs 3+ words; numbers must match', () => {
    expect(
      keyMatches(
        requestKey('white polished stone slab'),
        requestKey('white polished stone slabs big'),
      ),
    ).toBe(false);
    expect(
      keyMatches(
        requestKey('white polished large stone slab'),
        requestKey('white polished large stone slab big'),
      ),
    ).toBe(true);
    expect(
      keyMatches(requestKey('white marble'), requestKey('white granite')),
    ).toBe(false);
    expect(
      keyMatches(
        requestKey('white stone slab 18mm'),
        requestKey('white stone slab 20mm'),
      ),
    ).toBe(false);
  });
});

describe('correction step', () => {
  it('a corrected request returns the corrected lot first with its reason', () => {
    const r = result([lot(A, 'Lot A'), lot(B, 'Lot B')]);
    const plan = planStep(requestKey('grey stone 18mm'), [
      pair('p1', B, 'positive', 'grey stone 18 mm'),
    ]);
    const { result: next, outcome } = applyStep(
      r,
      requestKey('grey stone 18mm'),
      plan,
      [],
      (t) => g(t),
    );
    expect(next.lots[0].productId).toBe(B);
    expect(next.lots[0].verdict).toBe('fits');
    expect(next.answerType).toBe('exact_match');
    expect(next.guidance).toBe('guidance:exact_match');
    expect(outcome.lines[0]).toMatch(
      /Lot B shown first: corrected by the owner on 2026-11-20/,
    );
    expect(outcome.pairIds).toEqual(['p1']);
  });

  it('a corrected lot that breaks a stated must-have keeps its difference and stays below lots that fit', () => {
    const fits = {
      ...lot(A, 'Lot A'),
      verdict: 'fits' as const,
      difference: null,
    };
    const r = result([fits, lot(C, 'Lot C')], 'exact_match');
    const plan = planStep(requestKey('grey stone 18mm'), [
      pair('p1', B, 'positive', 'grey stone 18mm'),
    ]);
    const { result: next, outcome } = applyStep(
      r,
      requestKey('grey stone 18mm'),
      plan,
      [lot(B, 'Lot B')],
      g,
      new Map([[B, 'thickness is 20 mm, asked 18 mm']]),
    );
    expect(next.lots.map((l) => l.productId)).toEqual([A, B]);
    expect(next.lots[1]).toMatchObject({
      verdict: 'fits_except',
      difference: 'thickness is 20 mm, asked 18 mm',
    });
    expect(next.answerType).toBe('exact_match');
    expect(outcome.lines[0]).toMatch(/does not meet this request/);
    const alone = applyStep(
      result([], 'nothing_fits'),
      requestKey('grey stone 18mm'),
      plan,
      [lot(B, 'Lot B')],
      g,
      new Map([[B, 'thickness is 20 mm, asked 18 mm']]),
    );
    expect(alone.result.answerType).toBe('fits_with_difference');
  });

  it('inserts a corrected lot the engine did not return, and says when it is gone', () => {
    const r = result([lot(A, 'Lot A')], 'nothing_fits');
    const plan = planStep(requestKey('grey stone 18mm'), [
      pair('p1', C, 'positive', 'grey stone 18mm'),
      pair('p2', D, 'positive', 'grey stone 18mm'),
    ]);
    const { result: next, outcome } = applyStep(
      r,
      requestKey('grey stone 18mm'),
      plan,
      [lot(C, 'Lot C')],
      g,
    );
    expect(next.lots.map((l) => l.productId)).toEqual([C]); // list length stays bounded: the weakest lot makes room
    expect(outcome.inserted).toEqual([C]);
    expect(outcome.missing).toEqual([D]);
    expect(next.answerType).toBe('exact_match');
  });

  it('hard negatives move down, never removed, only for their request pattern', () => {
    const r = result(
      [lot(A, 'Lot A'), lot(B, 'Lot B'), lot(C, 'Lot C')],
      'exact_match',
    );
    const pairs = [pair('n1', A, 'negative', 'grey stone 18mm')];
    const hit = applyStep(
      r,
      requestKey('grey stone 18mm'),
      planStep(requestKey('grey stone 18mm'), pairs),
      [],
      g,
    );
    expect(hit.result.lots.map((l) => l.productId)).toEqual([B, C, A]);
    expect(hit.result.answerType).toBe('exact_match');
    const other = applyStep(
      r,
      requestKey('black stone 18mm'),
      planStep(requestKey('black stone 18mm'), pairs),
      [],
      g,
    );
    expect(other.result).toBe(r);
    expect(other.outcome.changed).toBe(false);
  });

  it('is bounded: at most MAX_NEGATIVE demotions and 2 promotions', () => {
    const ids = Array.from(
      { length: 9 },
      (_, i) => `0000000${i}-0000-4000-8000-000000000000`,
    );
    const pairs = ids.map((id, i) =>
      pair(`n${i}`, id, 'negative', 'grey stone 18mm'),
    );
    const plan = planStep(requestKey('grey stone 18mm'), [
      ...pairs,
      pair('a', A, 'positive', 'grey stone 18mm'),
      pair('b', B, 'positive', 'grey stone 18mm'),
      pair('c', C, 'positive', 'grey stone 18mm'),
    ]);
    expect(plan.negatives.length).toBe(MAX_NEGATIVE);
    expect(plan.positives.length).toBe(2);
  });

  it('the newest decision wins for the same lot', () => {
    const plan = planStep(requestKey('grey stone 18mm'), [
      pair('old', A, 'negative', 'grey stone 18mm', '2026-11-01T00:00:00Z'),
      pair('new', A, 'positive', 'grey stone 18mm', '2026-11-22T00:00:00Z'),
    ]);
    expect(plan.positives.map((p) => p.id)).toEqual(['new']);
    expect(plan.negatives).toEqual([]);
  });

  it('no pairs = the same result object', () => {
    const r = result([lot(A, 'Lot A')]);
    expect(
      applyStep(r, 'x', { positives: [], negatives: [] }, [], g).result,
    ).toBe(r);
  });
});

describe('settings and roles', () => {
  it('defaults: everyone gives, owner and admin apply at once, only owner / admin decide', () => {
    const s = resolveFeedbackSettings(undefined);
    expect(s.enabled).toBe(true);
    expect(canGiveFeedback(s, 'agent')).toBe(true);
    expect(appliesWithoutApproval(s, 'owner')).toBe(true);
    expect(appliesWithoutApproval(s, 'agent')).toBe(false);
    expect(appliesWithoutApproval(s, 'manager')).toBe(false);
    expect(canDecide('manager')).toBe(false);
    expect(canDecide('admin')).toBe(true);
  });
  it('who may give follows the setting', () => {
    const s = resolveFeedbackSettings({ whoMayGive: 'owner_admin' });
    expect(canGiveFeedback(s, 'agent')).toBe(false);
    expect(canGiveFeedback(s, 'manager')).toBe(false);
    expect(canGiveFeedback(s, 'admin')).toBe(true);
    expect(
      canGiveFeedback(
        resolveFeedbackSettings({ whoMayGive: 'managers' }),
        'manager',
      ),
    ).toBe(true);
    expect(canGiveFeedback(s, 'stranger')).toBe(false);
  });
  it('a partial update keeps saved fields and clamps', () => {
    const next = mergeFeedbackSettings(
      { whoMayGive: 'managers', undoSeconds: 60 },
      {
        useCorrections: false,
        undoSeconds: 99999,
        autoApplyRoles: ['owner', 'bogus'],
      },
    );
    expect(next.whoMayGive).toBe('managers');
    expect(next.useCorrections).toBe(false);
    expect(next.undoSeconds).toBe(3600);
    expect(next.autoApplyRoles).toEqual(['owner']);
  });
});

describe('signals (pure)', () => {
  it('rejections, asked again, staff products, AI messages', () => {
    expect(looksLikeRejection('not this one, show something else')).toBe(true);
    expect(looksLikeRejection('ye nahi chahiye')).toBe(true);
    expect(looksLikeRejection('ok send the price')).toBe(false);
    expect(
      isAskedAgain(
        requestKey('grey stone 18mm'),
        requestKey('any grey stone in 18mm'),
      ),
    ).toBe(true);
    expect(otherProductsSent({ productIds: [A, B] }, [A])).toEqual([B]);
    expect(otherProductsSent({}, [A])).toEqual([]);
    expect(isAiMessage('ai', {})).toBe(true);
    expect(isAiMessage('user', { sentBy: 'system_agent' })).toBe(true);
    expect(isAiMessage('user', { sentBy: A })).toBe(false);
  });
});

describe('search → AI message', () => {
  it('each AI message gets the latest search before it, within 15 minutes', () => {
    const t = (m: number) => new Date(Date.UTC(2026, 10, 24, 10, m));
    const map = matchSearchesToMessages(
      [
        { id: 's1', createdAt: t(0) },
        { id: 's2', createdAt: t(1) },
        { id: 's3', createdAt: t(30) },
      ],
      [
        { id: 'm1', createdAt: t(2) },
        { id: 'm2', createdAt: t(10) },
        { id: 'm3', createdAt: t(50) },
      ],
    );
    expect(map.get('m1')?.id).toBe('s2');
    expect(map.has('m2')).toBe(false);
    expect(map.has('m3')).toBe(false);
  });
});

describe('golden case from a correction', () => {
  it('is a valid D6 case, with no phone or e-mail', () => {
    const c = buildCase({
      refId: 'abcdef12-3456-4789-8abc-def012345678',
      askedFor: 'grey stone 18mm',
      query: 'grey stone 18mm',
      context: [
        { who: 'customer', text: 'hi, my number is +91 98765 43210' },
        { who: 'business', text: 'Hello!' },
        { who: 'customer', text: 'grey stone 18mm, mail me at a@b.com' },
      ],
      expected: { kind: 'exact', productIds: [A] },
      terms: [],
      role: 'owner',
      reason: 'wrong lot',
      at: '2026-11-24T00:00:00Z',
    });
    expect(c.id).toBe('fb-abcdef123456');
    expect(c.request.text).toContain('[email]');
    expect(c.context[0].text).toContain('[phone]');
    expect(validateDiscoveryCase(c, new Set([A]))).toEqual([]);
    expect(redact('call 98765 43210')).toBe('call [phone]');
  });
});
