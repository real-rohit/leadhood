import { AssistantCoachService, battlecardPoints, coachIntent, customerLanguageOf } from './assistant-coach.service.js';
import { fakeRedis, LEAD_ID, ORG_ID, USER_ID, wsdPack } from './assistant-ws-d.fixture.js';

const viewer = { organizationId: ORG_ID, userId: USER_ID, role: 'agent' };

function make(opts: { text?: string; pack?: ReturnType<typeof wsdPack>; fail?: boolean; books?: unknown[]; cards?: unknown[] } = {}) {
  const redis = fakeRedis();
  const generateForService = jest.fn(async () => {
    if (opts.fail) throw new Error('aborted');
    return { text: opts.text ?? '{"say":[{"text":"Ji, quality aur same-lot ki guarantee hai","why":"Value before price"},{"text":"Ek sample bhej doon?","why":"Next step"}],"avoid":["Discount ka promise"]}' };
  });
  const execute = jest.fn(async (q: any) => {
    const text = JSON.stringify(q?.queryChunks ?? q ?? '');
    if (text.includes('objection_playbooks')) return opts.books ?? [{ id: 'pb1', objection_type: 'price mehenga', response_framework: 'Acknowledge → Reframe value', goal: 'Keep it', instructions: 'mehenga costly' }];
    if (text.includes('competitor_battlecards')) return opts.cards ?? [];
    if (text.includes('timezone')) return [{ timezone: 'Asia/Kolkata' }];
    return [];
  });
  const moduleRef = { get: () => ({ generateForService }) } as any;
  const context = { languageOf: async () => 'english', member: async () => ({ name: 'Ravi', aiAgent: true, role: 'agent', blocked: false }) } as any;
  const leads = { pack: jest.fn(async () => opts.pack ?? wsdPack()), version: async () => 'v1' } as any;
  const select = () => ({ from: () => ({ where: () => ({ limit: async () => [{ settings: {} }] }) }) });
  const svc = new AssistantCoachService({ db: { execute, select } } as any, redis as any, moduleRef, context, leads);
  return { svc, generateForService, redis, leads };
}

describe('coach helpers', () => {
  it('intent from signals when none is given', () => {
    expect(coachIntent(undefined, ['objection'])).toBe('objection');
    expect(coachIntent('', ['price_ask'])).toBe('price');
    expect(coachIntent(undefined, ['buying_signal'])).toBe('close');
    expect(coachIntent('Reply', [])).toBe('reply');
  });
  it('customer language: the pack, else their messages, else other', () => {
    expect(customerLanguageOf(wsdPack())).toBe('hinglish');
    expect(customerLanguageOf(wsdPack({ language: 'other', lastMessages: [{ id: 'a', from: 'customer', at: '', text: 'रेट क्या है', kind: 'text' }] }))).toBe('hindi');
    expect(customerLanguageOf(wsdPack({ language: 'other', lastMessages: [] }))).toBe('other');
  });
  it('battlecard points from jsonb', () => {
    expect(battlecardPoints(['a', '', 'b'])).toEqual(['a', 'b']);
    expect(battlecardPoints('one')).toEqual(['one']);
    expect(battlecardPoints(null)).toEqual([]);
  });
});

describe('AssistantCoachService.coach', () => {
  it('one model call → a sendable coach card in the customer language, cached 6 h', async () => {
    const { svc, generateForService } = make();
    const out = await svc.coach(viewer, { leadId: LEAD_ID });
    expect(out.block?.type).toBe('coach');
    expect(out.block?.intent).toBe('objection');
    expect(out.block?.sendable).toBe(true);
    expect(out.block?.say).toHaveLength(2);
    expect(out.block?.say[0].lang).toBe('hinglish');
    expect(out.block?.avoid).toEqual(['Discount ka promise']);
    expect(out.block?.sources.map((s) => s.type)).toEqual(['message', 'rule']);
    expect(generateForService).toHaveBeenCalledWith(ORG_ID, 'staff_assistant_coach', expect.any(Array), expect.any(String), expect.objectContaining({ forceJson: true }));
    const again = await svc.coach(viewer, { leadId: LEAD_ID });
    expect(again.cached).toBe(true);
    expect(generateForService).toHaveBeenCalledTimes(1);
  });

  it('suppressed when the last customer message has no text (photo / untranscribed voice)', async () => {
    for (const last of [
      { id: 'p', from: 'customer' as const, at: '', text: '[image]', kind: 'photo' as const },
      { id: 'v', from: 'customer' as const, at: '', text: '[voice note, not transcribed]', kind: 'voice' as const },
    ]) {
      const { svc, generateForService } = make({ pack: wsdPack({ lastMessages: [last] }) });
      const out = await svc.coach(viewer, { leadId: LEAD_ID });
      expect(out.block).toBeNull();
      expect(out.note).toMatch(/no text/);
      expect(generateForService).not.toHaveBeenCalled();
    }
  });

  it('a transcribed voice note is answered', async () => {
    const { svc } = make({ pack: wsdPack({ lastMessages: [{ id: 'v', from: 'customer', at: '', text: '[voice note] rate kya hai', kind: 'voice' }] }) });
    expect((await svc.coach(viewer, { leadId: LEAD_ID })).block?.type).toBe('coach');
  });

  it('model down → no card, a note (never throws); price lines are dropped', async () => {
    const down = make({ fail: true });
    expect(await down.svc.coach(viewer, { leadId: LEAD_ID })).toEqual({ block: null, cached: false, note: expect.stringMatching(/AI is busy/) });
    const priced = make({ text: '{"say":[{"text":"₹200 final hai","why":"x"}]}' });
    expect((await priced.svc.coach(viewer, { leadId: LEAD_ID })).block).toBeNull();
  });

  it('drills: max 3 a day, never cached', async () => {
    const { svc, generateForService } = make();
    for (let i = 0; i < 3; i++) expect((await svc.coach(viewer, { leadId: LEAD_ID, drill: true })).block?.intent).toBe('drill');
    const fourth = await svc.coach(viewer, { leadId: LEAD_ID, drill: true });
    expect(fourth.block).toBeNull();
    expect(fourth.note).toMatch(/Practice limit/);
    expect(generateForService).toHaveBeenCalledTimes(3);
  });

  it('precompute event fills the cache for a member with the agent on', async () => {
    const { svc, redis } = make();
    await svc.onPrecompute({ organizationId: ORG_ID, assignedUserId: USER_ID, leadId: LEAD_ID, messageId: 'm2' });
    expect([...redis.kv.keys()].some((k) => k.startsWith(`assistant:coach:${ORG_ID}:${LEAD_ID}:`))).toBe(true);
  });
});

describe('AssistantCoachService.objection', () => {
  it('structured card: playbook steps + 2 lines; model down keeps the playbook', async () => {
    const { svc } = make({ text: '{"say":["Samajh sakta hoon","Sample dekh lijiye?"]}' });
    const out = await svc.objection(viewer, { said: 'bahut mehenga hai', leadId: LEAD_ID });
    expect(out.block).toMatchObject({ type: 'objection', said: 'bahut mehenga hai', playbook: { id: 'pb1', steps: ['Acknowledge', 'Reframe value'] }, say: ['Samajh sakta hoon', 'Sample dekh lijiye?'] });
    const down = make({ fail: true });
    const fallback = await down.svc.objection(viewer, { said: 'bahut mehenga hai' });
    expect(fallback.block.playbook?.id).toBe('pb1');
    expect(fallback.block.say).toEqual([]);
    expect(fallback.note).toMatch(/AI is busy/);
  });

  it('names the battlecard when the customer names the competitor; no playbook → note', async () => {
    const { svc } = make({ books: [], cards: [{ id: 'bc1', competitor_name: 'RK Marbles', differentiators: ['Same-lot slabs'] }], text: '{"say":["a","b"]}' });
    const out = await svc.objection(viewer, { said: 'RK Marbles sasta de raha' });
    expect(out.block.battlecard).toEqual({ id: 'bc1', name: 'RK Marbles', points: ['Same-lot slabs'] });
    expect(out.note).toMatch(/No playbook/);
  });

  it('runTool for the hub returns the block and a compact result', async () => {
    const { svc } = make({ text: '{"say":["a","b"]}' });
    const r = await svc.runTool(viewer, 'objection_help', { objection: 'mehenga' });
    expect(r.blocks[0].type).toBe('objection');
    expect(r.result).toMatchObject({ say: ['a', 'b'], shown: true });
  });
});
