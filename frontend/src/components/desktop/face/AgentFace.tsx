'use client';

/**
 * The agent's character: a small, glossy robot (Leadhood's own design: a rounded "pocket TV" head
 * with a dark visor, LED eyes, ear pods, cheek glow and a springy antenna). One component for the
 * platform agent (Veda by default; name and look set by a super admin) and every AI employee, who
 * each get a variant of the same family (colour, eye shape, accessory and antenna from their
 * character settings, see character.ts).
 *
 * - Moods: idle · listening (leans in, ears glow) · thinking (looks up, dots, antenna swirl) ·
 *   working (focused eyes, scanning line, progress ring) · speaking (LED mouth) · success (happy
 *   eyes, hop, sparkles) · alert (wide eyes, brows, amber antenna) · sleep (closed eyes, Zzz).
 * - Life: natural blinking, idle glances and head tilts, breathing bob, a spring that follows the
 *   pointer (`followCursor`) or a point (`lookAt`), faceSignal moments (glance, nod, perk up, yawn),
 *   a wink and an antenna "boing" when poked, and a nap late at night when nobody is around.
 * - Cost: one inline SVG; the pointer drives motion springs (no React re-render per move).
 * - Reduced motion (OS or the member's Animations = Off): still expressions only.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion, useSpring } from 'motion/react';
import { useMotionLevel } from '@/components/assistant/motion';
import { faceSignal, type FaceMoment } from './faceSignal';
import './face.css';

export type FaceMood = 'idle' | 'listening' | 'thinking' | 'working' | 'speaking' | 'success' | 'alert' | 'sleep';
export type FaceEyes = 'round' | 'soft' | 'focused' | 'wide';
export type FaceTrait = 'none' | 'brows' | 'glasses' | 'freckle';
export type FaceAntenna = 'ball' | 'twin' | 'spark' | 'none';

export interface AgentFaceProps {
  mood?: FaceMood;
  /** Mantine palette name for the robot's colour (primary, accent, success, warning, …). */
  hue?: string;
  eyes?: FaceEyes;
  trait?: FaceTrait;
  /** Antenna style; by default picked from `who` (employees differ), a ball for the agent. */
  antenna?: FaceAntenna;
  size?: number;
  /** Kept for callers; the robot draws its own head at every size. */
  disc?: boolean;
  /** Eyes and head follow the mouse pointer (the big agent only). */
  followCursor?: boolean;
  /** Look at a point on screen (viewport px), e.g. the field being typed in. */
  lookAt?: { x: number; y: number } | null;
  /** 0..1: the progress ring of a multi-step plan (working). */
  progress?: number | null;
  /** Only faceSignal moments sent to this id (or to everyone) are played. */
  who?: string;
  label?: string;
  /** Extra SVG drawn on the head (0..100 box), moving with it: a sibling's prop (Studio's clapper cap). */
  headExtra?: ReactNode;
  className?: string;
  'data-testid'?: string;
}

const EYE: Record<FaceEyes, { rx: number; ry: number; r: number }> = {
  round: { rx: 6.2, ry: 6.2, r: 6.2 },
  soft: { rx: 5.6, ry: 7.2, r: 5.6 },
  focused: { rx: 7, ry: 4.6, r: 3 },
  wide: { rx: 6.8, ry: 8.4, r: 6.8 },
};

/** Per mood: eye height factor, resting gaze, LED mouth, head tilt (deg). */
const MOODS: Record<FaceMood, { ry: number; gaze: [number, number]; mouth: string; tilt: number }> = {
  idle: { ry: 1, gaze: [0, 0], mouth: 'M45.5 62.5 Q50 65.5 54.5 62.5', tilt: 0 },
  listening: { ry: 1.14, gaze: [0, 0.4], mouth: 'M46.5 62 Q50 66 53.5 62', tilt: -7 },
  thinking: { ry: 0.74, gaze: [3.6, -2.6], mouth: '', tilt: 5 },
  working: { ry: 0.72, gaze: [0, 1.4], mouth: 'M45.5 63.5 L54.5 63.5', tilt: 0 },
  speaking: { ry: 1, gaze: [0, 0], mouth: '', tilt: 0 },
  success: { ry: 1, gaze: [0, 0], mouth: 'M43 61 Q50 68.5 57 61', tilt: 0 },
  alert: { ry: 1.12, gaze: [0, 0.4], mouth: 'M45.5 64.5 Q50 61.8 54.5 64.5', tilt: 0 },
  sleep: { ry: 0.1, gaze: [0, 1.5], mouth: 'M47.5 63 Q50 64.6 52.5 63', tilt: 6 },
};

const MAX_GX = 4.4;
const MAX_GY = 3.2;
const MAX_TILT = 8;
const ANTENNAS: FaceAntenna[] = ['ball', 'twin', 'spark'];

function hashIndex(seed: string, n: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return Math.abs(h) % n;
}

/** Late at night (22:00–06:00). */
const isNight = () => {
  const h = new Date().getHours();
  return h >= 22 || h < 6;
};

export function AgentFace({
  mood = 'idle',
  hue = 'primary',
  eyes = 'soft',
  trait = 'none',
  antenna,
  size = 48,
  disc = false,
  followCursor = false,
  lookAt = null,
  progress = null,
  who,
  label,
  headExtra,
  className,
  'data-testid': testId,
}: AgentFaceProps) {
  const uid = useId().replace(/[:]/g, '');
  const level = useMotionLevel();
  const still = level === 'off';
  const loops = level === 'full';
  const rootRef = useRef<SVGSVGElement>(null);
  const [blink, setBlink] = useState(false);
  const [moment, setMoment] = useState<FaceMoment['kind'] | 'wink' | 'boop' | null>(null);
  const [kick, setKick] = useState(0);
  const [cheer, setCheer] = useState(0);
  const [nap, setNap] = useState(false);
  const glanceRef = useRef<{ x: number; y: number; until: number } | null>(null);

  // Napping: the big agent dozes off late at night when nobody has moved the pointer for a while.
  const shown: FaceMood = nap && mood === 'idle' ? 'sleep' : mood;
  const m = MOODS[shown];
  const eye = EYE[eyes];
  const ant: FaceAntenna = antenna ?? (who ? ANTENNAS[hashIndex(who, ANTENNAS.length)] : 'ball');

  // Springs: gaze (eyes on the visor) and head tilt. Driven from events, never from render.
  const spring = { stiffness: 170, damping: 16, mass: 0.6 };
  const gx = useSpring(0, spring);
  const gy = useSpring(0, spring);
  const tilt = useSpring(0, { stiffness: 120, damping: 12, mass: 0.8 });

  // Natural blinking: every 2.4–6 s (now and then a double blink); not while asleep / happy / still.
  useEffect(() => {
    if (still || shown === 'sleep' || shown === 'success') return;
    let t: ReturnType<typeof setTimeout>;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const next = () => {
      t = setTimeout(() => {
        setBlink(true);
        timers.push(setTimeout(() => setBlink(false), 120));
        if (Math.random() < 0.2)
          timers.push(
            setTimeout(() => {
              setBlink(true);
              timers.push(setTimeout(() => setBlink(false), 110));
            }, 250),
          );
        next();
      }, 2400 + Math.random() * 3600);
    };
    next();
    return () => {
      clearTimeout(t);
      timers.forEach(clearTimeout);
    };
  }, [still, shown]);

  // A happy hop and sparkles when something is done.
  useEffect(() => {
    if (still || mood !== 'success') return;
    setCheer((c) => c + 1);
    setKick((k) => k + 1);
  }, [still, mood]);

  // Nap: idle, night, no pointer for 60 s (big agent only). Any movement wakes it with a perk.
  useEffect(() => {
    if (still || !followCursor || mood !== 'idle') {
      setNap(false);
      return;
    }
    let timer = 0;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (isNight()) setNap(true);
      }, 60_000);
    };
    const wake = () => {
      setNap((was) => {
        if (was) {
          setMoment('perk');
          setKick((k) => k + 1);
          window.setTimeout(() => setMoment(null), 700);
        }
        return false;
      });
      arm();
    };
    arm();
    window.addEventListener('pointermove', wake, { passive: true });
    window.addEventListener('keydown', wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('keydown', wake);
    };
  }, [still, followCursor, mood]);

  // Gaze + tilt towards a point (cursor, lookAt, a glance), else the mood's rest and idle glances.
  useEffect(() => {
    if (still) {
      gx.jump(m.gaze[0]);
      gy.jump(m.gaze[1]);
      tilt.jump(m.tilt);
      return;
    }
    let target: { x: number; y: number } | null = lookAt;
    let wander: [number, number, number] = [0, 0, 0];
    const aim = () => {
      const svg = rootRef.current;
      const glance = glanceRef.current && glanceRef.current.until > Date.now() ? glanceRef.current : null;
      const p = glance ?? target;
      if (p && svg && shown !== 'sleep') {
        const r = svg.getBoundingClientRect();
        const vx = p.x - (r.left + r.width / 2);
        const vy = p.y - (r.top + r.height / 2);
        const d = Math.hypot(vx, vy) || 1;
        const k = Math.min(1, d / 260);
        gx.set((vx / d) * MAX_GX * k);
        gy.set((vy / d) * MAX_GY * k);
        tilt.set(m.tilt + Math.max(-1, Math.min(1, vx / 700)) * MAX_TILT);
      } else {
        gx.set(m.gaze[0] + wander[0]);
        gy.set(m.gaze[1] + wander[1]);
        tilt.set(m.tilt + wander[2]);
      }
    };
    const onMove = (e: PointerEvent) => {
      target = { x: e.clientX, y: e.clientY };
      aim();
    };
    if (followCursor && !lookAt) window.addEventListener('pointermove', onMove, { passive: true });
    aim();
    // Idle: a curious glance or head tilt now and then.
    const idleId =
      shown === 'idle' && !lookAt
        ? window.setInterval(() => {
            if (target && followCursor) return;
            const r = Math.random();
            wander = r < 0.4 ? [0, 0, 0] : r < 0.75 ? [(Math.random() * 2 - 1) * 3.4, (Math.random() * 2 - 1) * 2, 0] : [Math.random() < 0.5 ? -3 : 3, -1, Math.random() < 0.5 ? -9 : 9];
            aim();
          }, 2600 + Math.random() * 2200)
        : 0;
    const tick = window.setInterval(() => {
      if (glanceRef.current) {
        aim();
        if (glanceRef.current.until < Date.now()) glanceRef.current = null;
      }
    }, 400);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.clearInterval(idleId);
      window.clearInterval(tick);
    };
  }, [still, followCursor, lookAt, shown, m.gaze, m.tilt, gx, gy, tilt]);

  // Moments (glance, nod, perk up, yawn).
  useEffect(() => {
    if (still) return;
    return faceSignal.on((mo, target) => {
      if (target && target !== who) return;
      if (mo.kind === 'glance') glanceRef.current = { x: mo.x, y: mo.y, until: Date.now() + 1200 };
      if (mo.kind === 'yawn' && mood !== 'idle') return;
      if (mo.kind === 'perk') setKick((k) => k + 1);
      setMoment(mo.kind);
      window.setTimeout(() => setMoment(null), mo.kind === 'yawn' ? 1600 : mo.kind === 'glance' ? 1250 : 700);
    });
  }, [still, who, mood]);

  // Poke (pointer down on the robot): squash, wink and an antenna boing.
  const poke = () => {
    if (still) return;
    setKick((k) => k + 1);
    setMoment('boop');
    window.setTimeout(() => setMoment('wink'), 160);
    window.setTimeout(() => setMoment(null), 900);
  };

  const small = size <= 28;
  const tiny = size <= 20;
  const eyeScale = tiny ? 1.3 : small ? 1.15 : 1;
  const ry = eye.ry * m.ry * (blink ? 0.08 : 1) * eyeScale;
  const happy = shown === 'success' || moment === 'boop';
  const closed = shown === 'sleep' || moment === 'yawn';
  const ring = typeof progress === 'number' ? Math.max(0, Math.min(1, progress)) : null;
  const C = 2 * Math.PI * 48;
  const style = {
    '--face-size': `${size}px`,
    '--face-ramp-0': `var(--mantine-color-${hue}-0)`,
    '--face-ramp-1': `var(--mantine-color-${hue}-1)`,
    '--face-ramp-2': `var(--mantine-color-${hue}-2)`,
    '--face-ramp-3': `var(--mantine-color-${hue}-3)`,
    '--face-ramp-4': `var(--mantine-color-${hue}-4)`,
    '--face-ramp-5': `var(--mantine-color-${hue}-5)`,
    '--face-ramp-6': `var(--mantine-color-${hue}-6)`,
    '--face-ramp-8': `var(--mantine-color-${hue}-8)`,
    '--face-ramp-9': `var(--mantine-color-${hue}-9)`,
  } as CSSProperties;

  const eyeShape = (cx: number, side: 'l' | 'r') => {
    const cy = 50;
    const w = eye.rx * eyeScale;
    if (happy || (moment === 'wink' && side === 'r'))
      return <path key={side} d={`M${cx - w} ${cy + 3} Q${cx} ${cy - 6.5} ${cx + w} ${cy + 3}`} className="vq-bot__arc" />;
    if (closed) return <path key={side} d={`M${cx - w} ${cy} Q${cx} ${cy + 4.5} ${cx + w} ${cy}`} className="vq-bot__arc" />;
    const h = Math.max(0.7, ry);
    return (
      <g key={side}>
        <rect x={cx - w} y={cy - h} width={w * 2} height={h * 2} rx={Math.min(w, h, eye.r * eyeScale + 1)} className="vq-bot__eye" />
        {!small && h > 3 ? <circle cx={cx + w * 0.38} cy={cy - h * 0.45} r={1.5} className="vq-bot__glint" /> : null}
      </g>
    );
  };

  const mouth =
    moment === 'yawn' ? (
      <ellipse cx={50} cy={63} rx={3.2} ry={3.8} className="vq-bot__mouth-fill" />
    ) : shown === 'speaking' ? (
      <rect x={45} y={61} width={10} height={4} rx={2} className="vq-bot__mouth-fill vq-bot__talk" />
    ) : shown === 'thinking' ? (
      <g className="vq-bot__dots">
        <circle cx={44.5} cy={63} r={1.5} />
        <circle cx={50} cy={63} r={1.5} />
        <circle cx={55.5} cy={63} r={1.5} />
      </g>
    ) : (
      <path d={m.mouth} className="vq-bot__mouth" />
    );

  const antennaEl =
    ant === 'none' ? null : ant === 'twin' ? (
      <>
        <path d="M41 20 L36 8.5" className="vq-bot__stem" />
        <path d="M59 20 L64 8.5" className="vq-bot__stem" />
        <circle cx={35.5} cy={7.5} r={3.6} className="vq-bot__bulb" />
        <circle cx={64.5} cy={7.5} r={3.6} className="vq-bot__bulb" />
      </>
    ) : ant === 'spark' ? (
      <>
        <path d="M50 19 L50 10" className="vq-bot__stem" />
        <path d="M50 1.5 L52.2 5.8 L56.5 8 L52.2 10.2 L50 14.5 L47.8 10.2 L43.5 8 L47.8 5.8 Z" className="vq-bot__bulb" />
      </>
    ) : (
      <>
        <path d="M50 19 Q49 13 50 9.5" className="vq-bot__stem" />
        <circle cx={50} cy={7} r={4.6} className="vq-bot__bulb" />
      </>
    );

  return (
    <svg
      ref={rootRef}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={`vq-face vq-bot ${className ?? ''}`}
      style={style}
      data-mood={shown}
      data-moment={moment ?? undefined}
      data-still={still || undefined}
      data-loops={loops || undefined}
      data-small={small || undefined}
      data-disc={disc || undefined}
      data-antenna={ant}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-testid={testId}
      onPointerDown={poke}
    >
      <defs>
        <linearGradient id={`vqb-shell-${uid}`} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0%" stopColor="var(--bot-shell-top)" />
          <stop offset="100%" stopColor="var(--bot-shell-bottom)" />
        </linearGradient>
        <linearGradient id={`vqb-visor-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--bot-visor-top)" />
          <stop offset="100%" stopColor="var(--bot-visor-bottom)" />
        </linearGradient>
        <clipPath id={`vqb-vclip-${uid}`}>
          <rect x={23} y={32} width={54} height={40} rx={16} />
        </clipPath>
      </defs>

      {shown === 'alert' ? <circle cx="50" cy="52" r="48" className="vq-face__alert" /> : null}
      {ring !== null ? (
        <circle cx="50" cy="52" r="48" className="vq-face__ring" strokeDasharray={`${(C * ring).toFixed(1)} ${C.toFixed(1)}`} transform="rotate(-90 50 52)" data-testid="face-progress" />
      ) : null}
      {!small ? <ellipse cx={50} cy={95} rx={22} ry={2.6} className="vq-bot__shadow" /> : null}

      <g className="vq-bot__float">
        <motion.g className="vq-bot__head" style={{ rotate: tilt }}>
          {/* antenna (springs on poke / perk / success) */}
          <motion.g
            key={`ant-${kick}`}
            className="vq-bot__antenna"
            style={{ originX: 0.5, originY: 1 }}
            initial={{ rotate: 0 }}
            animate={kick && !still ? { rotate: [0, -16, 12, -7, 3, 0] } : { rotate: 0 }}
            transition={{ duration: 0.9, ease: 'easeOut' }}
          >
            {antennaEl}
          </motion.g>
          {/* ear pods */}
          <rect x={7} y={42} width={11} height={22} rx={5.5} className="vq-bot__ear" />
          <rect x={82} y={42} width={11} height={22} rx={5.5} className="vq-bot__ear" />
          {!small ? (
            <>
              <circle cx={12.5} cy={53} r={2.2} className="vq-bot__ear-led" />
              <circle cx={87.5} cy={53} r={2.2} className="vq-bot__ear-led" />
            </>
          ) : null}
          {/* head shell */}
          <rect x={14} y={19} width={72} height={66} rx={27} fill={`url(#vqb-shell-${uid})`} className="vq-bot__shell" />
          {!small ? <path d="M27 30 Q36 22.5 50 22.5" className="vq-bot__gloss" /> : null}
          {/* cheeks */}
          {!tiny ? (
            <>
              <ellipse cx={24} cy={75} rx={4.4} ry={2.4} className="vq-bot__cheek" />
              <ellipse cx={76} cy={75} rx={4.4} ry={2.4} className="vq-bot__cheek" />
            </>
          ) : null}
          {trait === 'freckle' && !tiny ? <path d="M73 77.5 l2.4 -4.4 l-0.2 3 l2.4 -0.4 l-2.6 4.4 l0.3 -3 Z" className="vq-bot__bolt" /> : null}
          {/* visor */}
          <rect x={23} y={32} width={54} height={40} rx={16} fill={`url(#vqb-visor-${uid})`} className="vq-bot__visor" />
          <g clipPath={`url(#vqb-vclip-${uid})`}>
            {!small ? <path d="M27 40 Q38 33.5 56 34.5" className="vq-bot__visor-shine" /> : null}
            {shown === 'working' ? <rect x={23} y={32} width={6} height={40} className="vq-bot__scan" /> : null}
            <motion.g className="vq-bot__gaze" style={{ x: gx, y: gy }}>
              {trait === 'brows' || shown === 'alert' ? (
                <g className="vq-bot__brows">
                  <path d={shown === 'alert' ? 'M32 40.5 L42 38' : 'M32 39.5 L42 39'} />
                  <path d={shown === 'alert' ? 'M68 40.5 L58 38' : 'M68 39.5 L58 39'} />
                </g>
              ) : null}
              {eyeShape(38, 'l')}
              {eyeShape(62, 'r')}
            </motion.g>
            {mouth}
          </g>
          {trait === 'glasses' ? (
            <g className="vq-bot__goggle">
              <circle cx={62} cy={50} r={11} />
              <path d="M73 50 L80 47" />
            </g>
          ) : null}
          {headExtra}
        </motion.g>
      </g>

      {/* Zzz while asleep */}
      {shown === 'sleep' && !small ? (
        <g className="vq-bot__zzz">
          <path d="M74 14 h5 l-5 6 h5" />
          <path d="M83 6 h3.5 l-3.5 4.2 h3.5" />
        </g>
      ) : null}
      {/* sparkles when done */}
      {cheer > 0 && shown === 'success' && !small && !still ? (
        <g key={`cheer-${cheer}`} className="vq-bot__sparkles">
          {[
            [14, 20],
            [86, 16],
            [90, 70],
          ].map(([x, y], i) => (
            <motion.path
              key={i}
              d={`M${x} ${y - 5} L${x + 1.4} ${y - 1.4} L${x + 5} ${y} L${x + 1.4} ${y + 1.4} L${x} ${y + 5} L${x - 1.4} ${y + 1.4} L${x - 5} ${y} L${x - 1.4} ${y - 1.4} Z`}
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: [0, 1.2, 0], opacity: [0, 1, 0] }}
              transition={{ duration: 1.1, delay: 0.12 * i, ease: 'easeOut' }}
              style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            />
          ))}
        </g>
      ) : null}
    </svg>
  );
}
