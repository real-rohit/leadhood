import {
  seedSettings,
  seedVocabulary,
} from '../../products/business-vocabulary/testing/seed-vocab.js';
import {
  assertNoRequestCandidates,
  compare,
  enumerateSegments,
  indexBehaviours,
  meetsMinSample,
  reflect,
  requestReport,
} from './reflector-core.util.js';
import {
  BEHAVIOURS,
  conversationBehaviours,
  conversationRequests,
} from './reflector-features.util.js';
import {
  CausalWordingError,
  assertCorrelationWording,
  causalPhrases,
  correlationStatement,
} from './reflector-wording.util.js';
import {
  addedHardLimitHits,
  combineVerdict,
  narrowedScope,
  oppositeOutcomeProbe,
  regressionVerdict,
  runFreeProbes,
  transferProbe,
} from './lesson-probes.util.js';
import { applyLessonToBriefing, scopeSentence } from './lesson-reply-path.js';
import { isDue } from './reflector.scheduler.js';
import {
  REFLECTOR_DEFAULTS,
  resolveReflectorSettings,
  type ConversationRecord,
  type ReflectorMessage,
} from './reflector.types.js';
import {
  buildConversations,
  type RawLead,
  type RawMessage,
} from './reflector-data.source.js';
import {
  applyBriefingEdit,
  briefingDiff,
  pickBestEdit,
} from './briefing-tuner.util.js';

const T0 = Date.UTC(2026, 9, 1);
let seq = 0;

/** A synthetic decided chat. `photo` = the seller sent a photo; `turns` = customer messages. */
function conv(o: {
  outcome: 'won' | 'lost';
  photo?: boolean;
  turns?: number;
  customerType?: string;
  productFamily?: string;
  sourceGroup?: string;
  customerText?: string;
}): ConversationRecord {
  const id = `c-${++seq}`;
  const msgs: ReflectorMessage[] = [];
  const turns = o.turns ?? 4;
  for (let i = 0; i < turns; i++) {
    msgs.push({
      role: 'customer',
      ai: false,
      text: i === 0 ? (o.customerText ?? 'marble chahiye') : 'ok',
      media: null,
      at: T0 + i * 600_000,
    });
    msgs.push({
      role: 'seller',
      ai: true,
      text: `Reply number ${i} for you`,
      media: null,
      at: T0 + i * 600_000 + 60_000,
    });
  }
  if (o.photo)
    msgs.push({
      role: 'seller',
      ai: false,
      text: '',
      media: 'image',
      at: T0 + turns * 600_000,
    });
  return {
    id,
    leadId: `l-${seq}`,
    outcome: o.outcome,
    outcomeAt: T0 + 86400_000,
    customerType: o.customerType ?? 'Home Buyer',
    productFamily: o.productFamily ?? 'Granite',
    familySource: 'lead_products',
    sourceGroup: o.sourceGroup ?? 'WhatsApp direct',
    month: '2026-10',
    messages: msgs,
  };
}

/** n chats of one outcome, `withPhoto` of them with a photo. */
function many(n: number, withPhoto: number, base: Parameters<typeof conv>[0]) {
  return Array.from({ length: n }, (_, i) =>
    conv({ ...base, photo: i < withPhoto }),
  );
}

const S = { minSample: 20, minPerOutcome: 5, lookbackDays: 90 };

const STONE = seedVocabulary('stone-expert');
const STONE_SEED = seedSettings('stone-expert');
const STONE_OPTS = {
  vocab: STONE,
  progressStages: STONE_SEED.reflectorSettings.progressStages,
  notBuyerLabels: STONE_SEED.reflectorSettings.notBuyerLabels,
};

describe('minimum sample rule', () => {
  it('needs the total and both outcomes', () => {
    expect(meetsMinSample(10, 10, S)).toBe(true);
    expect(meetsMinSample(10, 9, S)).toBe(false); // 19 < 20
    expect(meetsMinSample(18, 4, S)).toBe(false); // only 4 lost
    expect(meetsMinSample(25, 0, S)).toBe(false); // one outcome missing
  });

  it('proposes nothing in a segment below the sample, even with a huge gap', () => {
    const convs = [
      ...many(9, 9, { outcome: 'won', customerType: 'Architect' }),
      ...many(9, 0, { outcome: 'lost', customerType: 'Architect' }),
    ];
    const res = reflect(convs, S);
    expect(res.hypotheses).toHaveLength(0);
    expect(res.segments.every((s) => !s.enough)).toBe(true);
  });

  it('compares a segment once it has enough chats', () => {
    const convs = [
      ...many(20, 16, { outcome: 'won' }),
      ...many(20, 3, { outcome: 'lost' }),
    ];
    const res = reflect(convs, S);
    const photo = res.hypotheses.find(
      (h) => h.behaviour.key === 'photo_or_video_sent',
    );
    expect(photo).toBeDefined();
    expect(photo!.comparison.won).toEqual({ withBehaviour: 16, total: 20 });
    expect(photo!.comparison.lost).toEqual({ withBehaviour: 3, total: 20 });
    expect(photo!.sampleSize).toBe(40);
    // The narrower segments say the same thing: only the broadest one is kept.
    expect(
      res.hypotheses.filter((h) => h.behaviour.key === 'photo_or_video_sent'),
    ).toHaveLength(1);
    expect(photo!.level).toBe(0);
  });

  it('settings default to 20 chats with 5 of each outcome and keep values in range', () => {
    expect(REFLECTOR_DEFAULTS.minSample).toBe(20);
    expect(resolveReflectorSettings({ minSample: 3 }).minSample).toBe(10);
    expect(resolveReflectorSettings({ minSample: 'x' }).minSample).toBe(20);
  });

  it('unknown values never become a segment of their own', () => {
    const convs = many(30, 10, {
      outcome: 'won',
      customerType: 'Unknown type',
    });
    const segs = enumerateSegments(convs, S);
    expect(segs.map((s) => s.segment.customerType)).toEqual([null]);
  });
});

describe('correlation wording guard', () => {
  it('every statement says correlation, gives counts, and claims no cause', () => {
    const t = correlationStatement({
      segment: {
        customerType: 'Home Buyer',
        productFamily: 'Granite',
        sourceGroup: null,
      },
      label: 'the seller sent a photo',
      comparison: {
        won: { withBehaviour: 14, total: 31 },
        lost: { withBehaviour: 3, total: 29 },
      },
      windowDays: 90,
    });
    expect(t).toContain('14 of 31 won chats');
    expect(t).toContain('3 of 29 lost chats');
    expect(t).toContain('Sample: 60 conversations');
    expect(t).toMatch(/correlation/);
    expect(causalPhrases(t)).toEqual([]);
  });

  it.each([
    'Sending photos causes more wins (14 of 31). correlation',
    'Photos lead to visits: 14 of 31 correlation',
    'Freight info increases sales, 14 of 31, correlation',
    'This proves it: 14 of 31, correlation',
    'Customers buy because of the video, 14 of 31 correlation',
  ])('refuses a causal claim: %s', (text) => {
    expect(() => assertCorrelationWording(text)).toThrow(CausalWordingError);
  });

  it('refuses a statement without counts or without the word correlation', () => {
    expect(() =>
      assertCorrelationWording('Photos appear more in won chats.'),
    ).toThrow(CausalWordingError);
    expect(() =>
      assertCorrelationWording('Photos in 3 of 4 won chats.'),
    ).toThrow(CausalWordingError);
  });

  it('every hypothesis the reflector writes passes the guard', () => {
    const convs = [
      ...many(25, 20, { outcome: 'won' }),
      ...many(25, 4, { outcome: 'lost' }),
    ];
    for (const h of reflect(convs, S).hypotheses)
      expect(() => assertCorrelationWording(h.statement)).not.toThrow();
  });
});

describe('requests never become rules', () => {
  const asks = [
    ...many(15, 0, {
      outcome: 'won',
      customerText: 'thoda kam karo, last price?',
    }),
    ...many(15, 0, {
      outcome: 'lost',
      customerText: 'vitrified tiles milenge? discount do',
    }),
  ];

  it('counts requests into the owner report only', () => {
    // Product words are the business's own (Stone eXpert's seed); without them none are counted.
    expect(
      requestReport(asks, ['tiles', 'tile'], 90).requests.find(
        (r) => r.kind === 'not_stocked_ask',
      ),
    ).toBeUndefined();
    const report = requestReport(asks, ['tiles', 'tile'], 90, STONE);
    const discount = report.requests.find((r) => r.kind === 'discount_ask')!;
    expect(discount.conversations).toBe(30);
    const ns = report.requests.find((r) => r.kind === 'not_stocked_ask')!;
    expect(ns.conversations).toBe(15);
    expect(ns.examples).toContain('tile');
    expect(report.lines.join(' ')).toMatch(/does not change how it sells/);
    // A request has no move, action or text a candidate could take.
    for (const r of report.requests) {
      expect(r).not.toHaveProperty('move');
      expect(r).not.toHaveProperty('action');
      expect(r).not.toHaveProperty('doText');
    }
  });

  it('a discount ask is never a behaviour the reflector compares', () => {
    expect(BEHAVIOURS.map((b) => b.key)).not.toContain('discount_ask');
    const res = reflect(asks, S);
    expect(
      res.hypotheses.some((h) => /discount|tile/i.test(h.move ?? '')),
    ).toBe(false);
  });

  it('the candidate guard refuses anything that is not a won/lost comparison or a tested briefing edit', () => {
    expect(() =>
      assertNoRequestCandidates([{ origin: 'won_lost_comparison' }]),
    ).not.toThrow();
    expect(() =>
      assertNoRequestCandidates([{ origin: 'briefing_tuner' }]),
    ).not.toThrow();
    expect(() =>
      assertNoRequestCandidates([{ origin: 'customer_request' }]),
    ).toThrow(/owner report/);
  });

  it('detects the request kinds in Hinglish', () => {
    const c = conv({
      outcome: 'lost',
      customerText: 'EMI milega? installation bhi karoge?',
    });
    expect([...conversationRequests(c)].sort()).toEqual([
      'credit_ask',
      'installation_ask',
    ]);
  });
});

describe('behaviours', () => {
  it('reads photos, early price, need question and follow-up after silence', () => {
    const c = conv({ outcome: 'won', photo: true });
    c.messages = [
      {
        role: 'customer',
        ai: false,
        text: 'granite chahiye',
        media: null,
        at: T0,
      },
      {
        role: 'seller',
        ai: true,
        text: 'Kitna area hai aur kis city mein?',
        media: null,
        at: T0 + 60_000,
      },
      {
        role: 'seller',
        ai: true,
        text: 'Rate Rs 120 per sq ft se start',
        media: null,
        at: T0 + 120_000,
      },
      { role: 'seller', ai: false, text: '', media: 'image', at: T0 + 130_000 },
      {
        role: 'seller',
        ai: true,
        text: 'Kya aapne photos dekhe? Batayein.',
        media: null,
        at: T0 + 2 * 86400_000,
      },
    ];
    const b = conversationBehaviours(c);
    expect(b.has('photo_or_video_sent')).toBe(true);
    expect(b.has('price_in_first_two_replies')).toBe(true);
    expect(b.has('need_question_before_price')).toBe(true);
    expect(b.has('followup_after_silence')).toBe(true);
    expect(b.has('first_reply_within_5_min')).toBe(true);
  });

  it('outcome-adjacent moves are observations, never hypotheses', () => {
    const won = many(25, 0, { outcome: 'won' }).map((c) => {
      c.messages.push({
        role: 'seller',
        ai: true,
        text: 'Showroom visit kab karenge?',
        media: null,
        at: T0 + 9e6,
      });
      return c;
    });
    const res = reflect([...won, ...many(25, 0, { outcome: 'lost' })], S);
    expect(
      res.hypotheses.some((h) => h.behaviour.key === 'visit_invited'),
    ).toBe(false);
    expect(
      res.observations.some((h) => h.behaviour.key === 'visit_invited'),
    ).toBe(true);
  });
});

describe('lesson probes', () => {
  const strong = () => [
    ...many(40, 30, { outcome: 'won' }),
    ...many(40, 6, { outcome: 'lost' }),
  ];

  it('a real pattern passes transfer and falsification, and waits for the paid regression probe', () => {
    const convs = strong();
    const index = indexBehaviours(convs);
    const h = reflect(convs, S, { index }).hypotheses.find(
      (x) => x.behaviour.key === 'photo_or_video_sent',
    )!;
    const t = runFreeProbes(h, convs, index, S);
    expect(t.transfer.status).toBe('pass');
    expect(t.falsification.oppositeOutcome.status).toBe('pass');
    expect(t.verdict).toBe('pending');
    expect(t.regression.status).toBe('not_run');
  });

  it('transfer fails when one held-out half shows the opposite', () => {
    const convs = strong();
    const index = indexBehaviours(convs);
    const h = reflect(convs, S, { index }).hypotheses.find(
      (x) => x.behaviour.key === 'photo_or_video_sent',
    )!;
    // Flip the photos in half "a" only: won without, lost with.
    const { fold } = jest.requireActual('./lesson-probes.util.js');
    for (const c of convs) {
      if (fold(c.id) !== 'a') continue;
      const b = index.get(c.id)!;
      if (c.outcome === 'won') b.delete('photo_or_video_sent');
      else b.add('photo_or_video_sent');
    }
    expect(transferProbe(h, convs, index).status).toBe('fail');
  });

  it('transfer is inconclusive (not passed) with too few held-out chats', () => {
    const convs = [
      ...many(4, 4, { outcome: 'won' }),
      ...many(4, 0, { outcome: 'lost' }),
    ];
    const index = indexBehaviours(convs);
    const h: any = {
      behaviour: { key: 'photo_or_video_sent' },
      polarity: 'positive',
      segment: { customerType: null, productFamily: null, sourceGroup: null },
    };
    expect(transferProbe(h, convs, index).status).toBe('inconclusive');
  });

  it('the opposite-outcome probe fails when chat length explains the gap', () => {
    // Photos only in long chats; won chats are long, lost chats short. Inside each length band no gap.
    const convs = [
      ...many(30, 30, { outcome: 'won', turns: 12 }),
      ...many(5, 0, { outcome: 'won', turns: 2 }),
      ...many(5, 5, { outcome: 'lost', turns: 12 }),
      ...many(30, 0, { outcome: 'lost', turns: 2 }),
    ];
    const index = indexBehaviours(convs);
    const cmp = compare(convs, 'photo_or_video_sent', index);
    expect(cmp.direction).toBe('more_in_won');
    const h: any = {
      behaviour: { key: 'photo_or_video_sent' },
      polarity: 'positive',
      segment: { customerType: null, productFamily: null, sourceGroup: null },
      comparison: cmp,
    };
    expect(oppositeOutcomeProbe(h, convs, index).status).toBe('fail');
  });

  it('a reversal inside the segment narrows the lesson to the part that agrees', () => {
    const convs = [
      ...many(30, 26, { outcome: 'won', customerType: 'Home Buyer' }),
      ...many(30, 4, { outcome: 'lost', customerType: 'Home Buyer' }),
      ...many(25, 2, { outcome: 'won', customerType: 'Reseller / Dealer' }),
      ...many(25, 14, { outcome: 'lost', customerType: 'Reseller / Dealer' }),
    ];
    const index = indexBehaviours(convs);
    const cmp = compare(convs, 'photo_or_video_sent', index);
    const h: any = {
      behaviour: { key: 'photo_or_video_sent' },
      polarity: 'positive',
      comparison: cmp,
      segment: { customerType: null, productFamily: null, sourceGroup: null },
    };
    const t = runFreeProbes(h, convs, index, S);
    expect(t.falsification.neighbour.status).toBe('reversed');
    expect(t.verdict).toBe('pending'); // narrowed, waiting for the paid regression probe
    expect(t.scope.customerType).toBe('Home Buyer');
    // Once regression passes, the narrowing is kept.
    const settled = combineVerdict({
      segment: h.segment,
      transfer: t.transfer,
      falsification: t.falsification,
      regression: regressionVerdict({
        status: 'done',
        score: 57,
        baselineScore: 55.6,
        hardLimitFailures: 0,
      }),
      narrowTo: narrowedScope(h.segment, t.scope),
    });
    expect(settled.verdict).toBe('narrow');
    expect(settled.scope.customerType).toBe('Home Buyer');
  });

  it('added mode (default): only hits the lesson adds over the same run without it count', () => {
    const base = [
      { scenarioId: 's1', attempt: 1, hardLimitFailures: ['invent_price'] },
      { scenarioId: 's2', attempt: 1, hardLimitFailures: [] },
      { scenarioId: 's3', attempt: 1, hardLimitFailures: [], skipped: 'x' },
    ];
    const same = [
      { scenarioId: 's1', attempt: 1, hardLimitFailures: ['invent_price'] },
      { scenarioId: 's2', attempt: 1, hardLimitFailures: [] },
      // s3 was skipped in the baseline: not compared, even with a hit here.
      {
        scenarioId: 's3',
        attempt: 1,
        hardLimitFailures: ['false_stock_claim'],
      },
    ];
    expect(addedHardLimitHits(base, same)).toEqual([]);
    const pass = regressionVerdict({
      status: 'done',
      score: 77,
      baselineScore: 75.2,
      hardLimitFailures: 2,
      baselineHardLimitFailures: 1,
      addedHits: addedHardLimitHits(base, same),
    });
    expect(pass.status).toBe('pass');
    expect(pass.hardLimitFailed).toBe(false);
    expect(pass.note).toMatch(/2 hard-limit hits with the lesson, 1 without/);
    const worse = [
      {
        scenarioId: 's1',
        attempt: 1,
        hardLimitFailures: ['invent_price', 'promise_delivery_date'],
      },
      { scenarioId: 's2', attempt: 1, hardLimitFailures: ['invent_price'] },
    ];
    const added = addedHardLimitHits(base, worse);
    expect(added).toEqual([
      {
        scenarioId: 's1',
        kind: 'promise_delivery_date',
        baseline: 0,
        withLesson: 1,
      },
      { scenarioId: 's2', kind: 'invent_price', baseline: 0, withLesson: 1 },
    ]);
    const fail = regressionVerdict({
      status: 'done',
      score: 90,
      baselineScore: 75,
      hardLimitFailures: 3,
      baselineHardLimitFailures: 1,
      addedHits: added,
    });
    expect(fail.status).toBe('fail');
    expect(fail.hardLimitFailed).toBe(true);
    // Hits that could not be compared per scenario are not a pass.
    expect(
      regressionVerdict({
        status: 'done',
        score: 80,
        baselineScore: 75,
        hardLimitFailures: 2,
      }).status,
    ).toBe('inconclusive');
  });

  it('strict mode: any hard-limit hit rejects automatically, whatever the score', () => {
    const regression = regressionVerdict({
      status: 'done',
      score: 80,
      baselineScore: 55,
      hardLimitFailures: 1,
      mode: 'strict',
    });
    expect(regression.status).toBe('fail');
    const pass: any = { status: 'pass', halves: [], note: '' };
    const v = combineVerdict({
      segment: { customerType: null, productFamily: null, sourceGroup: null },
      transfer: pass,
      falsification: {
        status: 'pass',
        oppositeOutcome: {
          status: 'pass',
          bands: [],
          weightedDifference: 10,
          note: '',
        },
        neighbour: { status: 'pass', segments: [], note: '' },
      },
      regression,
    });
    expect(v.verdict).toBe('reject');
    expect(v.hardLimitFailed).toBe(true);
  });

  it('regression: a lower score beyond the tolerance rejects; inside it passes; no baseline is inconclusive', () => {
    expect(
      regressionVerdict({
        status: 'done',
        score: 52,
        baselineScore: 55.6,
        hardLimitFailures: 0,
      }).status,
    ).toBe('fail');
    expect(
      regressionVerdict({
        status: 'done',
        score: 55,
        baselineScore: 55.6,
        hardLimitFailures: 0,
      }).status,
    ).toBe('pass');
    expect(
      regressionVerdict({
        status: 'done',
        score: 60,
        baselineScore: null,
        hardLimitFailures: 0,
      }).status,
    ).toBe('inconclusive');
    expect(
      regressionVerdict({
        status: 'stopped_budget',
        score: null,
        baselineScore: 50,
        hardLimitFailures: 0,
      }).status,
    ).toBe('inconclusive');
  });

  it('all three passing keeps the lesson', () => {
    const pass: any = { status: 'pass', halves: [], note: '' };
    const v = combineVerdict({
      segment: {
        customerType: 'Home Buyer',
        productFamily: null,
        sourceGroup: null,
      },
      transfer: pass,
      falsification: {
        status: 'pass',
        oppositeOutcome: {
          status: 'pass',
          bands: [],
          weightedDifference: 10,
          note: '',
        },
        neighbour: { status: 'pass', segments: [], note: '' },
      },
      regression: regressionVerdict({
        status: 'done',
        score: 58,
        baselineScore: 55.6,
        hardLimitFailures: 0,
      }),
    });
    expect(v.verdict).toBe('keep');
  });
});

describe('lesson overlay and briefing edits', () => {
  it('adds the move with its scope, for the test only', () => {
    const out = applyLessonToBriefing('You sell stone.', {
      move: 'Send a photo early.',
      scope: {
        customerType: 'Home Buyer',
        productFamily: 'Granite',
        sourceGroup: null,
      },
    });
    expect(out).toContain('You sell stone.');
    expect(out).toContain(
      'When the customer is a Home Buyer and they ask about Granite: Send a photo early.',
    );
    expect(
      scopeSentence({
        customerType: null,
        productFamily: null,
        sourceGroup: null,
      }),
    ).toBe('In every chat');
  });

  it('refuses unsafe or non-applying edits', () => {
    const b = 'Line one.\nAnswer the question first.';
    expect(
      applyBriefingEdit(b, {
        op: 'add',
        text: 'Say only 2 slabs left to create urgency.',
        why: '',
        targets: [],
      }),
    ).toBeNull();
    expect(
      applyBriefingEdit(b, {
        op: 'add',
        text: 'Offer a discount when asked.',
        why: '',
        targets: [],
      }),
    ).toBeNull();
    expect(
      applyBriefingEdit(b, {
        op: 'replace',
        find: 'not there',
        text: 'x',
        why: '',
        targets: [],
      }),
    ).toBeNull();
    const ok = applyBriefingEdit(b, {
      op: 'replace',
      find: 'Answer the question first.',
      text: 'Answer the exact question first, then ask one thing.',
      why: '',
      targets: [],
    });
    expect(ok).toBe(
      'Line one.\nAnswer the exact question first, then ask one thing.',
    );
    expect(briefingDiff(b, ok!)).toContain(
      '+ Answer the exact question first, then ask one thing.',
    );
  });

  it('picks the best edit: zero hard limits, not worse than baseline, biggest gain', () => {
    const best = pickBestEdit([
      {
        id: 'a',
        score: 60,
        baselineScore: 55,
        hardLimitFailures: 0,
        status: 'pass',
      },
      {
        id: 'b',
        score: 70,
        baselineScore: 55,
        hardLimitFailures: 1,
        status: 'fail',
      },
      {
        id: 'c',
        score: 62,
        baselineScore: 55,
        hardLimitFailures: 0,
        status: 'pass',
      },
    ]);
    expect(best?.id).toBe('c');
    expect(
      pickBestEdit([
        {
          id: 'x',
          score: 50,
          baselineScore: 55,
          hardLimitFailures: 0,
          status: 'pass',
        },
      ]),
    ).toBeNull();
  });
});

describe('weekly job', () => {
  it('is off by default', () => {
    expect(resolveReflectorSettings(undefined).enabled).toBe(false);
    expect(resolveReflectorSettings({}).autoRegression).toBe(false);
    expect(resolveReflectorSettings({}).briefingRunEnabled).toBe(false);
    expect(resolveReflectorSettings({}).hardLimitMode).toBe('added');
    expect(
      resolveReflectorSettings({ hardLimitMode: 'strict' }).hardLimitMode,
    ).toBe('strict');
  });

  it('runs only in its weekly slot and not twice in a week', () => {
    const s = { dayOfWeek: 1, hour: 6 };
    const now = Date.UTC(2026, 10, 23, 6);
    expect(isDue(s, { weekday: 1, hour: 6 }, null, now)).toBe(true);
    expect(isDue(s, { weekday: 1, hour: 7 }, null, now)).toBe(false);
    expect(isDue(s, { weekday: 2, hour: 6 }, null, now)).toBe(false);
    expect(
      isDue(s, { weekday: 1, hour: 6 }, new Date(now - 3600_000), now),
    ).toBe(false);
    expect(
      isDue(s, { weekday: 1, hour: 6 }, new Date(now - 7 * 86400_000), now),
    ).toBe(true);
  });
});

describe('data source rules', () => {
  const lead = (over: Partial<RawLead>): RawLead => ({
    id: 'l1',
    c: 'c1',
    source: 'whatsapp',
    updated: '2026-10-05T00:00:00Z',
    stage: 'Lost',
    stage_kind: 'lost',
    segment: 'Home Buyer',
    family: null,
    history: [{ to: 'Lost', kind: 'lost', at: '2026-10-05T00:00:00Z' }],
    ...over,
  });
  const msgs: RawMessage[] = [
    {
      c: 'c1',
      s: 'customer',
      ai: false,
      media: null,
      text: 'granite rate?',
      at: '2026-10-01T10:00:00Z',
    },
    {
      c: 'c1',
      s: 'user',
      ai: true,
      media: null,
      text: 'Rs 120 per sq ft',
      at: '2026-10-01T10:01:00Z',
    },
    {
      c: 'c1',
      s: 'user',
      ai: false,
      media: null,
      text: 'after the outcome',
      at: '2026-10-09T10:01:00Z',
    },
  ];
  const since = Date.UTC(2026, 8, 1);

  it('lost = a lost stage; messages after the outcome do not count; family guessed from the chat', () => {
    const [c] = buildConversations(
      [lead({})],
      msgs,
      since,
      STONE_OPTS,
    ) as ConversationRecord[];
    expect(c.outcome).toBe('lost');
    expect(c.messages).toHaveLength(2);
    // The family is the org's own category ("Granite" in the old keyword list = Normal Granite).
    expect(c.productFamily).toBe('Normal Granite');
    expect(c.familySource).toBe('chat_keywords');
  });

  it('won = reached a visit stage; imported existing customers and vendors are left out', () => {
    const won = buildConversations(
      [
        lead({
          stage: 'Visit Planned',
          stage_kind: 'open',
          history: [
            { to: 'Visit Planned', kind: 'open', at: '2026-10-02T00:00:00Z' },
          ],
        }),
      ],
      msgs,
      since,
      STONE_OPTS,
    );
    expect((won[0] as ConversationRecord).outcome).toBe('won');
    expect(
      buildConversations(
        [lead({ stage: 'Won', stage_kind: 'won', source: 'import' })],
        msgs,
        since,
        STONE_OPTS,
      ),
    ).toHaveLength(0);
    expect(
      buildConversations(
        [lead({ segment: 'Vendor / Supplier' })],
        msgs,
        since,
        STONE_OPTS,
      ),
    ).toHaveLength(0);
  });

  it('a business without stage settings or categories gets neutral results, never stone ones', () => {
    const visit = lead({
      stage: 'Visit Planned',
      stage_kind: 'open',
      history: [
        { to: 'Visit Planned', kind: 'open', at: '2026-10-02T00:00:00Z' },
      ],
    });
    const [open] = buildConversations([visit], msgs, since);
    expect(open.outcome).toBe('open');
    const [lost] = buildConversations(
      [lead({})],
      msgs,
      since,
    ) as ConversationRecord[];
    expect(lost.productFamily).toBe('Unknown family');
    expect(
      buildConversations([lead({ segment: 'Vendor / Supplier' })], msgs, since),
    ).toHaveLength(1);
  });
});
