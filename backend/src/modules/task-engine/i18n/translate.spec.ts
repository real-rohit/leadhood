import { MESSAGES } from './messages.js';
import { TeError, joinLinesIn, lateLabelIn, tr } from './translate.js';

describe('Task Engine translations', () => {
  it('English by default, Hindi / Hinglish on request', () => {
    expect(tr(null, 'task.notFound')).toBe('Task not found');
    expect(tr('hinglish', 'task.notFound')).toBe('Kaam nahi mila');
    expect(tr('hindi', 'task.notFound')).toBe('काम नहीं मिला');
  });

  it('fills params, including ones built per language', () => {
    expect(tr('english', 'delegation.tooMany', { n: 20 })).toBe(
      'Up to 20 tasks at a time',
    );
    expect(
      tr('hindi', 'common.list', {
        list: (lang) => tr(lang, 'rules.pickNext', { n: 1 }),
      }),
    ).toBe('नियम 1: अगला चरण चुनें');
  });

  it('every message has all three languages and the same {params}', () => {
    const params = (t: string) =>
      [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [key, entry] of Object.entries(MESSAGES)) {
      // The other app languages come from locale files (shared/i18n/app-languages.spec.ts).
      for (const lang of ['english', 'hindi', 'hinglish'] as const) {
        expect([key, lang, entry[lang].trim().length > 0]).toEqual([
          key,
          lang,
          true,
        ]);
        expect([key, lang, params(entry[lang])]).toEqual([
          key,
          lang,
          params(entry.english),
        ]);
      }
    }
  });

  it('lateness and capped lists in each language', () => {
    expect(lateLabelIn('english', 1)).toBe('1 hour');
    expect(lateLabelIn('english', 5)).toBe('5 hours');
    expect(lateLabelIn('hinglish', 5)).toBe('5 ghante');
    expect(lateLabelIn('english', 24)).toBe('1 day');
    expect(lateLabelIn('hindi', 73)).toBe('3 दिन');
    expect(joinLinesIn('english', ['a', 'b', 'c'], 2)).toBe(
      'a\nb\n…and 1 more',
    );
    expect(joinLinesIn('hinglish', ['a'])).toBe('a');
  });

  it('a TeError speaks English to MCP and logs, and translates for people', () => {
    const err = new TeError('task.notYours', {}, 'forbidden');
    expect(err.getStatus()).toBe(403);
    expect(err.message).toBe('This task is not assigned to you');
    expect((err.translated('hindi').getResponse() as any).message).toBe(
      'यह काम आपके पास नहीं है',
    );
  });
});
