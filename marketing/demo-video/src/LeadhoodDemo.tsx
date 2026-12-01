import React from 'react';
import { Audio } from '@remotion/media';
import { linearTiming, TransitionSeries } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { Sequence, staticFile } from 'remotion';
import voice from './voice.json';
import { Hook } from './scenes/Hook';
import { TypeHunt } from './scenes/TypeHunt';
import { AgentSteps } from './scenes/AgentSteps';
import { Companies } from './scenes/Companies';
import { Brief } from './scenes/Brief';
import { Usage } from './scenes/Usage';
import { Closing } from './scenes/Closing';

const FPS = 30;
export const FADE = 15;
/** The voice starts this many frames into a scene (after its fade-in). */
export const VO_DELAY = 12;
/** Silence after a line before the scene ends. */
const VO_TAIL = 0.7;

type Scene = 'hook' | 'type' | 'steps' | 'companies' | 'brief' | 'usage' | 'closing';
/** Shortest length per scene (its animations); a longer voice line stretches the scene. */
const MIN: Record<Scene, number> = { hook: 150, type: 160, steps: 290, companies: 200, brief: 260, usage: 230, closing: 180 };
const fit = (s: Scene) =>
  Math.max(MIN[s], VO_DELAY + Math.ceil(((voice as Record<string, { seconds: number }>)[s]?.seconds ?? 0) * FPS + VO_TAIL * FPS));

/** Scene lengths in frames (30 fps), fitted to the voice-over in voice.json. */
export const SCENES: Record<Scene, number> = {
  hook: fit('hook'),
  type: fit('type'),
  steps: fit('steps'),
  companies: fit('companies'),
  brief: fit('brief'),
  usage: fit('usage'),
  closing: fit('closing'),
};
export const DEMO_FRAMES = Object.values(SCENES).reduce((a, b) => a + b, 0) - FADE * (Object.keys(SCENES).length - 1);

/** Background music (music/make_music.py) sits under the voice. */
export const MUSIC_VOLUME = 0.32;

const Voice: React.FC<{ scene: Scene }> = ({ scene }) => (
  <Sequence from={VO_DELAY} name={`Voice: ${scene}`}>
    <Audio src={staticFile(`voice/${scene}.wav`)} />
  </Sequence>
);

export const LeadhoodDemo: React.FC = () => (
  <>
    {/* Made to the cut's length by music/make_music.py (56.3 s). */}
    <Audio src={staticFile('music.m4a')} volume={MUSIC_VOLUME} />
    <TransitionSeries>
      <TransitionSeries.Sequence name="Hook" durationInFrames={SCENES.hook}>
        <Hook />
        <Voice scene="hook" />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: FADE })} />
      <TransitionSeries.Sequence name="Type a hunt" durationInFrames={SCENES.type}>
        <TypeHunt />
        <Voice scene="type" />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: FADE })} />
      <TransitionSeries.Sequence name="Agent steps" durationInFrames={SCENES.steps}>
        <AgentSteps />
        <Voice scene="steps" />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: FADE })} />
      <TransitionSeries.Sequence name="Companies scored" durationInFrames={SCENES.companies}>
        <Companies />
        <Voice scene="companies" />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: FADE })} />
      <TransitionSeries.Sequence name="Brief and opener" durationInFrames={SCENES.brief}>
        <Brief />
        <Voice scene="brief" />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: FADE })} />
      <TransitionSeries.Sequence name="Usage and monitors" durationInFrames={SCENES.usage}>
        <Usage />
        <Voice scene="usage" />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: FADE })} />
      <TransitionSeries.Sequence name="Closing" durationInFrames={SCENES.closing}>
        <Closing />
        <Voice scene="closing" />
      </TransitionSeries.Sequence>
    </TransitionSeries>
  </>
);
