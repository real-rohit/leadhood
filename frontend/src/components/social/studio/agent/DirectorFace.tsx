'use client';

/**
 * The Video Studio's director (Kiran by default; the org's persona sets the name, colour and
 * prop): a sibling of Veda's robot family (same head, visor and life from AgentFace), in its own
 * warm colour, with a director's prop on the head (beret by default, or a clapperboard cap or a
 * headset) and its signature camera focus frame around one eye. Leadhood's own design.
 *
 * States: idle (prop bobs, slow look-around) · thinking (looks up, dots) · rendering (focused,
 * scan line, progress ring, the focus frame pulses, a clapper ticks) · done (happy eyes, a hop,
 * sparkles, the clapper claps). Reduced motion: still poses (AgentFace marks the svg `data-still`).
 */
import { AgentFace, type FaceMood } from '@/components/desktop/face/AgentFace';
import {
  DEFAULT_STUDIO_AGENT_PERSONA,
  studioAgentPalette,
  type StudioAgentAccessory,
  type StudioAgentState,
} from './studio-agent.types';
import './director.css';

const MOOD: Record<StudioAgentState, FaceMood> = {
  idle: 'idle',
  thinking: 'thinking',
  rendering: 'working',
  done: 'success',
};

/** Diagonal stripes of the clapper arm (x from 30 to 70). */
const STRIPES = [0, 1, 2, 3, 4].map((i) => 30 + i * 8);

function ClapperCap() {
  return (
    <g className="dir-prop dir-clapper">
      <rect x={30} y={10} width={40} height={11} rx={2.6} className="dir-slate" />
      <path d="M35 15.5 h12 M35 18 h8" className="dir-slate-line" />
      <circle cx={63} cy={15.5} r={2} className="dir-slate-dot" />
      <g className="dir-arm">
        <rect x={29} y={3.6} width={42} height={6} rx={1.6} className="dir-arm-base" />
        {STRIPES.map((x) => (
          <path key={x} d={`M${x} 9.6 L${x + 4} 3.6 L${x + 8} 3.6 L${x + 4} 9.6 Z`} className="dir-arm-stripe" />
        ))}
        <circle cx={30.6} cy={9.4} r={1.5} className="dir-hinge" />
      </g>
    </g>
  );
}

/** A soft director's beret, tipped to one side, with a little stalk. */
function Beret() {
  return (
    <g className="dir-prop dir-beret">
      <path d="M22 24 C19 13 40 5.5 60 7.5 C77 9.5 83 18 76 23.5 C63 27.5 35 28.5 22 24 Z" className="dir-beret-cap" />
      <path d="M25 23.2 C40 26.6 62 26 74 22.6" className="dir-beret-band" />
      <path d="M53 7.6 Q54.5 3.6 57.5 3.2" className="dir-beret-stalk" />
    </g>
  );
}

/** Headset: a band over the head and a mic boom from the right ear. */
function Headset() {
  return (
    <g className="dir-prop dir-headset">
      <path d="M12.5 44 C12 12 88 12 87.5 44" className="dir-headset-band" />
      <path d="M88 60 Q87 75 70 77.5" className="dir-headset-boom" />
      <circle cx={68.5} cy={77.6} r={2.8} className="dir-headset-mic" />
    </g>
  );
}

/** Camera focus frame (four corner brackets) around the right eye: the director's signature. */
function FocusFrame() {
  return (
    <g className="dir-frame">
      <path d="M51 44 V39 H56" />
      <path d="M68 39 H73 V44" />
      <path d="M73 56 V61 H68" />
      <path d="M56 61 H51 V56" />
    </g>
  );
}

export function DirectorFace({
  state = 'idle',
  size = 48,
  progress = null,
  followCursor = false,
  hue = DEFAULT_STUDIO_AGENT_PERSONA.hue,
  accessory = DEFAULT_STUDIO_AGENT_PERSONA.accessory,
  label,
  className,
}: {
  state?: StudioAgentState;
  size?: number;
  /** 0..1 while rendering. */
  progress?: number | null;
  followCursor?: boolean;
  /** The persona's colour (wheel degrees). */
  hue?: number;
  accessory?: StudioAgentAccessory;
  label?: string;
  className?: string;
}) {
  const small = size <= 28;
  const prop = accessory === 'clapper' ? <ClapperCap /> : accessory === 'beret' ? <Beret /> : accessory === 'headset' && !small ? <Headset /> : null;
  return (
    <AgentFace
      mood={MOOD[state]}
      hue={studioAgentPalette(hue)}
      eyes="round"
      antenna={accessory === 'none' || accessory === 'headset' ? 'ball' : 'none'}
      size={size}
      who="studio-director"
      followCursor={followCursor}
      progress={state === 'rendering' ? progress : null}
      label={label}
      className={`dir-face ${className ?? ''}`}
      data-testid="director-face"
      headExtra={
        <>
          {prop}
          {!small ? <FocusFrame /> : null}
        </>
      }
    />
  );
}
