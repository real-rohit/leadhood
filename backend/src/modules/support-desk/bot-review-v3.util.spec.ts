import { runInBotLang, bt } from '../block-bot/group-bot-lang.js';
import { extractGroupBotMessages } from '../block-bot/extract-group-bot-messages.util.js';
import { brainV3TurnView } from '../ai/brain-v3/brain-v3-trace-view.util.js';
import { canDecide } from '../learning/learning-rules.util.js';
import { botReviewAllowed, botReviewReasons, reviewRefLine } from './bot-review.util.js';
import {
  botReviewV3Reasons,
  dailySummaryDue,
  dailySummaryText,
  mergeBotReviewWorkspace,
  parseDecision,
  parseReviewAction,
  resolveBotReviewOptions,
  resolveBotReviewWorkspaces,
  reviewChoices,
  reviewPriority,
  topReasons,
  v3CardLines,
  v3CardText,
} from './bot-review-v3.util.js';
import { correctionText, instructionText, reviewActorFor } from './bot-review-actions.service.js';
import { resolveSupportDeskSettings } from './support-desk.util.js';

const ORG = '11111111-1111-4111-8111-111111111111';

/** A live v3 turn row as the feed reads it (trace fields the card needs). */
function turn(over: { status?: string; draft?: Record<string, any>; trace?: Record<string, any> } = {}) {
  return {
    id: 'turn-1',
    mode: 'live',
    status: over.status ?? 'sent',
    created_at: '2026-11-25T10:00:00Z',
    cost_usd: '0.012300',
    draft: { stage: 'quote', move: 'share two lots with rates, ask the size', messages: ['Spain White is ₹125/sqft.', 'Which size do you need?'], photoProductIds: ['p1'], handover: false, handoverReason: '', ...over.draft },
    trace: {
      gate: [{ ok: true, checks: [] }],
      handbookTopics: ['pricing', 'pricing', 'freight'],
      productsFound: ['Spain White', 'Fantasy Brown'],
      toolCalls: [{ name: 'search_products' }, { name: 'look_up_handbook' }, { name: 'send_reply' }],
      ...over.trace,
    },
  };
}

describe('bot review v2: actions from the group', () => {
  it.each([
    ['1', 'correct', ''],
    ['1.', 'correct', ''],
    ['correct', 'correct', ''],
    ['Sahi hai', 'correct', ''],
    ['theek hai', 'correct', ''],
    ['सही', 'correct', ''],
    ['१', 'correct', ''],
    ['✅ 1 Correct', 'correct', ''],
    ['✅ 1 सही', 'correct', ''],
    ['2', 'wrong', ''],
    ['2 rate 125 hai, 145 nahi', 'wrong', 'rate 125 hai, 145 nahi'],
    ['2: ask the city first', 'wrong', 'ask the city first'],
    ['2 wrong: ask the city first', 'wrong', 'ask the city first'],
    ['galat hai, pehle city poocho', 'wrong', 'pehle city poocho'],
    ['Wrong - send the catalogue link', 'wrong', 'send the catalogue link'],
    ['गलत है, पहले शहर पूछें', 'wrong', 'पहले शहर पूछें'],
    ['२ पहले शहर पूछें', 'wrong', 'पहले शहर पूछें'],
    ['sahi jawab: 2 cm wala bhejo', 'wrong', '2 cm wala bhejo'],
    ['The right answer is: we deliver in 5 days', 'wrong', 'we deliver in 5 days'],
    ['सही जवाब: कैटलॉग भेजें', 'wrong', 'कैटलॉग भेजें'],
    ['❌ 2 Galat', 'wrong', ''],
    ['3', 'person', ''],
    ['3 call him today', 'person', 'call him today'],
    ['team ko do', 'person', ''],
    ['give to a person', 'person', ''],
    ['इंसान को दो', 'person', ''],
    ['🙋 3 Give to a person', 'person', ''],
  ])('%s → %s', (text, action, rest) => {
    expect(parseReviewAction(text)).toEqual({ action, rest });
  });

  it('leaves free text and numbers that are not an action to the support AI', () => {
    for (const t of ['125 rate bolna tha', 'card me video bhi aaye', 'kya hua?', 'okay', '', '12', 'is customer ka number do'])
      expect(parseReviewAction(t)).toBeNull();
  });

  it('reads yes / no / undo for a lesson', () => {
    expect(parseDecision('yes')).toBe('approve');
    expect(parseDecision('Haan')).toBe('approve');
    expect(parseDecision('हाँ')).toBe('approve');
    expect(parseDecision('no')).toBe('reject');
    expect(parseDecision('nahi')).toBe('reject');
    expect(parseDecision('नहीं')).toBe('reject');
    expect(parseDecision('undo')).toBe('undo');
    expect(parseDecision('wapas karo')).toBe('undo');
    expect(parseDecision('yesterday ka card bhejo')).toBeNull();
  });

  it('poll choices carry their number, so a vote reads like a typed reply', () => {
    for (const lang of ['english', 'hinglish', 'hindi'] as const) {
      const [c, w, p] = runInBotLang(lang, () => reviewChoices());
      expect(parseReviewAction(c)?.action).toBe('correct');
      expect(parseReviewAction(w)?.action).toBe('wrong');
      expect(parseReviewAction(p)?.action).toBe('person');
    }
  });

  it('reads a poll vote from the group webhook', () => {
    const [m] = extractGroupBotMessages(
      {
        event: 'messages.upsert',
        data: {
          key: { id: 'V1', remoteJid: '1203@g.us', fromMe: false, participant: '919800000001@s.whatsapp.net' },
          message: { pollUpdateMessage: { pollCreationMessageKey: { id: 'POLL1' }, vote: { selectedOptions: ['❌ 2 Wrong'] } } },
          messageType: 'pollUpdateMessage',
        },
      },
      { organizationId: ORG, instanceDbId: 'i', providerInstanceId: 'p' },
    );
    expect(m.type).toBe('other');
    expect(m.pollVote).toEqual({ pollMessageId: 'POLL1', selected: ['❌ 2 Wrong'] });
  });
});

describe('bot review v2: which replies get a card', () => {
  it('v3: hand-over, checks held, safe reply; complaints first', () => {
    const blocked = brainV3TurnView(turn({ status: 'blocked', draft: { messages: [] }, trace: { gate: [{ ok: false, checks: [{ check: 'ungrounded_money', outcome: 'block', reason: 'no source' }] }, { ok: false, checks: [{ check: 'ungrounded_money', outcome: 'block', reason: 'no source' }] }] } }));
    expect(botReviewV3Reasons({ customerText: 'galat rate', replyText: '', photoCount: 0, firstAiReply: false, turn: blocked })).toEqual(['complaint', 'gate_blocked', 'handover']);
    const safe = brainV3TurnView(turn({ status: 'handover', trace: { safeFallback: { dropped: ['₹21 per sq ft'], kinds: ['price'], checks: ['ungrounded_money'] }, gate: [{ ok: false, checks: [{ check: 'ungrounded_money', outcome: 'block', reason: 'x' }] }, { ok: false, checks: [{ check: 'ungrounded_money', outcome: 'block', reason: 'x' }] }] } }));
    expect(botReviewV3Reasons({ customerText: 'rate?', replyText: 'The team will confirm the rate.', photoCount: 0, firstAiReply: false, turn: safe })).toEqual(['safe_form', 'handover']);
    const ok = brainV3TurnView(turn());
    expect(botReviewV3Reasons({ customerText: 'white marble', replyText: 'Spain White is ₹125/sqft.', photoCount: 1, firstAiReply: true, turn: ok })).toEqual(['new_chat', 'photos', 'rate']);
  });

  it('old pipeline: today\'s reasons, plus fallback when the new AI failed', () => {
    expect(botReviewV3Reasons({ customerText: 'hi', replyText: 'Namaste!', photoCount: 0, firstAiReply: false, fallback: true })).toEqual(['fallback']);
    expect(botReviewV3Reasons({ customerText: 'white marble', replyText: 'Spain White ₹125/sqft', photoCount: 2, firstAiReply: false })).toEqual(botReviewReasons({ customerText: 'white marble', replyText: 'Spain White ₹125/sqft', photoCount: 2, firstAiReply: false }));
  });

  it('complaints and gate blocks go first and pass the per-chat gap; the hourly cap still holds', () => {
    expect(reviewPriority(['rate'])).toBeGreaterThan(reviewPriority(['handover']));
    expect(reviewPriority(['gate_blocked', 'rate'])).toBeGreaterThan(reviewPriority(['complaint']));
    expect(botReviewAllowed({ reasons: ['gate_blocked'], postedThisHour: 0, chatPostedRecently: true })).toBe(true);
    expect(botReviewAllowed({ reasons: ['handover'], postedThisHour: 19, chatPostedRecently: true })).toBe(true);
    expect(botReviewAllowed({ reasons: ['handover'], postedThisHour: 20, chatPostedRecently: false })).toBe(false);
    expect(botReviewAllowed({ reasons: ['rate'], postedThisHour: 0, chatPostedRecently: true })).toBe(false);
  });
});

describe('bot review v2: the readable v3 turn', () => {
  it('gate results', () => {
    expect(brainV3TurnView(turn()).gate.result).toBe('passed');
    expect(brainV3TurnView(turn({ trace: { gate: [{ ok: false, checks: [{ check: 'delivery_promise', outcome: 'block', reason: 'firm time' }] }, { ok: true, checks: [] }] } })).gate).toMatchObject({
      result: 'fixed_by_retry',
      firstBlocked: ['delivery_promise'],
      finalBlocked: [],
    });
    expect(brainV3TurnView(turn({ trace: { gate: [] } })).gate.result).toBe('none');
    const v = brainV3TurnView(turn());
    expect(v.handbookTopics).toEqual(['pricing', 'freight']);
    expect(v.tools).toEqual(['search_products', 'look_up_handbook', 'send_reply']);
    expect(v.costUsd).toBeCloseTo(0.0123);
    expect(v.handover).toBeNull();
  });
});

describe('bot review v2: card text', () => {
  const base = { customer: 'Ravi +919800000001', why: ' (new customer)', chat: '\n💬 Open chat: https://x/c' };

  it('English card: move / stage, used, checks, hand-over, the three actions', () => {
    const view = brainV3TurnView(turn({ status: 'handover', draft: { handover: true, handoverReason: 'customer wants a site visit' }, trace: { gate: [{ ok: false, checks: [{ check: 'delivery_promise', outcome: 'block', reason: 'x' }] }, { ok: true, checks: [] }] } }));
    const lines = runInBotLang('english', () => v3CardLines(view));
    expect(lines).toEqual([
      '🧭 Move: share two lots with rates, ask the size · stage quote',
      '📚 Used: handbook pricing, freight; products found Spain White, Fantasy Brown',
      '🛡️ Checks: first draft blocked (delivery time promise), fixed by the retry',
      '🙋 Handed over: customer wants a site visit',
    ]);
    const text = runInBotLang('english', () => v3CardText({ ...base, customerText: 'white marble rate?', replies: view.messages, photos: ['Spain White'], lines, actionFormat: 'numbered' }));
    expect(text).toContain('🤖 Bot review · new AI · Ravi +919800000001 (new customer)');
    expect(text).toContain('🤖 AI: Spain White is ₹125/sqft.\nWhich size do you need?');
    expect(text).toContain('1 = correct · 2 = wrong (then write the right answer) · 3 = give to a person');
    expect(runInBotLang('english', () => v3CardText({ ...base, customerText: 'x', replies: [], photos: [], lines: [], actionFormat: 'poll', test: true }))).toMatch(/^🧪 Test card[\s\S]*nothing sent[\s\S]*Vote in the poll below/);
  });

  it('Hinglish and Hindi cards come from the language entries', () => {
    const view = brainV3TurnView(turn());
    const hl = runInBotLang('hinglish', () => v3CardText({ ...base, customerText: 'rate?', replies: view.messages, photos: [], lines: v3CardLines(view), actionFormat: 'numbered' }));
    expect(hl).toContain('naya AI');
    expect(hl).toContain('🛡️ Checks: pass');
    expect(hl).toContain('2 = galat (phir sahi jawab likho)');
    const hi = runInBotLang('hindi', () => v3CardText({ ...base, customerText: 'रेट?', replies: view.messages, photos: [], lines: v3CardLines(view), actionFormat: 'numbered' }));
    expect(hi).toContain('बॉट रिव्यू · नया AI');
    expect(hi).toContain('🛡️ जाँच: पास');
  });

  it('works the same for a business that is not stone (a dental clinic)', () => {
    const view = brainV3TurnView(
      turn({
        draft: { stage: 'booking', move: 'offer two slots, ask which', messages: ['We have 11:00 or 16:30 tomorrow for a check-up.'] },
        trace: { handbookTopics: ['clinic timings'], productsFound: ['Dental check-up'], gate: [{ ok: true, checks: [] }] },
      }),
    );
    const text = runInBotLang('english', () => v3CardText({ customer: 'Asha +919811112222', why: '', chat: '', customerText: 'any slot tomorrow?', replies: view.messages, photos: [], lines: v3CardLines(view), actionFormat: 'numbered' }));
    expect(text).toContain('📚 Used: handbook clinic timings; products found Dental check-up');
    expect(text).toContain('🧭 Move: offer two slots, ask which · stage booking');
  });

  it('old pipeline card text is today\'s text, unchanged', () => {
    const old = runInBotLang('english', () =>
      bt('sd.review.card', { customer: 'A', why: '', chat: '', customerText: 'white?', reply: 'Pyramid', photos: '' }),
    );
    expect(old).toBe('🤖 Bot review · A\n👤 Customer: white?\n🤖 Bot: Pyramid\n↩️ Wrong? Reply to this message with the right answer. The bot changes its rules only after an owner says yes.');
    // The support AI still reads an old card as before (no new-AI line).
    const line = reviewRefLine({ tenantOrgId: 'o', conversationId: 'c1', messageId: 'm1', customer: 'A', customerText: 'white?', reply: 'Pyramid', photos: [] });
    expect(line).not.toContain('NEW chat brain');
    expect(reviewRefLine({ tenantOrgId: 'o', conversationId: 'c1', messageId: 'm1', customer: 'A', customerText: 'x', reply: 'y', photos: [], engine: 'v3', turnRowId: 't1' })).toContain('propose_brain_correction');
  });
});

describe('bot review v2: options and the daily summary', () => {
  it('per-workspace options: defaults, bad values, merge by key', () => {
    const D = { actionFormat: 'numbered', dailySummary: true, dailySummaryHour: 9, screenshot: true, screenshotMessages: 20, knowBox: true, perHour: 10, approverUserIds: [], approverPhones: [] };
    expect(resolveBotReviewOptions(undefined)).toMatchObject(D);
    expect(resolveBotReviewOptions(undefined).reasons).toHaveLength(8);
    expect(resolveBotReviewOptions({ actionFormat: 'carousel', dailySummaryHour: 30, screenshotMessages: 99, perHour: 0, reasons: ['rate', 'nope'], approverPhones: ['+91 98000 00001', '12'] })).toMatchObject({
      ...D,
      reasons: ['rate'],
      approverPhones: ['919800000001'],
    });
    expect(resolveBotReviewWorkspaces({ 'not-an-id': {}, [ORG]: { actionFormat: 'poll' } })).toEqual({ [ORG]: { ...resolveBotReviewOptions(undefined), actionFormat: 'poll' } });
    const other = '22222222-2222-4222-8222-222222222222';
    const cur = resolveBotReviewWorkspaces({ [ORG]: { actionFormat: 'poll' }, [other]: { dailySummary: false } });
    const next = mergeBotReviewWorkspace(cur, ORG, { dailySummaryHour: 20, actionFormat: undefined });
    expect(next[ORG]).toMatchObject({ actionFormat: 'poll', dailySummary: true, dailySummaryHour: 20 });
    expect(next[other].dailySummary).toBe(false);
    expect(mergeBotReviewWorkspace(next, ORG, null)[ORG]).toBeUndefined();
    expect(resolveSupportDeskSettings({ botReviewWorkspaces: { [ORG]: { actionFormat: 'buttons' } } }).botReviewWorkspaces[ORG].actionFormat).toBe('buttons');
    expect(resolveSupportDeskSettings({}).botReviewWorkspaces).toEqual({});
  });

  it('summary text, top reasons and when it is due', () => {
    expect(topReasons(['Ask the city first', 'ask the city  first', 'Send the catalogue'])).toEqual([
      { text: 'Ask the city first', count: 2 },
      { text: 'Send the catalogue', count: 1 },
    ]);
    const text = runInBotLang('english', () =>
      dailySummaryText('Shop', '2026-11-24', { replies: 40, handovers: 6, gateBlocks: 3, safeForms: 1, fallbacks: 2, correct: 9, wrong: 2, person: 1, costUsd: 0.5123, wrongReasons: ['Ask the city first', 'Ask the city first'] }),
    );
    expect(text).toContain('📊 New AI yesterday (2026-11-24) · Shop');
    expect(text).toContain('Replies: 40 · Handed over: 6 · Checks held: 3 (safe reply 1) · Old AI answered instead: 2');
    expect(text).toContain('✅ 9 correct · ❌ 2 wrong · 🙋 1 to a person');
    expect(text).toContain('Top reasons for wrong: Ask the city first (2)');
    expect(text).toContain('AI cost: $0.51');
    const opts = resolveBotReviewOptions({ dailySummaryHour: 9 });
    expect(dailySummaryDue({ now: new Date('2026-11-25T03:00:00Z'), options: opts, sentToday: false })).toBe(false); // 08:30 IST
    expect(dailySummaryDue({ now: new Date('2026-11-25T04:00:00Z'), options: opts, sentToday: false })).toBe(true); // 09:30 IST
    expect(dailySummaryDue({ now: new Date('2026-11-25T04:00:00Z'), options: opts, sentToday: true })).toBe(false);
    expect(dailySummaryDue({ now: new Date('2026-11-25T04:00:00Z'), options: { ...opts, dailySummary: false }, sentToday: false })).toBe(false);
  });
});

describe('bot review v2: corrections teach the new AI', () => {
  const settings = { tier2Approvers: 'owner' as const, tier1AutoApply: false, playbookCap: 40, crossBusinessLearning: false as const };
  it('the person who wrote the correction cannot approve it; another owner can; an AI never', () => {
    const agent = reviewActorFor(ORG, { id: 'u-agent', name: 'Agent', role: 'agent' });
    const admin = reviewActorFor(ORG, { id: 'u-admin', name: 'Admin', role: 'admin' });
    const owner = reviewActorFor(ORG, { id: 'u-owner', name: 'Owner', role: 'owner' });
    expect(agent.kind).toBe('staff');
    expect(owner.kind).toBe('owner');
    const byAdmin = { riskTier: 1, learningClass: 'style' as const, proposerKind: admin.kind, proposerId: admin.userId };
    expect(canDecide(settings as any, byAdmin, admin).ok).toBe(false);
    expect(canDecide(settings as any, byAdmin, owner).ok).toBe(true);
    expect(canDecide(settings as any, byAdmin, { ...owner, kind: 'ai' }).ok).toBe(false);
    const byAgent = { riskTier: 2, learningClass: 'approach' as const, proposerKind: agent.kind, proposerId: agent.userId };
    expect(canDecide(settings as any, byAgent, agent).ok).toBe(false);
    expect(canDecide(settings as any, byAgent, admin).ok).toBe(false); // tier 2: owner only by default
    expect(canDecide(settings as any, byAgent, owner).ok).toBe(true);
  });

  it('what the lesson input holds', () => {
    const t = correctionText({ who: 'Priya, agent', customerText: 'rate?', reply: '₹145', rightAnswer: '₹125 for 18 mm' });
    expect(t).toContain('Customer wrote: "rate?"');
    expect(t).toContain('AI replied: "₹145"');
    expect(t).toContain('Right answer from the team: "₹125 for 18 mm"');
    expect(correctionText({ who: 'x', customerText: '', reply: '', rightAnswer: 'y' })).toContain('(nothing was sent)');
  });

  it('a standing instruction without a card keeps the whole text', () => {
    const t = instructionText({ who: 'Ankit, owner', instruction: 'Ask timeline and budget first; quote a lot price only when asked, else a range' });
    expect(t).toContain('(Ankit, owner)');
    expect(t).toContain('Instruction: "Ask timeline and budget first; quote a lot price only when asked, else a range"');
  });
});
