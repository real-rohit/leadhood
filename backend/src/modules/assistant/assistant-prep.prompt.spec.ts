import { buildCoachingPrompt, parseCoachingOutput } from './assistant-coaching.prompt.js';
import { PREP_BATCH_MAX, buildPrepPrompt, parsePrepOutput } from './assistant-prep.prompt.js';

describe('prep prompt (talking points)', () => {
  const lead = (i: number) => ({ leadId: `lead-${i}`, leadName: `Lead ${i}`, goal: 'Get a decision on PI 12', facts: ['Wants: Makrana'], promise: 'Send sample by Friday' });

  it('batches leads (capped) in the member language with no prices', () => {
    const { system, user } = buildPrepPrompt('hindi', Array.from({ length: 20 }, (_, i) => lead(i)));
    expect(system).toContain('Devanagari');
    expect(system).toMatch(/Never invent a price/);
    expect(user.match(/leadId=/g)?.length).toBe(PREP_BATCH_MAX);
    expect(user).toContain('Open promise: Send sample by Friday');
  });

  it('parses per lead, ignores unknown ids, accepts a bare single-lead reply', () => {
    const out = parsePrepOutput('{"leads":[{"leadId":"a","talkingPoints":["x","y","z","w"]},{"leadId":"zzz","talkingPoints":["q"]}]}', ['a', 'b']);
    expect(out.get('a')).toEqual(['x', 'y', 'z']);
    expect(out.has('zzz')).toBe(false);
    expect(parsePrepOutput('{"talkingPoints":["one"]}', ['solo']).get('solo')).toEqual(['one']);
    expect(parsePrepOutput('garbage', ['a']).size).toBe(0);
  });
});

describe('coaching digest prompt', () => {
  it('uses only the numbers given, with last week for comparison; private, no comparisons', () => {
    const { system, user } = buildCoachingPrompt('hinglish', {
      memberName: 'Ravi',
      period: '27 Oct – 2 Nov',
      calls: 42,
      talkMinutes: 130,
      repliesSent: 88,
      won: 2,
      lost: 1,
      objections: ['Price high'],
      previous: { calls: 30 },
    });
    expect(system).toMatch(/private/);
    expect(system).toMatch(/no comparison with other people/);
    expect(user).toContain('Calls: 42 (last week 30)');
    expect(user).toContain('Objections heard: Price high');
    expect(user).not.toContain('Connected %');
  });

  it('parses up to 4 lines', () => {
    expect(parseCoachingOutput('{"lines":["a","b","c","d","e"]}')).toEqual(['a', 'b', 'c', 'd']);
    expect(parseCoachingOutput('')).toEqual([]);
  });
});
