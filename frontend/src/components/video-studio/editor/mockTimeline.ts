/**
 * A sample Timeline v1 for the demo page and tests: three A-roll takes, product photo and
 * AI video B-roll, word captions, music and overlays. Media keys are resolved by
 * `mockMediaResolver` to public sample files (any URL works; the real app resolves keys
 * to signed media URLs).
 */
import type { Timeline } from './timeline.types';
import type { MediaResolver } from './editor.types';
import { syntheticPeaks } from './review.utils';

const words = (text: string, startMs: number, perWordMs = 380) =>
  text
    .split(' ')
    .map((w, i) => ({
      text: w,
      startMs: startMs + i * perWordMs,
      endMs: startMs + (i + 1) * perWordMs - 40,
    }));

export const MOCK_TIMELINE: Timeline = {
  version: 1,
  aspect: '9:16',
  fps: 30,
  look: { preset: 'warm', intensity: 0.6 },
  audio: {
    denoise: true,
    targetLufs: -14,
    music: { trackKey: 'music_upbeat', volume: 0.3, duck: true },
  },
  aroll: [
    {
      id: 'a1',
      takeKey: 'take_1',
      srcInMs: 400,
      srcOutMs: 4400,
      atMs: 0,
      faceBox: { x: 0.38, y: 0.18, w: 0.24, h: 0.32 },
    },
    { id: 'a2', takeKey: 'take_2', srcInMs: 1000, srcOutMs: 6000, atMs: 4000 },
    { id: 'a3', takeKey: 'take_3', srcInMs: 0, srcOutMs: 4000, atMs: 9000 },
  ],
  broll: [
    {
      id: 'b1',
      kind: 'product_photo',
      mediaKey: 'photo_marble',
      atMs: 2500,
      durMs: 2500,
      layout: 'full',
      motion: 'kenburns_in',
      transition: 'fade',
    },
    {
      id: 'b2',
      kind: 'ai_video',
      mediaKey: 'veo_kitchen',
      atMs: 6500,
      durMs: 2200,
      layout: 'pip',
      motion: 'none',
      transition: 'slide',
      prompt:
        'Slow pan across a white marble kitchen top in soft morning light',
    },
    {
      id: 'b3',
      kind: 'product_photo',
      mediaKey: 'photo_granite',
      atMs: 10500,
      durMs: 2000,
      layout: 'full',
      motion: 'pan_left',
      transition: 'zoom',
    },
  ],
  captions: {
    styleId: 'bold_pop',
    words: [
      ...words('Looking for real Italian marble?', 200),
      ...words('We have fifty plus varieties in stock', 4200),
      ...words('Visit our showroom this weekend', 9200),
    ],
  },
  overlays: [
    {
      kind: 'logo',
      atMs: 0,
      durMs: 13000,
      props: { mediaKey: 'logo_main', position: 'top_right' },
    },
    {
      kind: 'lower_third',
      atMs: 600,
      durMs: 3000,
      props: { title: 'Your name', subtitle: 'Founder, Your Business' },
    },
    {
      kind: 'cta',
      atMs: 10500,
      durMs: 2500,
      props: { text: 'Message us on WhatsApp', subtext: 'Tap the link in bio' },
    },
  ],
};

const SAMPLE_VIDEO =
  'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4';
/** Named CSS colours for the fake photos (sample data, not UI colours). */
const SWATCHES = [
  'seagreen',
  'peru',
  'slategray',
  'darkkhaki',
  'cadetblue',
  'rosybrown',
  'steelblue',
  'tan',
];

/** An offline placeholder "photo": a gradient with the key written on it. */
function samplePhoto(key: string, w: number, h: number): string {
  let n = 0;
  for (const ch of key) n = (n * 31 + ch.charCodeAt(0)) % 997;
  const a = SWATCHES[n % SWATCHES.length];
  const b = SWATCHES[(n + 3) % SWATCHES.length];
  const label = key.replace(/^(photo|logo|veo)_/, '').replace(/_/g, ' ');
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>` +
    `<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${a}'/><stop offset='1' stop-color='${b}'/></linearGradient></defs>` +
    `<rect width='100%' height='100%' fill='url(%23g)'/>` +
    `<text x='50%' y='50%' fill='white' font-family='sans-serif' font-weight='700' font-size='${Math.round(w / 9)}' text-anchor='middle'>${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${svg.replace(/</g, '%3C').replace(/>/g, '%3E')}`;
}

/** Maps the mock keys to public sample media. */
export const mockMediaResolver: MediaResolver = (ref) => {
  if (ref.kind === 'take')
    return {
      url: SAMPLE_VIDEO,
      type: 'video',
      durationMs: 7000,
      thumbUrl: samplePhoto(`presenter_${ref.key.replace(/\D/g, '')}`, 160, 284),
      peaks: { peaks: syntheticPeaks(ref.key), durationMs: 7000 },
    };
  if (ref.kind === 'music')
    return {
      url: '',
      type: 'audio',
      label: ref.key === 'music_upbeat' ? 'Upbeat' : ref.key,
      peaks: { peaks: syntheticPeaks(ref.key, 600, false), durationMs: 30000 },
    };
  if (ref.key.startsWith('veo_') || ref.key.startsWith('video_'))
    return { url: SAMPLE_VIDEO, type: 'video' };
  if (!ref.key) return null;
  if (ref.kind === 'overlay')
    return { url: samplePhoto(ref.key, 256, 256), type: 'image' };
  return {
    url: samplePhoto(ref.key, 720, 1280),
    type: 'image',
    thumbUrl: samplePhoto(ref.key, 160, 160),
  };
};
