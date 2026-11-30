import {
  isKeepEdit,
  keepEditCuts,
  keepEditEstimate,
  keepEditPlan,
  keepEditSettings,
  scriptFromTranscript,
} from './studio-keep-edit.util';
import {
  mergeLanguages,
  nextTranslationAction,
  pickTranslationProvider,
  pollDelayMs,
  resolveTarget,
  translatedTitle,
  translateQuote,
  ELEVENLABS_DUB_USD_PER_MIN,
  TRANSLATE_GIVE_UP_MS,
} from './studio-translate.util';
import {
  heygenLanguageNames,
  heygenTranslationId,
} from './heygen-translation.provider';

describe('keep edit ("Edit my video")', () => {
  it('is a custom camera project with keepEdit in settings.build', () => {
    expect(isKeepEdit({ mode: 'custom', settings: keepEditSettings() })).toBe(true);
    expect(isKeepEdit({ mode: 'on_camera', settings: keepEditSettings() })).toBe(false);
    expect(isKeepEdit({ mode: 'custom', settings: { build: { presenter: 'camera' } } })).toBe(false);
    expect(isKeepEdit({ mode: 'custom', settings: null })).toBe(false);
  });

  it('keeps the whole video as one A-roll piece', () => {
    expect(keepEditCuts('t1', 42.5, [])).toEqual([
      { takeId: 't1', srcInMs: 0, srcOutMs: 42500, lineId: 'l1' },
    ]);
    // Length unknown: up to the last word heard.
    expect(keepEditCuts('t1', 0, [{ w: 'hi', start: 0, end: 3.2 }])[0].srcOutMs).toBe(3200);
    expect(keepEditCuts('t1', 0, [])).toEqual([]);
  });

  it('makes script lines from what was heard (sentence, pause or 14 words)', () => {
    const words = [
      { w: 'Namaste', start: 0, end: 0.4 },
      { w: 'dosto.', start: 0.5, end: 0.9 },
      { w: 'Aaj', start: 1, end: 1.2 },
      { w: 'marble', start: 1.3, end: 1.6 },
      { w: 'dekhte', start: 3, end: 3.3 },
      { w: 'hain', start: 3.4, end: 3.6 },
    ];
    const s = scriptFromTranscript(words, { title: 'Demo', language: 'hi' });
    expect(s.lines.map((l) => l.text)).toEqual(['Namaste dosto.', 'Aaj marble', 'dekhte hain']);
    expect(s.lines[0].role).toBe('hook');
    expect(s.language).toBe('hi');
    expect(s.brollSlots).toEqual([]);
    const empty = scriptFromTranscript([], { title: 'Demo', language: 'en' });
    expect(empty.lines).toEqual([{ id: 'l1', text: 'Demo', role: 'body', estSeconds: 1 }]);
  });

  it('plans every line from the one take and costs nothing extra', () => {
    const s = scriptFromTranscript(
      [
        { w: 'One.', start: 0, end: 1 },
        { w: 'Two.', start: 2, end: 3 },
      ],
      { title: 'x', language: 'en' },
    );
    const plan = keepEditPlan(s, 't1', 10);
    expect(plan.bestTakeId).toBe('t1');
    expect(plan.lines).toHaveLength(2);
    expect(keepEditEstimate().totalUsd).toBe(0);
  });
});

describe('translation languages', () => {
  it('keeps only what HeyGen offers and adds its dialects', () => {
    const list = mergeLanguages(['English', 'Hindi', 'Hindi (India)']);
    const en = list.find((l) => l.id === 'en')!;
    expect(en.heygen).toBe('English');
    expect(list.find((l) => l.id === 'es')?.heygen).toBeUndefined();
    // Spanish stays for ElevenLabs dubbing (voice only).
    expect(list.find((l) => l.id === 'es')?.elevenlabs).toBe('es');
    const dialect = list.find((l) => l.id === 'Hindi (India)')!;
    expect(dialect.code).toBe('hi');
    expect(resolveTarget('EN', list)?.heygen).toBe('English');
    expect(resolveTarget('hindi (india)', list)?.heygen).toBe('Hindi (India)');
    expect(resolveTarget('klingon', list)).toBeNull();
  });

  it('without HeyGen offers only dubbing languages', () => {
    const list = mergeLanguages(null);
    expect(list.every((l) => !l.heygen && !!l.elevenlabs)).toBe(true);
    expect(list.find((l) => l.id === 'mr')).toBeUndefined();
  });

  it('names the new project after the language', () => {
    expect(translatedTitle('Marble tour', 'English')).toBe('Marble tour (English)');
    expect(translatedTitle('Marble tour (Hindi)', 'English')).toBe('Marble tour (English)');
    expect(translatedTitle('x'.repeat(250), 'English').length).toBe(200);
  });

  it('reads HeyGen answers in either envelope', () => {
    expect(heygenLanguageNames({ data: { available_on_current_plan: ['English', 'Hindi'] } })).toEqual(['English', 'Hindi']);
    expect(heygenLanguageNames({ languages: [{ name: 'French' }] })).toEqual(['French']);
    expect(heygenTranslationId({ data: { video_translation_id: 'abc123' } })).toBe('abc123');
    expect(heygenTranslationId({ video_translation_ids: ['x1'] })).toBe('x1');
    expect(heygenTranslationId({})).toBeNull();
  });
});

describe('translation cost and provider', () => {
  it('HeyGen is paid from the HeyGen plan: 0 Leadhood credits', async () => {
    const q = await translateQuote({ seconds: 90, targets: 2, provider: 'heygen', dryRun: false });
    expect(q).toMatchObject({ costKind: 'own_plan', totalUsd: 0, minutes: 1.5, planMinutes: 3 });
  });

  it('ElevenLabs dubbing is priced at Dubbing v2 ($2.20 a minute), per minute and language', async () => {
    expect(ELEVENLABS_DUB_USD_PER_MIN).toBe(2.2);
    const q = await translateQuote({ seconds: 120, targets: 2, provider: 'elevenlabs', dryRun: false });
    expect(q.costKind).toBe('paid');
    expect(q.perLanguageUsd).toBeCloseTo(4.4, 5);
    expect(q.totalUsd).toBeCloseTo(8.8, 5);
    expect(q.ownKey).toBeUndefined();
  });

  it('a System Console price override sets the quote (the charge reads the same number)', async () => {
    const priceUsd = jest.fn().mockResolvedValue(3);
    const q = await translateQuote({ seconds: 120, targets: 2, provider: 'elevenlabs', dryRun: false, priceUsd });
    expect(priceUsd).toHaveBeenCalledWith(120, 4.4);
    expect(q.perLanguageUsd).toBe(3);
    expect(q.totalUsd).toBe(6);
  });

  it('a failed or empty price read keeps the table price', async () => {
    const failing = await translateQuote({
      seconds: 60, targets: 1, provider: 'elevenlabs', dryRun: false,
      priceUsd: () => Promise.reject(new Error('down')),
    });
    expect(failing.perLanguageUsd).toBeCloseTo(2.2, 5);
    const zero = await translateQuote({
      seconds: 60, targets: 1, provider: 'elevenlabs', dryRun: false,
      priceUsd: () => Promise.resolve(0),
    });
    expect(zero.perLanguageUsd).toBeCloseTo(2.2, 5);
  });

  it("the org's own ElevenLabs key: the vendor price is shown, 0 Leadhood credits", async () => {
    const q = await translateQuote({ seconds: 60, targets: 1, provider: 'elevenlabs', dryRun: false, ownKey: true });
    expect(q).toMatchObject({ costKind: 'paid', ownKey: true });
    expect(q.totalUsd).toBeCloseTo(2.2, 5);
    expect(q.note).toMatch(/own ElevenLabs key/);
  });

  it('a dry run is free', async () => {
    expect((await translateQuote({ seconds: 600, targets: 3, provider: 'elevenlabs', dryRun: true })).totalUsd).toBe(0);
  });

  it('lip sync needs HeyGen; voice only falls back to ElevenLabs', () => {
    expect(pickTranslationProvider({ lipSync: true, heygen: true, elevenlabs: true }).provider).toBe('heygen');
    expect(pickTranslationProvider({ lipSync: true, heygen: false, elevenlabs: true })).toMatchObject({
      provider: null,
      why: expect.stringContaining('Lip sync needs HeyGen'),
    });
    expect(pickTranslationProvider({ lipSync: true, asked: 'elevenlabs', heygen: true, elevenlabs: true }).provider).toBeNull();
    expect(pickTranslationProvider({ lipSync: false, heygen: false, elevenlabs: true }).provider).toBe('elevenlabs');
    expect(pickTranslationProvider({ lipSync: false, heygen: true, elevenlabs: true }).provider).toBe('heygen');
    expect(pickTranslationProvider({ lipSync: false, heygen: false, elevenlabs: false }).provider).toBeNull();
  });
});

describe('translation job state machine', () => {
  it('sends a queued row, polls a translating one, imports an importing one', () => {
    expect(nextTranslationAction({ status: 'queued' }).kind).toBe('submit');
    expect(nextTranslationAction({ status: 'translating', providerJobId: 'j', submittedAt: new Date() }).kind).toBe('poll');
    expect(nextTranslationAction({ status: 'importing' }).kind).toBe('import');
    expect(nextTranslationAction({ status: 'done' }).kind).toBe('stop');
    expect(nextTranslationAction({ status: 'failed' }).kind).toBe('stop');
  });

  it('never sends twice: a row left in submitting without a job id fails', () => {
    expect(nextTranslationAction({ status: 'submitting' }).kind).toBe('fail');
    expect(nextTranslationAction({ status: 'submitting', providerJobId: 'j' }).kind).toBe('poll');
  });

  it('gives up after hours of waiting', () => {
    const sent = new Date(Date.now() - TRANSLATE_GIVE_UP_MS - 1000);
    expect(nextTranslationAction({ status: 'translating', providerJobId: 'j', submittedAt: sent }).kind).toBe('fail');
    expect(nextTranslationAction({ status: 'translating' }).kind).toBe('fail');
  });

  it('polls every 30 s, then slower, at most every 2 minutes', () => {
    expect(pollDelayMs(0)).toBe(30_000);
    expect(pollDelayMs(1)).toBe(60_000);
    expect(pollDelayMs(10)).toBe(120_000);
  });
});
