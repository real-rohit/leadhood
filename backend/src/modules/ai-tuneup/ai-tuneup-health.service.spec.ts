import { AiTuneupHealthService, scrubExample } from './ai-tuneup-health.service.js';
import { fakeDb, type Responder } from './test-utils/fake-db.js';

const ORG = 'org-1';
const NOW = new Date('2026-11-04T03:10:00.000Z');

/**
 * The app never writes sender_type 'ai': an AI reply is sender_type 'user' with
 * metadata.sentBy = 'system_agent' (InboxService.sendMessage(org, 'system_agent', …)). The nightly
 * job must count those rows — the fixture below has 135 of them and 0 'ai' rows.
 */
const AI_REPLY_ROWS = { cur: 135, prev: 20 };

function build(responders: Responder[] = []) {
  // Overrides first: fakeDb answers from the first matching responder.
  const db = fakeDb([
    ...responders,
    { match: /information_schema\.columns/, rows: [{ column_name: 'id' }, { column_name: 'metadata' }] },
    { match: /AS reply_cost/, rows: [{ spend: '1.5', chat_prompt: 1000, chat_cached: 600, reply_cost: '1.2', chat_calls: 140 }] },
    { match: /AS cur,[\s\S]*FROM messages m/, rows: [AI_REPLY_ROWS] },
    {
      match: /AS plain_english/,
      rows: [
        { language: 'hinglish', sampled: 100, devanagari: 2, plain_english: 9 },
        { language: 'english', sampled: 30, devanagari: 0, plain_english: 25 },
        { language: 'hindi', sampled: 5, devanagari: 4, plain_english: 0 },
      ],
    },
    { match: /DISTINCT ON \(lang\)/, rows: [{ lang: 'hinglish', customer_line: 'rate batao +91 98765 43210', agent_reply: 'Mr Sharma, Makrana 180 per sqft hai ji', conversation_id: 'c1' }] },
  ]);
  const service = new AiTuneupHealthService({ db } as any);
  return { service, db };
}

describe('AiTuneupHealthService.computeNightly', () => {
  it('counts AI replies with the shared AI_REPLY_WHERE predicate (sentBy = system_agent), never sender_type = ai', async () => {
    const { service, db } = build();
    const snap = await service.computeNightly(ORG, NOW);
    const usage = snap.usage as Record<string, any>;
    const replies = db.calls.find((c) => /AS cur,/.test(c) && /FROM messages m/.test(c))!;
    expect(replies).toContain("m.metadata->>'sentBy' = 'system_agent'");
    expect(replies).toContain("NOT LIKE 'playground_instance_%'");
    expect(db.calls.some((c) => /sender_type = 'ai'/.test(c))).toBe(false);
    expect(usage.replies7d).toBe(AI_REPLY_ROWS.cur);
    expect(usage.repliesPrev7d).toBe(AI_REPLY_ROWS.prev);
    expect(usage.repliesExact).toBe(false);
    expect(usage.costPerReply).toBeCloseTo(1.2 / 135, 4);
    expect(usage.cacheHitPct).toBe(60);
  });

  it('samples reply language from both trace locations and classifies script / register per language', async () => {
    const { service, db } = build();
    const snap = await service.computeNightly(ORG, NOW);
    const lang = (snap.usage as Record<string, any>).language;
    const sample = db.calls.find((c) => /AS plain_english/.test(c))!;
    expect(sample).toContain("m.metadata->>'sentBy' = 'system_agent'");
    expect(sample).toContain("coalesce(m.metadata->'decisionTrace'->>'language', m.metadata->'decisionTrace'->'pipeline'->'understand'->>'language', '')");
    expect(lang.sampled).toBe(135);
    expect(lang.byLanguage).toEqual({ hinglish: 100, english: 30, hindi: 5 });
    // Devanagari in hinglish/english (2 + 0) and Latin-only hindi (5 - 4) are script mismatches.
    expect(lang.scriptMismatch).toBe(3);
    expect(lang.hinglish).toBe(100);
    expect(lang.registerDefection).toBe(9);
    expect(lang.source).toBe('decisionTrace');
  });

  it('offers only human-agent replies as examples (never the bot, system or MCP sends), scrubbed', async () => {
    const { service, db } = build();
    const snap = await service.computeNightly(ORG, NOW);
    const examples = (snap.usage as Record<string, any>).language.examples as Array<Record<string, string>>;
    const q = db.calls.find((c) => /DISTINCT ON \(lang\)/.test(c))!;
    expect(q).toContain("COALESCE(m.metadata->>'sentBy', '') NOT IN ('system', 'system_agent', 'mcp')");
    expect(q).not.toMatch(/sender_type = 'ai'/);
    expect(examples).toHaveLength(1);
    expect(examples[0]).toMatchObject({ language: 'hinglish', conversationId: 'c1' });
    expect(examples[0].customerLine).toBe('rate batao [phone]');
    expect(examples[0].agentReply).toBe('[name], Makrana 180 per sqft hai ji');
  });

  it('skips the example query when no language was sampled', async () => {
    const { service, db } = build([{ match: /AS plain_english/, rows: [] }]);
    await service.computeNightly(ORG, NOW);
    expect(db.calls.some((c) => /DISTINCT ON \(lang\)/.test(c))).toBe(false);
  });

  it('scrubExample masks phones and titled names', () => {
    expect(scrubExample('Call me on +91 98765 43210 or 9876543210')).toBe('Call me on [phone] or [phone]');
    expect(scrubExample('Shri Verma asked for white marble')).toBe('[name] asked for white marble');
  });
});
