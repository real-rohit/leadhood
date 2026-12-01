import { AssistantDirectiveRestateService, parseRestateJson, RESTATE_MAX_CALLS } from './assistant-directive-restate.service.js';

const base = {
  text: 'Call the UAE leads today',
  reach: 2,
  reachNames: ['Rahul', 'Priya'],
  leadNames: ['Sharma ji'],
  leadCount: 5,
  schedule: 'once' as const,
  startHour: 9,
  answers: [],
  modelAllowed: true,
  callsUsed: 0,
};

describe('parseRestateJson', () => {
  it('reads plain and fenced JSON and trims lists to the caps', () => {
    expect(parseRestateJson('{"text":"Call 5 UAE leads","plan":["a","b","c","d","e"],"asks":["x","y","z"]}')).toEqual({
      text: 'Call 5 UAE leads',
      plan: ['a', 'b', 'c', 'd'],
      asks: ['x', 'y'],
    });
    expect(parseRestateJson('```json\n{"text":"ok"}\n```')).toEqual({ text: 'ok', plan: [], asks: [] });
    expect(parseRestateJson('nope')).toBeNull();
    expect(parseRestateJson('{"plan":[]}')).toBeNull();
  });
});

describe('AssistantDirectiveRestateService', () => {
  it('uses the model when allowed and stores the model name', async () => {
    const aiCore = {
      getSettings: jest.fn(async () => ({})),
      generateForService: jest.fn(async () => ({ text: '{"text":"Call 5 UAE leads today","plan":["Call each"],"asks":["By when?"]}', provider: 'gemini', model: 'gemini-3.1-flash-lite' })),
    };
    const svc = new AssistantDirectiveRestateService(aiCore as any, { assertAllowed: jest.fn(async () => undefined) } as any);
    const r = await svc.restate('org', 'u', base);
    expect(r.by).toBe('model');
    expect(r.model).toBe('gemini-3.1-flash-lite');
    expect(r.asks).toEqual(['By when?']);
    expect(aiCore.generateForService).toHaveBeenCalledTimes(1);
    expect(String((aiCore.generateForService.mock.calls as any[])[0][2][0].content)).toContain('Rahul, Priya');
  });

  it('falls back to the rule restatement when the switch is off, over the cap, over budget or on error', async () => {
    const aiCore = { getSettings: jest.fn(async () => ({})), generateForService: jest.fn(async () => ({ text: '{"text":"x"}' })) };
    const svc = new AssistantDirectiveRestateService(aiCore as any, { assertAllowed: jest.fn(async () => undefined) } as any);
    expect((await svc.restate('org', 'u', { ...base, modelAllowed: false })).by).toBe('rule');
    expect((await svc.restate('org', 'u', { ...base, callsUsed: RESTATE_MAX_CALLS })).by).toBe('rule');
    expect(aiCore.generateForService).not.toHaveBeenCalled();

    const broke = new AssistantDirectiveRestateService(
      { getSettings: jest.fn(async () => ({})), generateForService: jest.fn(async () => { throw new Error('boom'); }) } as any,
      { assertAllowed: jest.fn(async () => undefined) } as any,
    );
    const r = await broke.restate('org', 'u', base);
    expect(r.by).toBe('rule');
    expect(r.text).toBe('For 2 members, 5 leads: Call the UAE leads today');

    const overBudget = new AssistantDirectiveRestateService(aiCore as any, { assertAllowed: jest.fn(async () => { throw new Error('over budget'); }) } as any);
    expect((await overBudget.restate('org', 'u', base)).by).toBe('rule');
    expect(aiCore.generateForService).not.toHaveBeenCalled();
  });

  it('never re-asks once the manager answered', async () => {
    const aiCore = {
      getSettings: jest.fn(async () => ({})),
      generateForService: jest.fn(async () => ({ text: '{"text":"ok","plan":[],"asks":["again?"]}' })),
    };
    const svc = new AssistantDirectiveRestateService(aiCore as any, undefined);
    const r = await svc.restate('org', 'u', { ...base, answers: ['Today'] });
    expect(r.asks).toEqual([]);
    expect(r.answers).toEqual(['Today']);
  });
});
