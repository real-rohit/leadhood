import {
  applyCaptionScript,
  cachedScript,
  captionScriptTarget,
  cleanScriptWord,
  lexiconAnswers,
  mergeScriptCache,
  parseScriptReply,
  wordsToConvert,
} from './studio-caption-script.util';

const w = (text: string, startMs: number) => ({ text, startMs, endMs: startMs + 300 });

describe('caption writing (captionScript)', () => {
  const line = [w('और', 0), w('असली', 300), w('काम', 600), w('पीछे,', 900), w('marble', 1200), w('रह', 1500)];

  it('applies only to roman / native, native only for a Hindi video', () => {
    expect(captionScriptTarget('auto', 'hi')).toBeNull();
    expect(captionScriptTarget(undefined, 'hi')).toBeNull();
    expect(captionScriptTarget('roman', 'en')).toBe('roman');
    expect(captionScriptTarget('native', 'en')).toBeNull();
    expect(captionScriptTarget('native', 'hinglish')).toBe('native');
  });

  it('asks only for Devanagari words not known yet (Roman words never sent)', () => {
    expect(wordsToConvert(line, 'roman', { असली: 'asli' })).toEqual(['और', 'काम', 'पीछे', 'रह']);
    const { known, unknown } = lexiconAnswers(['और', 'काम', 'पीछे'], 'roman');
    expect(known).toEqual({ और: 'aur', काम: 'kaam' });
    expect(unknown).toEqual(['पीछे']);
  });

  it('keeps word count, times and punctuation; unknown words stay as heard', () => {
    const out = applyCaptionScript(line, 'roman', { असली: 'asli', काम: 'kaam', पीछे: 'peeche' });
    expect(out.map((x) => x.text)).toEqual(['aur', 'asli', 'kaam', 'peeche,', 'marble', 'रह']);
    expect(out.map((x) => [x.startMs, x.endMs])).toEqual(line.map((x) => [x.startMs, x.endMs]));
    expect(out[4]).toBe(line[4]);
  });

  it('reads the AI reply and falls back word by word', () => {
    const asked = ['असली', 'काम', 'पीछे', 'जाता'];
    expect(parseScriptReply('{"words":["asli","kaam","peeche","jaata"]}', asked, 'roman')).toEqual({
      असली: 'asli',
      काम: 'kaam',
      पीछे: 'peeche',
      जाता: 'jaata',
    });
    // Two words, Devanagari left in, empty: those words stay as heard.
    expect(parseScriptReply('```json\n["asli","kaam karo","पीछे",""]\n```', asked, 'roman')).toEqual({
      असली: 'asli',
      काम: 'काम',
      पीछे: 'पीछे',
      जाता: 'जाता',
    });
  });

  it('gives nothing on a wrong-length or broken reply', () => {
    expect(parseScriptReply('["asli","kaam"]', ['असली', 'काम', 'पीछे'], 'roman')).toEqual({});
    expect(parseScriptReply('not json', ['असली'], 'roman')).toEqual({});
    expect(parseScriptReply({ nope: 1 }, ['असली'], 'roman')).toEqual({});
  });

  it('native: Hindi words to Devanagari, English and brand words stay Roman', () => {
    expect(cleanScriptWord('kitchen', 'kitchen', 'native')).toBe('kitchen');
    expect(cleanScriptWord('asli', 'असली', 'native')).toBe('असली');
    expect(cleanScriptWord('asli', 'asli असली', 'native')).toBeNull();
    const words = [w('aur', 0), w('KA', 300), w('kitchen', 600), w('asli', 900)];
    const out = applyCaptionScript(words, 'native', { kitchen: 'kitchen', asli: 'असली' });
    expect(out.map((x) => x.text)).toEqual(['और', 'KA', 'kitchen', 'असली']);
  });

  it('reads and merges the cache safely', () => {
    expect(cachedScript({ captionScript: { roman: { काम: 'kaam', bad: 3 } } }, 'roman')).toEqual({ काम: 'kaam' });
    expect(cachedScript(null, 'roman')).toEqual({});
    expect(mergeScriptCache({ a: 'x' }, { b: 'y' })).toEqual({ a: 'x', b: 'y' });
  });
});
