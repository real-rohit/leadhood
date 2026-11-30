import type { StudioScript, TimelineV1 } from '../studio.types.js';
import { fixCaptionWords, mergeEditedScript } from './studio-agent-script.util.js';

const script: StudioScript = {
  title: 'Marble kitchen',
  hook: 'Your kitchen deserves this',
  lines: [
    { id: 'l1', text: 'Your kitchen deserves this', role: 'hook', estSeconds: 2 },
    { id: 'l2', text: 'Italian marble, cut to size', role: 'body', estSeconds: 2 },
    { id: 'l3', text: 'Call us today', role: 'cta', estSeconds: 1 },
  ],
  brollSlots: [
    { id: 's1', lineId: 'l2', kind: 'product_photo', description: 'Marble slab close up' },
    { id: 's2', lineId: 'l3', kind: 'product_photo', description: 'Showroom' },
  ],
  cta: 'Call us today',
  hashtags: ['#marble'],
  language: 'en',
  estSeconds: 5,
};

describe('studio agent: script edits', () => {
  it('"Hindi mein kar do": lines translated, ids and scenes kept, language set', () => {
    const next = mergeEditedScript(
      script,
      {
        hook: 'आपकी रसोई इसकी हक़दार है',
        cta: 'आज ही कॉल करें',
        lines: [
          { id: 'l1', text: 'आपकी रसोई इसकी हक़दार है', role: 'hook' },
          { id: 'l2', text: 'इटैलियन मार्बल, नाप से कटा', role: 'body' },
          { id: 'l3', text: 'आज ही कॉल करें', role: 'cta' },
        ],
        scenes: [{ id: 's1', description: 'मार्बल स्लैब क्लोज़ अप' }],
      },
      'hi',
    );
    expect(next.language).toBe('hi');
    expect(next.lines.map((l) => l.id)).toEqual(['l1', 'l2', 'l3']);
    expect(next.brollSlots.map((s) => [s.id, s.lineId])).toEqual([['s1', 'l2'], ['s2', 'l3']]);
    expect(next.brollSlots[0].description).toBe('मार्बल स्लैब क्लोज़ अप');
    expect(next.brollSlots[1].description).toBe('Showroom');
    expect(next.editedByUser).toBe(true);
  });

  it('shorten: a dropped line moves its scene to the line at the same place', () => {
    const next = mergeEditedScript(script, { lines: [{ id: 'l1', text: 'Your kitchen deserves this' }, { id: 'l3', text: 'Call us' }] }, null);
    expect(next.lines.map((l) => l.id)).toEqual(['l1', 'l3']);
    expect(next.brollSlots.find((s) => s.id === 's1')?.lineId).toBe('l3');
    expect(next.language).toBe('en');
  });

  it('new or repeated ids get fresh ones; an empty answer keeps the old script', () => {
    const next = mergeEditedScript(script, { lines: [{ id: 'l1', text: 'A' }, { id: 'l1', text: 'B' }, { text: 'C' }] }, null);
    expect(new Set(next.lines.map((l) => l.id)).size).toBe(3);
    expect(mergeEditedScript(script, { lines: [] }, 'hi')).toEqual({ ...script, language: 'hi' });
  });
});

describe('studio agent: caption fix', () => {
  const timeline = {
    version: 1,
    captions: {
      styleId: 'bold_pop',
      words: [
        { text: 'Helo', startMs: 0, endMs: 300 },
        { text: 'friends,', startMs: 300, endMs: 700 },
        { text: 'helo!', startMs: 5000, endMs: 5400 },
      ],
    },
  } as unknown as TimelineV1;

  it('replaces every match, keeping trailing punctuation and timing', () => {
    const out = fixCaptionWords(timeline, 'helo', 'hello', null);
    expect(out.count).toBe(2);
    expect(out.timeline.captions!.words.map((w) => w.text)).toEqual(['hello', 'friends,', 'hello!']);
    expect(timeline.captions!.words[0].text).toBe('Helo');
  });

  it('only the one nearest atMs, and phrases', () => {
    expect(fixCaptionWords(timeline, 'helo', 'hello', 4800).timeline.captions!.words.map((w) => w.text)).toEqual(['Helo', 'friends,', 'hello!']);
    const phrase = fixCaptionWords(timeline, 'helo friends', 'hi all', null);
    expect(phrase.count).toBe(1);
    expect(phrase.timeline.captions!.words[0]).toEqual({ text: 'hi all,', startMs: 0, endMs: 700 });
    expect(fixCaptionWords(timeline, 'missing', 'x', null).count).toBe(0);
  });
});
