'use client';

/**
 * The dock's agent chat as a macOS popover: glass, an arrow that points at the Agent icon, a
 * snappy spring that grows out of that arrow, the live robot in the header, the streamed thread,
 * quick actions and "Let agent do it". Extracted from Dock.tsx so the dock only decides when
 * it is open (hover / click / Esc / click outside stay there).
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useT } from '@/i18n/app';
import { desktopMotion } from '@/theme/tokens.generated';
import type { AppItem } from '../useAppRegistry';
import { DesktopAgent } from '../DesktopAgent';
import { AgentBot, moodOfOrb, useOrbState } from '../face/AgentBot';
import { useAgentIdentity } from './identity';

const WIDTH = 392;
const EDGE = 16;
/** Gap between the arrow's tip and the dock. */
const GAP = 8;
/** How far the arrow pokes out under the panel. */
const ARROW = 10;

type Props = {
  open: boolean;
  apps: AppItem[];
  /** The Agent icon in the dock (the arrow points at its centre). */
  anchor: () => Element | null | undefined;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onPointerDown?: () => void;
  onMouseMove?: (e: React.MouseEvent) => void;
};

export function DockAgentPopover({ open, apps, anchor, onMouseEnter, onMouseLeave, onPointerDown, onMouseMove }: Props) {
  const { t } = useT();
  const identity = useAgentIdentity();
  const orbState = useOrbState();
  const [at, setAt] = useState<{ left: number; bottom: number; arrow: number } | null>(null);
  const anchorRef = useRef(anchor);
  useLayoutEffect(() => {
    anchorRef.current = anchor;
  });

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const icon = anchorRef.current();
      const r = icon?.getBoundingClientRect();
      if (!r) return;
      // Centred on the icon (clamped 16 px from the screen edges); the arrow's tip ends 8 px
      // above the dock.
      const dockTop = icon?.closest('.vq-dock')?.getBoundingClientRect().top ?? r.top;
      const cx = r.left + r.width / 2;
      const left = Math.min(Math.max(EDGE, cx - WIDTH / 2), window.innerWidth - WIDTH - EDGE);
      const next = { left, bottom: window.innerHeight - dockTop + GAP + ARROW, arrow: cx - left };
      setAt((prev) =>
        prev && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.arrow - next.arrow) < 0.5 && Math.abs(prev.bottom - next.bottom) < 0.5 ? prev : next,
      );
    };
    // The dock magnifies under the pointer, so the icon's centre moves as the pointer leaves it:
    // follow it each frame while open (one measurement per frame, state only on a real change).
    let raf = 0;
    const loop = () => {
      place();
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [open]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="pop"
          className="vq-pop vq-pop2"
          data-testid="dock-agent-popover"
          style={at ? { left: at.left, bottom: at.bottom, transformOrigin: `${at.arrow}px calc(100% + 10px)`, ['--arrow-x' as string]: `${at.arrow}px` } : undefined}
          role="dialog"
          aria-label={t('webDesktop.dock.agentChat')}
          initial={{ opacity: 0, scale: 0.86, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.92, y: 8, transition: { type: 'spring', ...desktopMotion.spring.windowClose } }}
          transition={{ type: 'spring', ...desktopMotion.spring.snappy }}
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          onPointerDown={onPointerDown}
          onMouseMove={onMouseMove}
        >
          <div className="vq-pop2__glass">
            <div className="vq-pop2__head">
              <AgentBot size={34} label={t('webDesktop.agent.orbLabel')} testId="agent-pop-face" face={{ mood: moodOfOrb(orbState), hue: identity.hue, eyes: identity.eyes, followCursor: true }} />
              <div>
                {t('webDesktop.dock.agent')}
                <small>{t('webDesktop.dock.agentSub')}</small>
              </div>
            </div>
            <DesktopAgent apps={apps} variant="popover" />
          </div>
          <span className="vq-pop2__arrow" aria-hidden />
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
