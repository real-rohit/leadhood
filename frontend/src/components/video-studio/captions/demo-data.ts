/**
 * Mock Timeline v1 for the captions demo page and the unit tests: a 14 s marble Reel script
 * with word timings like STT returns, AI keywords and every overlay kind.
 */
import type { CaptionTimelineInput, PresetId, TimelineWord } from './core/types';

const SCRIPT: [string, number][] = [
  ['Looking', 260], ['for', 140], ['real', 220], ['Italian', 380], ['marble?', 480],
  ['Statuario', 520], ['slabs', 300], ['just', 200], ['landed', 360], ['in', 120], ['Kishangarh.', 640],
  ['Only', 260], ['₹450', 520], ['per', 160], ['sqft', 380], ['this', 180], ['week.', 420],
  ['Polished,', 460], ['cut', 220], ['to', 100], ['size', 300], ['and', 140], ['delivered', 420], ['in', 120], ['7', 260], ['days.', 380],
  ['Book', 260], ['a', 80], ['free', 300], ['site', 260], ['visit', 320], ['today!', 520],
];

/** Small natural pauses: longer after sentence ends. */
export const DEMO_WORDS: TimelineWord[] = (() => {
  let t = 300;
  return SCRIPT.map(([text, dur]) => {
    const word = { text, startMs: t, endMs: t + dur };
    t += dur + (/[.?!]$/.test(text) ? 260 : 40);
    return word;
  });
})();

export const DEMO_KEYWORDS = ['Italian marble', 'Statuario', 'Kishangarh', 'free site visit'];

const lastEnd = DEMO_WORDS[DEMO_WORDS.length - 1].endMs;

export function demoTimeline(styleId: PresetId | string = 'pop'): CaptionTimelineInput {
  return {
    version: 1,
    aspect: '9:16',
    fps: 30,
    durationMs: lastEnd + 3600,
    captions: { styleId, words: DEMO_WORDS.map((w) => ({ ...w })), keywords: [...DEMO_KEYWORDS], options: {} },
    overlays: [
      { kind: 'logo', atMs: 0, durMs: 1400, props: { text: 'SHREE STONE' } },
      { kind: 'lower_third', atMs: 1700, durMs: 3200, props: { title: 'Statuario Extra', subtitle: 'Kishangarh · Ready stock' } },
      { kind: 'cta', atMs: lastEnd + 500, durMs: 3100, props: { title: 'Book a free site visit', subtitle: 'Samples at your door in 48 hours', button: 'WhatsApp us', footer: 'Shree Stone · Kishangarh' } },
    ],
    brand: { name: 'Shree Stone' },
  };
}
