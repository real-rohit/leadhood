import 'reflect-metadata';
import {
  AFTER_R2,
  AI_LOG_MAX_LIMIT,
  AiLogInspectService,
  clampLimit,
  dynamicPromptPart,
  maskPhones,
  trimText,
} from './ai-log-inspect.service.js';
import { PROMPT_CACHE_BREAK } from '../utils/prompt-cache-split.util.js';

/** Fakes db.execute: each call answers from the queue, in order; the SQL text is kept for assertions. */
function fakeDb(answers: unknown[]) {
  const seen: string[] = [];
  const execute = jest.fn(async (q: any) => {
    seen.push(JSON.stringify(q?.queryChunks ?? q));
    return answers.shift() ?? [];
  });
  return { execute, seen };
}

function service(db: ReturnType<typeof fakeDb>) {
  return new AiLogInspectService({ db: { execute: db.execute } } as any);
}

const COLS_BASE = ['id', 'organization_id', 'model', 'operation_type', 'prompt_tokens', 'cached_tokens', 'cost_estimate', 'metadata', 'created_at'].map((c) => ({ column_name: c }));
const COLS_R2 = [...COLS_BASE, ...['lead_id', 'conversation_id', 'turn_id', 'tools_hash', 'cache_created_tokens', 'language', 'service', 'finish_reason'].map((c) => ({ column_name: c }))];

describe('ai-log-inspect helpers', () => {
  it('masks phone numbers but keeps short numbers and prices', () => {
    expect(maskPhones('call me on +91 98765 43210 or 9876543210')).toBe('call me on +91••••••••10 or 98••••••10');
    expect(maskPhones('price 2,450 per sqft, 1200 sqft')).toBe('price 2,450 per sqft, 1200 sqft');
    expect(maskPhones('')).toBe('');
  });

  it('trims, collapses whitespace and masks', () => {
    expect(trimText('  hello\n\n  world  ')).toBe('hello world');
    expect(trimText('x'.repeat(300), 10)).toBe(`${'x'.repeat(10)}…`);
    expect(trimText(null)).toBeNull();
    expect(trimText('ring 9876543210 now', 50)).toBe('ring 98••••••10 now');
  });

  it('clamps limits to the owner rule (default 10, max 50)', () => {
    expect(clampLimit(undefined)).toBe(10);
    expect(clampLimit(0)).toBe(10);
    expect(clampLimit('7')).toBe(7);
    expect(clampLimit(999)).toBe(AI_LOG_MAX_LIMIT);
  });

  it('returns the dynamic part after the cache-break marker, else the tail', () => {
    const sys = `STATIC RULES ${'a'.repeat(50)}${PROMPT_CACHE_BREAK}Lead: Ramesh, stage Visit`;
    expect(dynamicPromptPart(sys)).toEqual({ text: 'Lead: Ramesh, stage Visit', source: 'dynamic' });
    expect(dynamicPromptPart('no marker here').source).toBe('tail');
    expect(dynamicPromptPart(null)).toEqual({ text: null, source: null });
  });
});

describe('AiLogInspectService.inspectCalls', () => {
  it('labels R2 gaps when the scalar columns are missing and never reads them', async () => {
    const db = fakeDb([
      COLS_BASE,
      [
        {
          id: 'u1', created_at: '2026-11-02T10:00:00Z', operation_type: 'general_chat', provider: 'gemini', model: 'gemini-3.1-flash-lite',
          prompt_tokens: 1000, completion_tokens: 50, cached_tokens: 800, latency_ms: 1200, cost_estimate: '0.0021',
          last_prompt_turn: 'kitna price hai 9876543210', system_tail: `static${PROMPT_CACHE_BREAK}Lead city Jaipur`, reply_text: 'Sir price 85/sqft hai', effort: 'low', tool_call_count: 1,
        },
      ],
    ]);
    const out = await service(db).inspectCalls('org', { limit: 5 });
    expect(out.gaps).toMatchObject({ conversation_id: AFTER_R2, lead_id: AFTER_R2, tools_hash: AFTER_R2 });
    expect(out.calls).toHaveLength(1);
    const c = out.calls[0];
    expect(c.customerMessage).toBe('kitna price hai 98••••••10');
    expect(c.dynamicPrompt).toBe('Lead city Jaipur');
    expect(c.aiReply).toBe('Sir price 85/sqft hai');
    expect(c.cacheHitPct).toBe(80);
    expect(c.validatorVerdict).toBe(AFTER_R2);
    expect(c.sent).toBe(AFTER_R2);
    expect(c.cacheCreatedTokens).toBe(AFTER_R2);
    expect(c.conversationId).toBe(AFTER_R2);
    // The usage query selects NULL for the missing columns instead of u.<column>.
    expect(db.seen[1]).toContain('NULL AS conversation_id');
    expect(db.seen[1]).not.toContain('u.conversation_id');
    // Only two queries: columns + usage rows (no messages join without the link).
    expect(db.execute).toHaveBeenCalledTimes(2);
  });

  it('with R2 columns present links the sent reply and its validator verdict', async () => {
    const db = fakeDb([
      COLS_R2,
      [{ id: 'u1', created_at: '2026-11-02T10:00:00Z', operation_type: 'general_chat', provider: 'claude', model: 'claude-haiku-5-5', prompt_tokens: 100, completion_tokens: 10, cached_tokens: 90, latency_ms: 500, cost_estimate: '0.0001', conversation_id: 'c1', lead_id: 'l1', turn_id: 't1', tools_hash: 'h1', cache_created_tokens: 0, language: 'hinglish', service: 'replies', finish_reason: 'end_turn', tool_call_count: 0 }],
      [{ call_id: 'u1', outcome: 'passed', sent: true }],
    ]);
    const out = await service(db).inspectCalls('org', { conversationId: '00000000-0000-4000-8000-000000000001' });
    expect(out.gaps).toEqual({});
    expect(out.calls[0]).toMatchObject({ conversationId: 'c1', validatorVerdict: 'passed', sent: true, language: 'hinglish', toolsHash: 'h1', cacheCreatedTokens: 0 });
    expect(db.execute).toHaveBeenCalledTimes(3);
  });

  it('ignores a conversationId filter without the column and says so', async () => {
    const db = fakeDb([COLS_BASE, []]);
    const out = await service(db).inspectCalls('org', { conversationId: '00000000-0000-4000-8000-000000000001' });
    expect(out.notes[0]).toMatch(/conversationId filter ignored/);
    expect(db.seen[1]).not.toContain('u.conversation_id =');
  });

  it('samples every k-th row of the 4×limit window and rejects bad ids', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ id: `u${i}`, created_at: 'x', operation_type: 'general_chat', prompt_tokens: 1, cached_tokens: 0, cost_estimate: '0' }));
    const db = fakeDb([COLS_BASE, rows]);
    const out = await service(db).inspectCalls('org', { limit: 10 });
    expect(out.sampleEvery).toBe(4);
    expect(out.calls.map((c) => c.id)).toEqual(['u0', 'u4', 'u8', 'u12', 'u16', 'u20', 'u24', 'u28', 'u32', 'u36']);
    await expect(service(fakeDb([COLS_BASE])).inspectCalls('org', { leadId: 'not-a-uuid' })).rejects.toThrow(/leadId must be a UUID/);
  });
});

describe('AiLogInspectService.decisionTrace', () => {
  const traceRow = {
    id: 'm1', conversation_id: 'c1', created_at: '2026-11-02T10:00:05Z', content: 'Sir, Makrana white 85/sqft. Site visit kab rakhein? Call 9876543210',
    trace: {
      intent: 'PRICE_INQUIRY', intentConfidence: 0.91, rulesUsed: ['No discount promise'], toolsCalled: ['search_products'],
      pipeline: { version: 2, understand: { intent: 'PRICE_INQUIRY', language: 'hinglish', languageSource: 'customer' }, context: { stage: 'New', customerType: 'Homeowner', turnRules: ['Ask city first'], alwaysOnRuleCount: 7, fieldsToCollect: ['city'] }, reply: { llmRounds: 2, toolsCalled: ['search_products'], savedInfo: ['city'] }, validate: { outcome: 'corrected', reason: 'price below floor', moneyFlagged: ['85'], ruleJudgeSkipped: false } },
    },
    holding: false, escalation_reason: null, active_lead_id: 'l1', customer_text: 'makrana ka rate batao', customer_at: '2026-11-02T10:00:00Z',
    lead_tags: ['hot', 'instagram'], segment_id: 's1', segment_classification_status: 'provisional', segment_label: 'Homeowner', mistake_id: null,
  };

  it('assembles intent, segment, tags, arbiter, judge, rules and tools; usage labelled after R2', async () => {
    const db = fakeDb([
      [traceRow],
      COLS_BASE,
      [{ trigger_type: 'price_pressure', outcome: 'continue', decision: 'ai_continues', confidence: 0.8, root_cause: null, evidence: ['asked twice for discount'], created_at: 'x' }],
    ]);
    const out = await service(db).decisionTrace('org', { messageId: '00000000-0000-4000-8000-000000000001' });
    expect(out.intent).toEqual({ name: 'PRICE_INQUIRY', confidence: 0.91 });
    expect(out.language).toEqual({ value: 'hinglish', source: 'customer' });
    expect(out.segment).toMatchObject({ label: 'Homeowner', classificationStatus: 'provisional', confidence: null, evidence: [] });
    expect(out.tags).toEqual(['hot', 'instagram']);
    expect(out.arbiter).toMatchObject({ outcome: 'continue', decision: 'ai_continues', confidence: 0.8, evidence: ['asked twice for discount'] });
    expect(out.judge).toMatchObject({ outcome: 'corrected', reason: 'price below floor', moneyFlagged: ['85'], ruleJudgeSkipped: false });
    expect(out.rulesApplied).toEqual(['No discount promise', 'Ask city first']);
    expect(out.toolsCalled).toEqual(['search_products']);
    expect(out.aiReply).toContain('Call 98••••••10');
    expect((out.usage as any).note).toContain(AFTER_R2);
  });

  it('needs an id and reports a missing reply readably', async () => {
    await expect(service(fakeDb([])).decisionTrace('org', {})).rejects.toThrow(/messageId or conversationId/);
    await expect(service(fakeDb([[]])).decisionTrace('org', { conversationId: '00000000-0000-4000-8000-000000000001' })).rejects.toThrow(/No AI reply/);
  });
});

describe('AiLogInspectService.harnessStats', () => {
  it('computes this week vs last from scalar aggregates and labels R2 gaps', async () => {
    const db = fakeDb([
      COLS_BASE,
      [
        { period: 'current', operation_type: 'general_chat', calls: 100, prompt_tokens: 1_000_000, cached_tokens: 700_000, cost_usd: '0.50', p50_latency_ms: 1500, cache_created_tokens: null, distinct_tool_arrays: null },
        { period: 'current', operation_type: 'validate_reply', calls: 100, prompt_tokens: 100_000, cached_tokens: 0, cost_usd: '0.10', p50_latency_ms: 400 },
        { period: 'previous', operation_type: 'general_chat', calls: 80, prompt_tokens: 800_000, cached_tokens: 400_000, cost_usd: '0.60', p50_latency_ms: 1700 },
      ],
      [{ period: 'current', provider: 'gemini', model: 'gemini-3.1-flash-lite', calls: 200, cost_usd: '0.60', cached_tokens: 700_000, prompt_tokens: 1_100_000 }],
      [{ period: 'current', replies: 100, holding: 3, validate_flagged: 2, validate_corrected: 5, with_trace: 98 }, { period: 'previous', replies: 80, holding: 1, validate_flagged: 1, validate_corrected: 2, with_trace: 70 }],
      [{ period: 'current', mistakes: 4, validate_blocks: 2, takeovers: 1, open: 3 }],
      [{ period: 'current', flips: 6, by_ai: 4, unknown_source: 2 }],
      [{ provisional: 12, unsegmented: 30 }],
    ]);
    const out = await service(db).harnessStats('org', {});
    expect(out.current.calls).toBe(200);
    expect(out.current.cacheHitPct).toBe(63.6);
    expect(out.current.costPerReplyUsd).toBe(0.006);
    expect(out.current.mistakesPer1kReplies).toBe(40);
    expect(out.current.fallbacks).toEqual({ escalationHolding: 3, validateFlagged: 2, validateCorrected: 5, repliesWithTrace: 98 });
    expect(out.current.distinctToolArrays).toBe(AFTER_R2);
    expect(out.current.errors).toBe(AFTER_R2);
    expect(out.current.byOperation[0]).toMatchObject({ operationType: 'general_chat', cacheHitPct: 70, cacheWriteSharePct: AFTER_R2 });
    expect(out.current.segmentFlips).toBe(6);
    expect(out.current.segmentFlipsByAi).toBe(4);
    expect(out.previous.cacheHitPct).toBe(50);
    expect(out.previous.costPerReplyUsd).toBe(0.0075);
    expect(out.provisionalBacklog).toMatchObject({ provisional: 12, unsegmented: 30 });
    expect(out.gaps.finish_reason).toBe(AFTER_R2);
    // No finish_reason column → no errors query: columns + 6 aggregates.
    expect(db.execute).toHaveBeenCalledTimes(7);
    for (const q of db.seen.slice(1)) expect(q).not.toMatch(/ai_usage_logs[^"]*metadata/);
  });
});

describe('AiLogInspectService.replySamples', () => {
  it('returns trimmed, masked rows with the label tool per row', async () => {
    const db = fakeDb([
      [
        { id: 'm1', conversation_id: 'c1', created_at: 'x', content: 'Reply one 9876543210', active_lead_id: 'l1', intent: 'PRICE_INQUIRY', language: 'hinglish', validate_outcome: 'passed', tools_called: ['search_products'], holding: false, customer_text: 'rate?', mistake_id: null, mistake_status: null },
        { id: 'm2', conversation_id: 'c2', created_at: 'x', content: 'Reply two', active_lead_id: null, intent: null, language: null, validate_outcome: 'blocked', tools_called: null, holding: true, customer_text: null, mistake_id: 'am1', mistake_status: 'open' },
      ],
    ]);
    const out = await service(db).replySamples('org', { limit: 2, onlyUnlabelled: true, intent: 'PRICE_INQUIRY' });
    expect(out.samples[0]).toMatchObject({ aiReply: 'Reply one 98••••••10', labelWith: { tool: 'log_ai_mistake', args: { conversationId: 'c1', messageId: 'm1' } }, toolsCalled: ['search_products'] });
    expect(out.samples[1]).toMatchObject({ labelWith: { tool: 'update_ai_mistake', args: { mistakeId: 'am1' } }, escalationHolding: true, customerMessage: null });
    expect(db.seen[0]).toContain('NOT EXISTS (SELECT 1 FROM ai_mistakes');
    expect(db.seen[0]).toContain("'sentBy' = 'system_agent'");
  });
});

describe('AiLogInspectService.replySamples category filter', () => {
  const cats = [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Italian', slug: 'italian', aliases: ['italian marble'] },
    { id: '22222222-2222-4222-8222-222222222222', name: 'Normal Granite', slug: 'normal-granite', aliases: [] },
    { id: '33333333-3333-4333-8333-333333333333', name: 'Granite Marble', slug: 'granite-marble', aliases: [] },
  ];

  it('filters by the categories of the lead products (names, slugs or aliases; several = any)', async () => {
    const db = fakeDb([cats, []]);
    const out = await service(db).replySamples('org', { categories: ['normal granite', 'Granite-Marble'] });
    expect(out.categoryFilter).toEqual({
      categories: [
        { id: cats[1].id, name: 'Normal Granite' },
        { id: cats[2].id, name: 'Granite Marble' },
      ],
      noCategory: false,
    });
    const q = db.seen[1];
    expect(q).toContain('FROM lead_products lp JOIN products p ON p.id = lp.product_id');
    expect(q).toContain('lp.lead_id = c.active_lead_id');
    expect(q).toContain(cats[1].id);
    expect(q).toContain(cats[2].id);
    expect(q).not.toContain(cats[0].id);
  });

  it('"no category" needs no category lookup and matches leads without a categorised product', async () => {
    const db = fakeDb([[]]);
    const out = await service(db).replySamples('org', { noCategory: true });
    expect(db.execute).toHaveBeenCalledTimes(1);
    expect(out.categoryFilter).toEqual({ categories: [], noCategory: true });
    expect(db.seen[0]).toContain('NOT EXISTS (SELECT 1 FROM lead_products lp');
    expect(db.seen[0]).toContain('p.category_id IS NOT NULL');
  });

  it('refuses an unknown category and names the known ones', async () => {
    const db = fakeDb([cats]);
    await expect(service(db).replySamples('org', { categories: ['Alaska'] })).rejects.toThrow(
      'Unknown product category: Alaska. Known: Italian, Normal Granite, Granite Marble',
    );
  });

  it('adds no category SQL without the filter', async () => {
    const db = fakeDb([[]]);
    const out = await service(db).replySamples('org', {});
    expect(out).not.toHaveProperty('categoryFilter');
    expect(db.seen[0]).not.toContain('lead_products');
  });
});

describe('AiLogInspectService.replySamples customer type filter', () => {
  const types = [
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', slug: 'home_owner', label: 'Home Owner' },
    { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', slug: 'builder', label: 'Builder' },
    { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', slug: 'architect', label: 'Architect' },
  ];

  it('filters by the customer type on the chat lead (ids, slugs or labels; several = any)', async () => {
    const db = fakeDb([types, []]);
    const out = await service(db).replySamples('org', { customerTypes: ['builder', 'Architect', types[1].id] });
    expect(out.customerTypeFilter).toEqual({
      customerTypes: [
        { id: types[1].id, slug: 'builder', label: 'Builder' },
        { id: types[2].id, slug: 'architect', label: 'Architect' },
      ],
      noCustomerType: false,
    });
    expect(db.seen[0]).toContain('FROM nurture_segments');
    const q = db.seen[1];
    expect(q).toContain('FROM leads l WHERE l.id = c.active_lead_id');
    expect(q).toContain('l.segment_id IN (');
    expect(q).toContain(types[1].id);
    expect(q).toContain(types[2].id);
    expect(q).not.toContain(types[0].id);
  });

  it('"no customer type" needs no lookup and matches leads without segment_id (or no lead)', async () => {
    const db = fakeDb([[]]);
    const out = await service(db).replySamples('org', { noCustomerType: true });
    expect(db.execute).toHaveBeenCalledTimes(1);
    expect(out.customerTypeFilter).toEqual({ customerTypes: [], noCustomerType: true });
    expect(db.seen[0]).toContain('NOT EXISTS (SELECT 1 FROM leads l WHERE l.id = c.active_lead_id AND l.segment_id IS NOT NULL)');
  });

  it('types OR no-type in one group, ANDed with the category filter', async () => {
    const cats = [{ id: '11111111-1111-4111-8111-111111111111', name: 'Italian', slug: 'italian', aliases: [] }];
    const db = fakeDb([cats, types, []]);
    const out = await service(db).replySamples('org', { categories: ['Italian'], customerTypes: ['home_owner'], noCustomerType: true });
    expect(out.categoryFilter?.categories).toEqual([{ id: cats[0].id, name: 'Italian' }]);
    expect(out.customerTypeFilter).toEqual({ customerTypes: [{ id: types[0].id, slug: 'home_owner', label: 'Home Owner' }], noCustomerType: true });
    const q = db.seen[2];
    expect(q).toContain('FROM lead_products lp');
    expect(q).toContain('l.segment_id IN (');
    expect(q).toContain('l.segment_id IS NOT NULL');
  });

  it('refuses an unknown customer type and lists the valid ones', async () => {
    const db = fakeDb([types]);
    await expect(service(db).replySamples('org', { customerTypes: ['Exporter'] })).rejects.toThrow(
      'Unknown customer type: Exporter. Known: Home Owner (home_owner), Builder (builder), Architect (architect)',
    );
  });

  it('adds no customer type SQL without the filter', async () => {
    const db = fakeDb([[]]);
    const out = await service(db).replySamples('org', {});
    expect(out).not.toHaveProperty('customerTypeFilter');
    expect(db.seen[0]).not.toContain('nurture_segments');
    expect(db.seen[0]).not.toContain('segment_id');
  });
});
