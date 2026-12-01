import React from 'react';
import { Audio } from '@remotion/media';
import { linearTiming, TransitionSeries } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { interpolate, Sequence, staticFile, useCurrentFrame } from 'remotion';
import voice2 from '../voice2.json';
import voice3 from '../voice3.json';
import { S01Sheet, S02Gaps, S03Stats, S04Logo, S05Flow, S06Key, S07Hunt, S08Agent, S09Scores, S10Brief, S11Phone, S12Apis, S13Eng, S14Close } from '../submission/scenes';
import { ChapterCard, ChapterPill, P03Keys, P04Arch, P05Code, P07Process } from './scenes';

/**
 * The chaptered pitch video (docs/pitch-video-plan.md), in the same order as the deck
 * (docs/leadhood-deck.pptx): problem statement → solution → API keys used → architecture → code
 * structure → demo → process. A chapter card opens each chapter and a label names it in the corner.
 * Each scene is at least its planned length and grows to fit its voice line; scenes crossfade; music
 * runs under the whole cut.
 */
const FPS = 30;
const XFADE = 10;
const VO_DELAY = 10;
const VO_TAIL = 0.6;

type Voice = { file: string; seconds: number } | null;
const v2 = voice2 as Record<string, { seconds: number } | undefined>;
const v3 = voice3 as Record<string, { seconds: number } | undefined>;
const old = (id: string): Voice => (v2[id] ? { file: `voice2/${id}.wav`, seconds: v2[id]!.seconds } : null);
const neu = (id: string): Voice => (v3[id] ? { file: `voice3/${id}.wav`, seconds: v3[id]!.seconds } : null);

type Scene = { name: string; C: React.FC; min: number; chapter: number; voice: Voice; clicks?: number[]; card?: boolean };

const card = (n: number, sub: string): Scene => ({
  name: `Chapter ${n}`,
  C: () => <ChapterCard n={n} sub={sub} />,
  min: 66,
  chapter: n,
  voice: neu(`ch${n}`),
  card: true,
});

const SCENES: Scene[] = [
  card(1, 'Who do I call, and what do I say?'),
  { name: '1 · 500 leads', C: S01Sheet, min: 210, chapter: 1, voice: old('s01') },
  { name: '1 · Hidden gaps', C: S02Gaps, min: 210, chapter: 1, voice: old('s02') },
  { name: '1 · 15 clinics', C: S03Stats, min: 240, chapter: 1, voice: old('s03') },
  card(2, 'An AI agent that researches live on Scrapingdog'),
  { name: '2 · Logo', C: S04Logo, min: 170, chapter: 2, voice: old('s04') },
  { name: '2 · How it works', C: S05Flow, min: 240, chapter: 2, voice: old('s05') },
  card(3, 'One Scrapingdog key, nine APIs'),
  { name: '3 · Keys', C: P03Keys, min: 540, chapter: 3, voice: neu('keys') },
  { name: '3 · 9 APIs', C: S12Apis, min: 290, chapter: 3, voice: old('s12') },
  card(4, 'From a sentence to sourced scores'),
  { name: '4 · Diagram', C: P04Arch, min: 690, chapter: 4, voice: neu('arch') },
  { name: '4 · Engineering', C: S13Eng, min: 240, chapter: 4, voice: old('s13') },
  card(5, 'Where everything lives'),
  { name: '5 · Repo', C: P05Code, min: 330, chapter: 5, voice: neu('code') },
  card(6, 'leadhood-web.onrender.com, live'),
  { name: '6 · Sign up + key', C: S06Key, min: 300, chapter: 6, voice: old('s06'), clicks: [40, 150] },
  { name: '6 · Type a hunt', C: S07Hunt, min: 170, chapter: 6, voice: old('s07'), clicks: [118] },
  { name: '6 · Agent live', C: S08Agent, min: 430, chapter: 6, voice: old('s08') },
  { name: '6 · Scores', C: S09Scores, min: 300, chapter: 6, voice: old('s09') },
  { name: '6 · Brief + approve', C: S10Brief, min: 290, chapter: 6, voice: old('s10'), clicks: [148] },
  { name: '6 · Android', C: S11Phone, min: 180, chapter: 6, voice: old('s11') },
  card(7, 'Built with Claude Code, from one spec'),
  { name: '7 · Build steps', C: P07Process, min: 480, chapter: 7, voice: neu('process') },
  { name: 'Close', C: S14Close, min: 340, chapter: 0, voice: old('s14') },
];

const fit = (s: Scene) => Math.max(s.min, VO_DELAY + Math.ceil(((s.voice?.seconds ?? 0) + VO_TAIL) * FPS));

export const PITCH_LENGTHS = SCENES.map(fit);
export const PITCH_FRAMES = PITCH_LENGTHS.reduce((a, b) => a + b, 0) - XFADE * (SCENES.length - 1);
const STARTS = PITCH_LENGTHS.map((_, i) => PITCH_LENGTHS.slice(0, i).reduce((a, b) => a + b, 0) - XFADE * i);

/** Scene starts in seconds (for make_music.py's sections). */
export const PITCH_STARTS_S = STARTS.map((f) => +(f / FPS).toFixed(1));

function musicVolume(f: number) {
  let speaking = false;
  SCENES.forEach((s, i) => {
    if (!s.voice) return;
    const a = STARTS[i] + VO_DELAY;
    if (f >= a - 6 && f <= a + s.voice.seconds * FPS + 6) speaking = true;
  });
  const fadeIn = interpolate(f, [0, 20], [0, 1], { extrapolateRight: 'clamp' });
  const fadeOut = interpolate(f, [PITCH_FRAMES - 60, PITCH_FRAMES], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (speaking ? 0.2 : 0.36) * fadeIn * fadeOut;
}

/** The corner label: shown on every scene of a chapter except its card, fading at chapter edges. */
const Pill: React.FC = () => {
  const f = useCurrentFrame();
  let idx = 0;
  for (let i = 0; i < STARTS.length; i++) if (f >= STARTS[i]) idx = i;
  const s = SCENES[idx];
  if (s.card || !s.chapter) return null;
  // Fade in when a chapter's first scene begins, fade out before the next card.
  let first = idx;
  while (first > 0 && SCENES[first - 1].chapter === s.chapter && !SCENES[first - 1].card) first--;
  let last = idx;
  while (last < SCENES.length - 1 && SCENES[last + 1].chapter === s.chapter && !SCENES[last + 1].card) last++;
  const a = STARTS[first];
  const b = STARTS[last] + PITCH_LENGTHS[last];
  const o = Math.min(interpolate(f, [a + 6, a + 20], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }), interpolate(f, [b - 20, b - 8], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
  return <ChapterPill n={s.chapter} opacity={o} />;
};

export const LeadhoodPitch: React.FC = () => (
  <>
    <Audio src={staticFile('music-pitch.m4a')} volume={musicVolume} />
    <TransitionSeries>
      {SCENES.flatMap((s, i) => {
        const items = [
          <TransitionSeries.Sequence key={s.name} name={s.name} durationInFrames={PITCH_LENGTHS[i]}>
            <s.C />
            {s.voice && (
              <Sequence from={VO_DELAY} name={`Voice ${s.name}`}>
                <Audio src={staticFile(s.voice.file)} />
              </Sequence>
            )}
            {(s.clicks || []).map((c) => (
              <Sequence key={c} from={c} durationInFrames={6} name="click">
                <Audio src={staticFile('click.wav')} volume={0.5} />
              </Sequence>
            ))}
          </TransitionSeries.Sequence>,
        ];
        if (i < SCENES.length - 1)
          items.push(<TransitionSeries.Transition key={`t${i}`} presentation={fade()} timing={linearTiming({ durationInFrames: XFADE })} />);
        return items;
      })}
    </TransitionSeries>
    <Pill />
  </>
);
