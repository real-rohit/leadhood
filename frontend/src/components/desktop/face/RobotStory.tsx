'use client';

/**
 * Dev-only story of the agent robot (`/dev/agent-robot`): every mood, every size, the AI employee
 * family, light and dark, a chat sample, and a long scroll that shows the mini robot docking in
 * when the big one scrolls away. Labels here are mood / prop names (data), not app text.
 */
import { useRef, useState } from 'react';
import { AgentFace, type FaceEyes, type FaceMood, type FaceTrait } from './AgentFace';
import { AgentBot, FloatingMiniBot, useOffscreen } from './AgentBot';
import { characterOf, employeeMood } from './character';
import { faceSignal } from './faceSignal';
import story from './story.module.css';

const MOODS: FaceMood[] = ['idle', 'listening', 'thinking', 'working', 'speaking', 'success', 'alert', 'sleep'];
const SIZES = [16, 20, 24, 30, 46, 64, 116];
const TEAM = [
  { id: 'emp-sales-1', name: 'Riya', title: 'Sales follow-ups' },
  { id: 'emp-support-2', name: 'Kabir', title: 'Customer support' },
  { id: 'emp-ops-3', name: 'Meera', title: 'Factory dispatch' },
  { id: 'emp-fin-4', name: 'Dev', title: 'Payment collection' },
  { id: 'emp-mkt-5', name: 'Zoya', title: 'Instagram posts' },
  { id: 'emp-gen-6', name: 'Arjun', title: 'Office helper' },
];
const STATES = [{ working: true }, { waiting: 2 }, {}, { won: true }, { problems: 1 }, { status: 'paused' }];

function Panel({ scheme, children }: { scheme: 'light' | 'dark'; children: React.ReactNode }) {
  return (
    <section className={story.panel} data-mantine-color-scheme={scheme} data-testid={`robot-panel-${scheme}`}>
      {children}
    </section>
  );
}

function Sheet({ scheme, hue, eyes, trait }: { scheme: 'light' | 'dark'; hue: string; eyes: FaceEyes; trait: FaceTrait }) {
  return (
    <Panel scheme={scheme}>
      <h2 className={story.h}>Veda · {scheme}</h2>
      <div className={story.grid}>
        {MOODS.map((m) => (
          <figure key={m} className={story.cell} data-testid={`robot-mood-${scheme}-${m}`}>
            <AgentFace mood={m} hue={hue} eyes={eyes} trait={trait} size={96} progress={m === 'working' ? 0.62 : null} />
            <figcaption>{m}</figcaption>
          </figure>
        ))}
      </div>
      <h2 className={story.h}>sizes</h2>
      <div className={story.row}>
        {SIZES.map((s) => (
          <AgentFace key={s} mood="idle" hue={hue} eyes={eyes} size={s} />
        ))}
      </div>
      <h2 className={story.h}>AI employees</h2>
      <div className={story.grid}>
        {TEAM.map((e, i) => {
          const ch = characterOf(e);
          const mood = employeeMood(STATES[i]);
          return (
            <figure key={e.id} className={story.cell} data-testid={`robot-employee-${scheme}-${i}`}>
              <AgentFace mood={mood} hue={ch.face.hue} eyes={ch.face.eyes} trait={ch.face.trait} size={84} who={e.id} />
              <figcaption>
                {e.name} · {ch.face.hue} · {ch.face.eyes} · {ch.face.trait} · {mood}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <h2 className={story.h}>chat</h2>
      <div className={story.chat}>
        <div className={story.msg}>
          <AgentFace mood="idle" hue={hue} eyes={eyes} size={30} />
          <span className={story.bubble}>3 follow-ups are late today. Want me to start with Meena?</span>
        </div>
        <div className={story.msg} data-me>
          <span className={story.bubble}>Yes, go</span>
        </div>
        <div className={story.msg}>
          <AgentFace mood="speaking" hue={hue} eyes={eyes} size={30} />
          <span className={story.bubble}>On it. Drafting the reply now…</span>
        </div>
        <div className={story.msg}>
          <AgentFace mood="success" hue="accent" eyes="wide" size={30} who="emp-sales-1" />
          <span className={story.bubble}>Riya: Meena confirmed the order.</span>
        </div>
      </div>
    </Panel>
  );
}

export function RobotStory() {
  const [hue, setHue] = useState('primary');
  const [eyes, setEyes] = useState<FaceEyes>('soft');
  const [trait, setTrait] = useState<FaceTrait>('none');
  const [mood, setMood] = useState<FaceMood>('idle');
  const heroRef = useRef<HTMLDivElement>(null);
  const off = useOffscreen(heroRef);
  return (
    <main className={story.page} data-testid="robot-story">
      <div className={story.hero}>
        <div ref={heroRef}>
          <AgentBot size={160} halo label="Veda" face={{ mood, hue, eyes, trait, followCursor: true, 'data-testid': 'agent-face' }} />
        </div>
        <div className={story.controls}>
          <select value={mood} onChange={(e) => setMood(e.target.value as FaceMood)} aria-label="mood">
            {MOODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <select value={hue} onChange={(e) => setHue(e.target.value)} aria-label="hue">
            {['primary', 'accent', 'success', 'warning', 'highlight', 'series5', 'info', 'danger'].map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
          <select value={eyes} onChange={(e) => setEyes(e.target.value as FaceEyes)} aria-label="eyes">
            {(['round', 'soft', 'focused', 'wide'] as const).map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
          <select value={trait} onChange={(e) => setTrait(e.target.value as FaceTrait)} aria-label="trait">
            {(['none', 'brows', 'glasses', 'freckle'] as const).map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
          <button type="button" onClick={() => faceSignal.emit({ kind: 'perk' })}>perk</button>
          <button type="button" onClick={() => faceSignal.emit({ kind: 'nod' })}>nod</button>
          <button type="button" onClick={() => faceSignal.emit({ kind: 'yawn' })}>yawn</button>
        </div>
      </div>
      <div className={story.panels}>
        <Sheet scheme="light" hue={hue} eyes={eyes} trait={trait} />
        <Sheet scheme="dark" hue={hue} eyes={eyes} trait={trait} />
      </div>
      <div className={story.spacer}>scroll: the mini robot docks bottom-left while the big one is out of view</div>
      <FloatingMiniBot show={off} label="Veda" onClick={() => heroRef.current?.scrollIntoView({ behavior: 'smooth' })} face={{ mood, hue, eyes, trait, followCursor: true }} />
    </main>
  );
}
