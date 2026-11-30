import {
  aggregateBuyers,
  likeYouWording,
  normalizedQuery,
  relaxSteps,
} from './customers-like-you.util.js';
import {
  mergeSituation,
  segmentKey,
  situationFromLead,
  splitStretches,
  whoHandled,
} from './episode-boundaries.util.js';
import { parseEpisodeReply, pickLines } from './episode-prompt.util.js';
import { resolveEpisodeSettings } from './episode-settings.service.js';
import { endOfLocalDay, groupReasons } from './morning-list.util.js';
import {
  followUpTime,
  parseQuietPrepReply,
  quietPrepPromptText,
  quietPrepUserPrompt,
  usualReplyHour,
} from './quiet-prep.util.js';
import type { OutcomeMark, StretchMessage } from './contracts.js';

const DAY = 86_400_000;
const t0 = new Date('2026-10-01T06:00:00Z');
const at = (days: number, mins = 0) =>
  new Date(t0.getTime() + days * DAY + mins * 60_000);
let n = 0;
const msg = (
  sender: StretchMessage['sender'],
  d: number,
  mins = 0,
  text = 'hello',
): StretchMessage => ({
  id: `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`,
  at: at(d, mins),
  sender,
  text,
});

describe('episode boundaries', () => {
  it('a 7-day gap closes a stretch; the open tail is not an episode', () => {
    const msgs = [
      msg('customer', 0),
      msg('ai', 0, 1),
      msg('customer', 1),
      msg('ai', 1, 1),
      msg('customer', 9),
      msg('ai', 9, 2),
    ];
    const s = splitStretches(msgs, [], at(11));
    expect(s).toHaveLength(1);
    expect(s[0].messages).toHaveLength(4);
    expect(s[0].closeReason).toBe('quiet');
    // Our side wrote last: the customer stopped answering.
    expect(s[0].outcome).toBe('no_response');
  });

  it('the last stretch closes once 7 quiet days have passed', () => {
    const msgs = [msg('customer', 0), msg('ai', 0, 1), msg('customer', 0, 5)];
    expect(splitStretches(msgs, [], at(6))).toHaveLength(0);
    const s = splitStretches(msgs, [], at(8));
    expect(s).toHaveLength(1);
    expect(s[0].outcome).toBe('went_quiet');
  });

  it('an outcome closes the stretch it falls in; the next message starts a new one', () => {
    const msgs = [
      msg('customer', 0),
      msg('user', 0, 10),
      msg('customer', 2),
      msg('ai', 2, 1),
    ];
    const won: OutcomeMark = {
      kind: 'won',
      at: at(1),
      ref: 'lead_activities:x',
      reason: 'paid advance',
    };
    const s = splitStretches(msgs, [won], at(20));
    expect(s).toHaveLength(2);
    expect(s[0].closeReason).toBe('outcome');
    expect(s[0].outcome).toBe('won');
    expect(s[0].outcomeReason).toBe('paid advance');
    expect(s[0].messages).toHaveLength(2);
    expect(s[1].closeReason).toBe('quiet');
  });

  it('an outcome after the last message closes the stretch at once (no 7-day wait)', () => {
    const msgs = [msg('customer', 0), msg('ai', 0, 1)];
    const lost: OutcomeMark = { kind: 'lost', at: at(0, 30), ref: 'x' };
    const s = splitStretches(msgs, [lost], at(1));
    expect(s).toHaveLength(1);
    expect(s[0].outcome).toBe('lost');
    expect(s[0].endedAt.getTime()).toBe(at(0, 30).getTime());
  });

  it('two outcomes with no message between them keep the first', () => {
    const msgs = [msg('customer', 0), msg('customer', 3)];
    const marks: OutcomeMark[] = [
      { kind: 'visit', at: at(1), ref: 'a' },
      { kind: 'won', at: at(2), ref: 'b' },
    ];
    const s = splitStretches(msgs, marks, at(20));
    expect(s[0].outcome).toBe('visit');
  });

  it('stretches without a customer message (broadcasts) are left out', () => {
    const msgs = [msg('ai', 0), msg('ai', 1)];
    expect(splitStretches(msgs, [], at(30))).toHaveLength(0);
  });

  it('idempotent re-run: stretches ending before the last built episode are left out', () => {
    const msgs = [msg('customer', 0), msg('customer', 10), msg('ai', 10, 1)];
    const all = splitStretches(msgs, [], at(30));
    expect(all).toHaveLength(2);
    const again = splitStretches(msgs, [], at(30), { after: all[0].endedAt });
    expect(again).toHaveLength(1);
    expect(again[0].messages[0].id).toBe(all[1].messages[0].id);
  });

  it('who handled it', () => {
    expect(whoHandled([msg('customer', 0), msg('ai', 0)])).toBe('ai');
    expect(whoHandled([msg('customer', 0), msg('user', 0)])).toBe('human');
    expect(whoHandled([msg('ai', 0), msg('user', 0)])).toBe('both');
    expect(whoHandled([msg('customer', 0)])).toBe('none');
  });
});

describe('situation and segment', () => {
  it('lead record values win over the chat, and the source is kept', () => {
    const s = mergeSituation(
      { city: 'Jaipur', use: null },
      { city: 'Delhi', use: 'flooring', budgetBand: 'MID' },
    );
    expect(s.city).toBe('Jaipur');
    expect(s.from?.city).toBe('lead');
    expect(s.use).toBe('flooring');
    expect(s.from?.use).toBe('chat');
    expect(s.budgetBand).toBe('mid');
    expect(segmentKey(s)).toBe('jaipur|flooring|mid|-');
    expect(segmentKey({})).toBeNull();
  });

  it('reads the lead customer_data keys used on prod', () => {
    const s = situationFromLead(
      { city: 'Kota', QUANTITY_SQFT: '2,000 sqft', leadType: 'Builder' },
      'indiamart',
    );
    expect(s).toMatchObject({
      city: 'Kota',
      jobSizeSqft: 2000,
      customerType: 'Builder',
      source: 'indiamart',
    });
  });
});

describe('episode reply parsing', () => {
  it('keeps only known objection tags and caps moves; masks phone numbers', () => {
    const p = parseEpisodeReply(
      'x {"city":"Jaipur","budgetBand":"cheap","objections":["price","made up","freight","price"],"moves":[{"actor":"staff","move":"quoted price"},{"actor":"x","move":""}],"chose":["Makrana"],"quality":{"answered":true,"score":140},"summary":"Call +91 98290 12345 later."}',
    );
    expect(p?.situation.city).toBe('Jaipur');
    expect(p?.situation.budgetBand).toBeNull();
    expect(p?.objections).toEqual(['price', 'freight']);
    expect(p?.moves).toEqual([{ actor: 'staff', move: 'quoted price' }]);
    expect(p?.quality.score).toBe(100);
    expect(p?.summary).not.toMatch(/98290/);
  });

  it('not JSON → null', () => {
    expect(parseEpisodeReply('sorry')).toBeNull();
  });

  it('long chats keep the first and last messages', () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      msg(i % 2 ? 'ai' : 'customer', 0, i, `m${i}`),
    );
    const { lines, skipped } = pickLines(many);
    expect(lines).toHaveLength(60);
    expect(skipped).toBe(40);
    expect(lines[0]).toContain('m0');
    expect(lines[59]).toContain('m99');
  });
});

describe('customers like you', () => {
  it('relaxes budget, then customer type, then use; city stays', () => {
    const q = normalizedQuery({
      city: 'Jaipur',
      use: 'Flooring',
      budgetBand: 'mid',
      customerType: 'builder',
    });
    expect(relaxSteps(q)).toEqual([
      ['city', 'use', 'budgetBand', 'customerType'],
      ['city', 'use', 'customerType'],
      ['city', 'use'],
      ['city'],
    ]);
    expect(relaxSteps({})).toEqual([]);
  });

  it('counts distinct buyers; proforma choices beat chat ones', () => {
    const agg = aggregateBuyers([
      { leadId: 'a', chose: ['Makrana White'], choseFrom: 'chat' },
      { leadId: 'a', chose: ['Makrana White'], choseFrom: 'proforma' },
      { leadId: 'b', chose: ['makrana white'], choseFrom: 'chat' },
      { leadId: 'c', chose: [], choseFrom: null },
    ]);
    expect(agg.sample).toBe(3);
    expect(agg.knownChoices).toBe(2);
    expect(agg.choices[0]).toMatchObject({ count: 2, from: 'proforma' });
  });

  it('minimum-sample rule: no wording below the minimum, true numbers at or above it', () => {
    const base = {
      matchedOn: ['city', 'use'] as any,
      matchedValues: { city: 'jaipur', use: 'flooring' },
      choices: [
        { label: 'Makrana White', count: 3, from: 'proforma' as const },
      ],
      knownChoices: 4,
    };
    expect(likeYouWording({ ...base, sample: 4, minSample: 5 })).toBeNull();
    expect(likeYouWording({ ...base, sample: 5, minSample: 5 })).toBe(
      'We closed 5 deals with buyers from Jaipur for flooring; 3 of the 4 whose choice we know chose Makrana White.',
    );
    // One known choice proves nothing: the count only.
    expect(
      likeYouWording({
        ...base,
        knownChoices: 1,
        choices: [{ label: 'X', count: 1, from: 'chat' }],
        sample: 6,
        minSample: 5,
      }),
    ).toBe('We closed 6 deals with buyers from Jaipur for flooring.');
  });
});

describe('quiet-chat preparation', () => {
  const records = [
    {
      kind: 'price_quoted',
      ref: 'deal:a',
      text: 'We quoted Makrana at 180 INR per sqft',
    },
    { kind: 'product', ref: 'products:1', text: 'Listed product Beige Lot' },
  ];

  it('answers only with cited records; an uncited answer goes to the team', () => {
    const { refIds, prompt } = quietPrepUserPrompt({
      lines: [{ at: at(0).toISOString(), who: 'customer', text: 'rate?' }],
      customerFile: '',
      records,
    });
    expect(prompt).toContain('R1 [price_quoted]');
    const p = parseQuietPrepReply(
      '{"questions":[{"question":"What is the rate?","answer":"180 per sqft","refs":["r1"]},{"question":"Freight to Patna?","answer":"Rs 20,000","refs":["R9"]},{"question":"a","answer":"b","refs":[]},{"question":"d"}],"nextMove":{"move":"send beige lot","why":"liked beige"},"followUpInHours":30,"followUpWhy":"evening person"}',
      refIds,
    );
    expect(p?.questions).toHaveLength(3);
    expect(p?.questions[0]).toMatchObject({
      answer: '180 per sqft',
      needsTeam: false,
    });
    expect(p?.questions[0].grounding[0].ref).toBe('deal:a');
    // Invented freight with a made-up ref is dropped.
    expect(p?.questions[1]).toMatchObject({
      answer: null,
      needsTeam: true,
      grounding: [],
    });
    const text = quietPrepPromptText({
      questions: p!.questions,
      nextMove: p!.nextMove,
      followUpAt: null,
    });
    expect(text).toContain('<prepared_while_quiet>');
    expect(text).toContain('it is not a fact');
    expect(text).toContain('No checked answer');
  });

  it('follow-up time is clamped and moved to the hour the customer usually writes', () => {
    const tz = 'Asia/Kolkata';
    const evenings = [0, 1, 2].map(
      (d) => new Date(at(d).getTime() + 13 * 3600_000),
    ); // 06:00Z + 13h = 19:00Z = 00:30 IST
    expect(usualReplyHour(evenings.slice(0, 2), tz)).toBeNull();
    expect(usualReplyHour(evenings, tz)).toBe(0);
    const now = new Date('2026-10-05T04:30:00Z'); // 10:00 IST
    const t = followUpTime(now, 0.5, null, tz);
    expect(t.getTime() - now.getTime()).toBe(2 * 3600_000);
    const t2 = followUpTime(now, 24, 19, tz);
    expect(
      new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        hourCycle: 'h23',
        timeZone: tz,
      }).format(t2),
    ).toBe('19');
    expect(t2.getTime()).toBeGreaterThanOrEqual(now.getTime() + 24 * 3600_000);
  });
});

describe('morning list', () => {
  it('one entry per lead, reasons deduped and weighted, unknown kinds dropped', () => {
    const g = groupReasons([
      {
        leadId: 'L1',
        conversationId: null,
        assignedUserId: 'u',
        kind: 'prepared_followup',
        ref: 'q:1',
        at: null,
        detail: null,
      },
      {
        leadId: 'L1',
        conversationId: 'c1',
        assignedUserId: 'u',
        kind: 'callback_due',
        ref: 'f:1',
        at: '2026-10-01T10:00:00Z',
        detail: 'Call about the lot',
      },
      {
        leadId: 'L1',
        conversationId: 'c1',
        assignedUserId: 'u',
        kind: 'callback_due',
        ref: 'f:1',
        at: '2026-10-01T10:00:00Z',
        detail: 'dup',
      },
      {
        leadId: 'L2',
        conversationId: null,
        assignedUserId: null,
        kind: 'matching_lot',
        ref: 'products:9',
        at: null,
        detail: 'Beige',
      },
      {
        leadId: 'L3',
        conversationId: null,
        assignedUserId: null,
        kind: 'made_up',
        ref: 'x',
        at: null,
        detail: null,
      },
    ]);
    expect(g.map((x) => x.leadId)).toEqual(['L1', 'L2']);
    expect(g[0].reasons.map((r) => r.kind)).toEqual([
      'callback_due',
      'prepared_followup',
    ]);
    expect(g[0].conversationId).toBe('c1');
    expect(g[0].priority).toBe(55);
  });

  it('end of the local day', () => {
    const e = endOfLocalDay(new Date('2026-10-05T04:30:00Z'), 'Asia/Kolkata');
    expect(e.toISOString()).toBe('2026-10-05T18:29:59.999Z');
  });
});

describe('settings', () => {
  it('defaults, clamps and drops unknown keys', () => {
    const s = resolveEpisodeSettings({
      quietMinutes: 1,
      morningHour: 30,
      builderEnabled: 'yes',
      extra: 1,
    });
    expect(s.quietMinutes).toBe(10);
    expect(s.morningHour).toBe(23);
    expect(s.builderEnabled).toBe(true);
    expect((s as any).extra).toBeUndefined();
  });
});
