import { assistCacheKey, botHandlesChat, buildAssistPrompt, draftBlockFrom, isAssistIntent, LLM_INTENTS, RULE_ONLY_INTENTS, toolsForIntent } from './assistant-assist.util.js';
import { fixturePack } from './assistant-pack.fixture.js';

describe('assist intents', () => {
  it('rule-only vs model intents are disjoint and cover every intent', () => {
    for (const i of ['overview', 'next_step', 'price', 'products', 'call_prep', 'follow_up', 'template', 'timeline', 'stock'] as const) {
      expect(RULE_ONLY_INTENTS.has(i)).toBe(true);
      expect(LLM_INTENTS.has(i)).toBe(false);
    }
    for (const i of ['reply', 'objection', 'coach'] as const) expect(LLM_INTENTS.has(i)).toBe(true);
    expect(isAssistIntent('reply')).toBe(true);
    expect(isAssistIntent('nope')).toBe(false);
  });

  it('maps intents to rule tools (rule cards first, ≤ 1 model call later)', () => {
    expect(toolsForIntent('overview')).toEqual(['next_move', 'lead_dossier']);
    expect(toolsForIntent('objection')).toEqual(['objection_help', 'next_move']);
    expect(toolsForIntent('template')).toEqual(['send_template_pick']);
    expect(toolsForIntent('stock')).toEqual(['stock_lookup']);
  });

  it('cache key changes with the lead version and the inputs', () => {
    const base = { leadId: 'l1', intent: 'reply', version: 'v1', messageText: 'rate?' };
    const k = assistCacheKey(base);
    expect(k).toHaveLength(24);
    expect(assistCacheKey(base)).toBe(k);
    expect(assistCacheKey({ ...base, version: 'v2' })).not.toBe(k);
    expect(assistCacheKey({ ...base, currentDraft: 'hi' })).not.toBe(k);
  });

  it('AI-active chat → bot handles it (no reply suggestion)', () => {
    expect(botHandlesChat(fixturePack({ card: { ...fixturePack().card, aiStatus: 'active' } }))).toBe(true);
    expect(botHandlesChat(fixturePack())).toBe(false);
  });

  it('prompt: static English system part, customer language rule, never a price', () => {
    const { system, user } = buildAssistPrompt({ intent: 'reply', pack: fixturePack(), messageText: 'rate kya hai', memberName: 'Ravi', businessName: 'Stone eXpert' });
    expect(system).toContain('never invent a price');
    expect(system).toContain('Hinglish');
    expect(user).toContain('Customer message to answer: "rate kya hai"');
    expect(user).toContain('Business: Stone eXpert');
    expect(buildAssistPrompt({ intent: 'objection', pack: fixturePack() }).system).toContain('objection');
  });

  it('draft block has no hold and flags numbers', () => {
    const b = draftBlockFrom(fixturePack(), 'Ji, rate ₹120 hai', 'why', 'k', true);
    expect(b).toMatchObject({ type: 'draft', actionId: null, hasNumber: true, cacheKey: 'k' });
    if (b.type === 'draft') expect(b.variants[0].language).toBe('hinglish');
  });
});
