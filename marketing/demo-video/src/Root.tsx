import React from 'react';
import { Composition, Folder } from 'remotion';
import { DEMO_FRAMES, LeadhoodDemo, SCENES } from './LeadhoodDemo';
import { Hook } from './scenes/Hook';
import { TypeHunt } from './scenes/TypeHunt';
import { AgentSteps } from './scenes/AgentSteps';
import { Companies } from './scenes/Companies';
import { Brief } from './scenes/Brief';
import { Usage } from './scenes/Usage';
import { Closing } from './scenes/Closing';
import { LeadhoodSubmission, SUBMISSION_FRAMES } from './submission/Submission';
import { LeadhoodPitch, PITCH_FRAMES } from './pitch/Pitch';
import { ChapterCard, P03Keys, P04Arch, P05Code, P07Process } from './pitch/scenes';

const size = { width: 1920, height: 1080, fps: 30 };

export const RemotionRoot: React.FC = () => (
  <>
    <Folder name="LeadhoodDemo-Scenes">
      <Composition id="Hook" component={Hook} durationInFrames={SCENES.hook} {...size} />
      <Composition id="TypeHunt" component={TypeHunt} durationInFrames={SCENES.type} {...size} />
      <Composition id="AgentSteps" component={AgentSteps} durationInFrames={SCENES.steps} {...size} />
      <Composition id="Companies" component={Companies} durationInFrames={SCENES.companies} {...size} />
      <Composition id="Brief" component={Brief} durationInFrames={SCENES.brief} {...size} />
      <Composition id="Usage" component={Usage} durationInFrames={SCENES.usage} {...size} />
      <Composition id="Closing" component={Closing} durationInFrames={SCENES.closing} {...size} />
    </Folder>
    <Composition id="LeadhoodDemo" component={LeadhoodDemo} durationInFrames={DEMO_FRAMES} {...size} />
    {/* The 2-minute hackathon submission (docs/demo-video-plan.md). */}
    <Composition id="LeadhoodSubmission" component={LeadhoodSubmission} durationInFrames={SUBMISSION_FRAMES} {...size} />
    <Folder name="LeadhoodPitch-Scenes">
      <Composition id="PitchChapter" component={() => <ChapterCard n={3} sub="One Scrapingdog key, nine APIs" />} durationInFrames={66} {...size} />
      <Composition id="PitchKeys" component={P03Keys} durationInFrames={560} {...size} />
      <Composition id="PitchArch" component={P04Arch} durationInFrames={760} {...size} />
      <Composition id="PitchCode" component={P05Code} durationInFrames={450} {...size} />
      <Composition id="PitchProcess" component={P07Process} durationInFrames={520} {...size} />
    </Folder>
    {/* The chaptered pitch, in the deck's order (docs/pitch-video-plan.md). */}
    <Composition id="LeadhoodPitch" component={LeadhoodPitch} durationInFrames={PITCH_FRAMES} {...size} />
  </>
);
