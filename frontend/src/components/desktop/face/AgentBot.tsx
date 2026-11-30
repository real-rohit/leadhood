'use client';

/**
 * The agent's robot as a button: the big one on the desktop, the avatar of its chat answers, the
 * head of the dock chat, and the floating mini robot that docks in a corner whenever the big one
 * scrolls out of view or is clipped (so the agent's face is always on screen).
 */
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { desktopMotion } from '@/theme/tokens.generated';
import { AgentFace, type AgentFaceProps, type FaceMood } from './AgentFace';
import { orbSignal, type OrbState } from '../agent/orbSignal';

const S = desktopMotion.spring;

/** What the agent is doing right now (thinking / speaking …), from the orb signal. */
export function useOrbState(): OrbState {
  const [s, setS] = useState<OrbState>(orbSignal.state);
  useEffect(() => orbSignal.on(setS), []);
  return s;
}

/** The orb signal's state as a robot mood; `fallback` when the agent is just idle. */
export function moodOfOrb(s: OrbState, fallback: FaceMood = 'idle'): FaceMood {
  return s === 'thinking' ? 'thinking' : s === 'speaking' ? 'speaking' : s === 'listening' ? 'listening' : s === 'done' ? 'success' : fallback;
}

export function AgentBot({
  size,
  label,
  layoutId,
  onClick,
  halo = false,
  className,
  testId = 'agent-orb',
  face,
}: {
  size: number;
  label: string;
  layoutId?: string;
  onClick?: () => void;
  halo?: boolean;
  className?: string;
  testId?: string;
  face: Omit<AgentFaceProps, 'size'>;
}) {
  return (
    <motion.button
      type="button"
      layoutId={layoutId}
      className={`vq-bot-btn ${className ?? ''}`}
      style={{ width: size, height: size, ['--bot-halo' as string]: `var(--mantine-color-${face.hue ?? 'primary'}-4)` }}
      onClick={onClick}
      aria-label={label}
      data-testid={testId}
      data-halo={halo || undefined}
    >
      <AgentFace {...face} size={size} />
    </motion.button>
  );
}

/**
 * Watches `anchor` (the big robot): while less than half of it is on screen — scrolled away, or
 * clipped by a short window — the mini robot floats in a corner. `hidden` keeps it away (an app
 * window, Launchpad or the dock chat is in front).
 */
export function useOffscreen(anchor: RefObject<Element | null>, deps: unknown[] = []): boolean {
  const [off, setOff] = useState(false);
  useEffect(() => {
    const el = anchor.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setOff(false);
      return;
    }
    const io = new IntersectionObserver(([e]) => setOff(e.intersectionRatio < 0.5), { threshold: [0, 0.5, 1] });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return off;
}

export function FloatingMiniBot({ show, label, onClick, face }: { show: boolean; label: string; onClick: () => void; face: Omit<AgentFaceProps, 'size'> }): ReactNode {
  return (
    <AnimatePresence>
      {show ? (
        <motion.div
          key="mini"
          className="vq-bot-mini"
          initial={{ opacity: 0, scale: 0.6, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.6, y: 16 }}
          transition={{ type: 'spring', ...S.snappy }}
          data-testid="agent-mini"
        >
          <AgentBot size={46} label={label} onClick={onClick} testId="agent-mini-button" face={face} />
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
