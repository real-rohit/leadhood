import { StudioCaptionScriptService } from './studio-caption-script.service';
import type { TimelineV1 } from './studio.types';

const w = (text: string, startMs: number) => ({ text, startMs, endMs: startMs + 300 });

function setup(reply: (prompt: string) => string | Promise<string>) {
  const saved: unknown[] = [];
  const db = {
    update: () => ({ set: (v: unknown) => ({ where: async () => saved.push(v) }) }),
  };
  const ai = { generateText: jest.fn(async (_o: string, _op: string, prompt: string) => ({ text: await reply(prompt) })) };
  const service = new StudioCaptionScriptService({ db } as never, ai as never);
  return { service, ai, saved };
}

const timeline = (words: Array<{ text: string; startMs: number; endMs: number }>) =>
  ({ captions: { words, styleId: 'bold_pop' } }) as unknown as TimelineV1;

const project = (over: Record<string, unknown> = {}) =>
  ({ id: 'p1', language: 'hinglish', settings: { captionScript: 'roman' }, timelineMeta: {}, ...over }) as never;

describe('StudioCaptionScriptService.forRender', () => {
  const words = [w('और', 0), w('असली', 300), w('काम', 600), w('पीछे', 900), w('kitchen', 1200)];
  const prev = process.env.VIDEO_STUDIO_AI_DRY_RUN;
  afterEach(() => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = prev;
  });

  it('writes the words in Roman letters with the same count and times, paid once', async () => {
    const { service, ai, saved } = setup(() => '{"words":["asli","peeche"]}');
    const out = await service.forRender('o1', project(), {}, timeline(words));
    const got = out.captions!.words;
    expect(got.map((x) => x.text)).toEqual(['aur', 'asli', 'kaam', 'peeche', 'kitchen']);
    expect(got.map((x) => [x.startMs, x.endMs])).toEqual(words.map((x) => [x.startMs, x.endMs]));
    expect(ai.generateText).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);
  });

  it('makes no AI call when the cache has every word', async () => {
    const { service, ai } = setup(() => '[]');
    const cached = project({ timelineMeta: { captionScript: { roman: { असली: 'asli', पीछे: 'peeche' } } } });
    const out = await service.forRender('o1', cached, {}, timeline(words));
    expect(out.captions!.words[1].text).toBe('asli');
    expect(ai.generateText).not.toHaveBeenCalled();
  });

  it('dry run: lexicon words only, no AI call', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'true';
    const { service, ai } = setup(() => '[]');
    const out = await service.forRender('o1', project(), {}, timeline(words));
    expect(out.captions!.words.map((x) => x.text)).toEqual(['aur', 'असली', 'kaam', 'पीछे', 'kitchen']);
    expect(ai.generateText).not.toHaveBeenCalled();
  });

  it('a wrong-length reply keeps the words as heard and is not asked again at once', async () => {
    const { service, ai } = setup(() => '["asli"]');
    const out = await service.forRender('o1', project(), {}, timeline(words));
    expect(out.captions!.words[1].text).toBe('असली');
    await service.forRender('o1', project(), {}, timeline(words));
    expect(ai.generateText).toHaveBeenCalledTimes(1);
  });

  it('two calls at once share one AI call', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { service, ai } = setup(async () => {
      await gate;
      return '{"words":["asli","peeche"]}';
    });
    const a = service.forRender('o1', project(), {}, timeline(words));
    const b = service.forRender('o1', project(), {}, timeline(words));
    release();
    await Promise.all([a, b]);
    expect(ai.generateText).toHaveBeenCalledTimes(1);
  });

  it('never fails the render, and auto leaves the timeline alone', async () => {
    const { service } = setup(() => {
      throw new Error('AI down');
    });
    const tl = timeline(words);
    const out = await service.forRender('o1', project(), {}, tl);
    expect(out.captions!.words[1].text).toBe('असली');
    const auto = await service.forRender('o1', project({ settings: {} }), {}, tl);
    expect(auto).toBe(tl);
  });
});
