import React from 'react';
import { Audio } from '@remotion/media';
import { linearTiming, TransitionSeries } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { interpolate, Sequence, staticFile } from 'remotion';
import voice from '../voice2.json';
import { S01Sheet, S02Gaps, S03Stats, S04Logo, S05Flow, S06Key, S07Hunt, S08Agent, S09Scores, S10Brief, S11Phone, S12Apis, S13Eng, S14Close } from './scenes';

/**
 * The 2-minute submission video (docs/demo-video-plan.md): problem → solution → live product →
 * why Scrapingdog → engineering → links. Each scene is at least its planned length and grows to fit
 * its voice line (voice2.json); scenes crossfade; music runs under the whole cut.
 */
const FPS = 30;
export const XFADE = 10;
const VO_DELAY = 10;
const VO_TAIL = 0.6;

type Id = 's01' | 's02' | 's03' | 's04' | 's05' | 's06' | 's07' | 's08' | 's09' | 's10' | 's11' | 's12' | 's13' | 's14';

const SCENES: Array<{ id: Id; min: number; C: React.FC; clicks?: number[]; name: string }> = [
  { id: 's01', min: 210, C: S01Sheet, name: '1 · 500 leads' },
  { id: 's02', min: 210, C: S02Gaps, name: '2 · Hidden gaps' },
  { id: 's03', min: 240, C: S03Stats, name: '3 · 15 clinics' },
  { id: 's04', min: 170, C: S04Logo, name: '4 · Logo' },
  { id: 's05', min: 240, C: S05Flow, name: '5 · How it works' },
  { id: 's06', min: 300, C: S06Key, clicks: [40, 150], name: '6 · Sign up + key' },
  { id: 's07', min: 170, C: S07Hunt, clicks: [118], name: '7 · Type a hunt' },
  { id: 's08', min: 430, C: S08Agent, name: '8 · Agent live' },
  { id: 's09', min: 300, C: S09Scores, name: '9 · Scores' },
  { id: 's10', min: 290, C: S10Brief, clicks: [148], name: '10 · Brief + approve' },
  { id: 's11', min: 180, C: S11Phone, name: '11 · Android' },
  { id: 's12', min: 290, C: S12Apis, name: '12 · 9 APIs' },
  { id: 's13', min: 240, C: S13Eng, name: '13 · Engineering' },
  { id: 's14', min: 340, C: S14Close, name: '14 · Close' },
];

const v = voice as Record<string, { seconds: number } | undefined>;
const fit = (id: Id, min: number) => Math.max(min, VO_DELAY + Math.ceil(((v[id]?.seconds ?? 0) + VO_TAIL) * FPS));

export const SUBMISSION_LENGTHS = SCENES.map((s) => fit(s.id, s.min));
export const SUBMISSION_FRAMES = SUBMISSION_LENGTHS.reduce((a, b) => a + b, 0) - XFADE * (SCENES.length - 1);

/** Where each scene starts in the whole cut (for the music ducking). */
const STARTS = SUBMISSION_LENGTHS.map((_, i) => SUBMISSION_LENGTHS.slice(0, i).reduce((a, b) => a + b, 0) - XFADE * i);

/** Music volume: lower while a voice line plays. */
function musicVolume(f: number) {
  let speaking = false;
  SCENES.forEach((s, i) => {
    const sec = v[s.id]?.seconds;
    if (!sec) return;
    const a = STARTS[i] + VO_DELAY;
    if (f >= a - 6 && f <= a + sec * FPS + 6) speaking = true;
  });
  const fadeIn = interpolate(f, [0, 20], [0, 1], { extrapolateRight: 'clamp' });
  const fadeOut = interpolate(f, [SUBMISSION_FRAMES - 60, SUBMISSION_FRAMES], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (speaking ? 0.2 : 0.36) * fadeIn * fadeOut;
}

export const LeadhoodSubmission: React.FC = () => (
  <>
    <Audio src={staticFile('music-submission.m4a')} volume={musicVolume} />
    <TransitionSeries>
      {SCENES.flatMap((s, i) => {
        const items = [
          <TransitionSeries.Sequence key={s.id} name={s.name} durationInFrames={SUBMISSION_LENGTHS[i]}>
            <s.C />
            {v[s.id] && (
              <Sequence from={VO_DELAY} name={`Voice ${s.id}`}>
                <Audio src={staticFile(`voice2/${s.id}.wav`)} />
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
  </>
);

/** Scene starts in seconds, for make_music.py's sections. */
export const SUBMISSION_STARTS_S = STARTS.map((f) => +(f / FPS).toFixed(1));
