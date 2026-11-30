'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, animate, motion as m, useMotionValue, useSpring, useTransform } from 'motion/react';
import { desktopMotion, motion as tokens } from '@/theme/tokens.generated';
import { IconBellOff, IconMessageChatbot, IconSparkles, IconTextSize, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useMotionLevel, type MotionLevel } from '@/components/assistant/motion';
import classes from './menubar.module.css';
import { useLiquidLens } from '../glass/liquidLens';
import { TEXT_SIZE_MAX, TEXT_SIZE_MIN, type MenubarPrefs } from './prefs';

/** macOS Control Center spring (snappy). */
export const CONTROL_CENTER_SPRING = { type: 'spring', ...desktopMotion.spring.snappy } as const;

interface Props {
  opened: boolean;
  onClose: () => void;
  prefs: MenubarPrefs;
  setPref: <K extends keyof MenubarPrefs>(key: K, value: MenubarPrefs[K]) => void;
  /** Where it opens from: under the top bar, or upward from the bottom-left tray. */
  anchor?: 'bar' | 'tray';
}

const MOTION_ORDER: MotionLevel[] = ['full', 'less', 'off'];

/** Esc closes, focus moves into the panel while it is open. */
export function usePanelKeys(opened: boolean, onClose: () => void) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!opened) return;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened, onClose]);
  return ref;
}

/**
 * macOS Control Center: a drop-down glass panel under the status item with a 2-column grid of
 * 64 px modules, one per control (AI replies, Sounds, Do not disturb, Animations), each the same
 * two lines (title, On/Off), and a full-width Text size capsule that fills to its value, springs,
 * ticks per step and rubber-bands at its ends.
 */
export function ControlCenter({ opened, onClose, prefs, setPref, anchor = 'bar' }: Props) {
  const { t } = useT();
  const level = useMotionLevel();
  const panelRef = usePanelKeys(opened, onClose);
  useLiquidLens('cc', panelRef, opened);
  const spring = level === 'full' ? CONTROL_CENTER_SPRING : { duration: level === 'off' ? 0 : tokens.duration.effects / 1000 };
  const motionLabel = { full: t('webDesktopMenubar.cc.motionFull'), less: t('webDesktopMenubar.cc.motionLess'), off: t('webDesktopMenubar.cc.motionOff') }[prefs.motion];

  return (
    <AnimatePresence>
      {opened ? (
        <>
          <div key="cc-scrim" className={classes.ccScrim} data-anchor={anchor} onClick={onClose} aria-hidden />
          <m.aside
            key="cc-panel"
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={t('webDesktopMenubar.controlCenter')}
            data-testid="control-center"
            className={`${classes.panel} ${classes.cc}`}
            style={{ transformOrigin: anchor === 'tray' ? 'bottom left' : 'top right' }}
            data-anchor={anchor}
            initial={{ opacity: 0, scale: 0.96, y: anchor === 'tray' ? 6 : -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -4, transition: { duration: level === 'off' ? 0 : tokens.duration.effects / 1000 } }}
            transition={spring}
          >
            <div className={classes.ccGrid}>
              <div className={classes.module}>
                <ToggleRow icon={<IconMessageChatbot size={17} stroke={1.75} />} label={t('webDesktopMenubar.cc.aiShort')} title={t('webDesktopMenubar.cc.aiChats')} checked={prefs.aiMyChats} onChange={(v) => setPref('aiMyChats', v)} testId="cc-ai" />
              </div>
              <div className={classes.module}>
                <ToggleRow
                  icon={prefs.sounds ? <IconVolume size={17} stroke={1.75} /> : <IconVolumeOff size={17} stroke={1.75} />}
                  label={t('webDesktopMenubar.cc.sounds')}
                  checked={prefs.sounds}
                  onChange={(v) => setPref('sounds', v)}
                  testId="cc-sounds"
                />
              </div>
              <div className={classes.module}>
                <ToggleRow icon={<IconBellOff size={17} stroke={1.75} />} label={t('webDesktopMenubar.cc.dnd')} checked={prefs.dnd} onChange={(v) => setPref('dnd', v)} testId="cc-dnd" />
              </div>
              <div className={classes.module}>
                <button
                  type="button"
                  className={classes.ccRow}
                  data-on={prefs.motion !== 'off' || undefined}
                  onClick={() => setPref('motion', MOTION_ORDER[(MOTION_ORDER.indexOf(prefs.motion) + 1) % MOTION_ORDER.length])}
                  aria-label={`${t('webDesktopMenubar.cc.motion')}: ${motionLabel}`}
                  data-testid="cc-motion"
                  data-value={prefs.motion}
                >
                  <span className={classes.ccCircle}>
                    <IconSparkles size={17} stroke={1.75} />
                  </span>
                  <span className={classes.ccRowText}>
                    <span className={classes.ccRowLabel}>{t('webDesktopMenubar.cc.motion')}</span>
                    <span className={classes.ccRowSub}>{motionLabel}</span>
                  </span>
                </button>
              </div>
              <div className={`${classes.module} ${classes.moduleFull}`}>
                <span className={classes.moduleTitle}>
                  {t('webDesktopMenubar.cc.textSize')}
                  <span className={classes.moduleValue} data-testid="cc-text-size-value">{prefs.textSize}%</span>
                </span>
                {/* Small and large "A" at the ends say which way is bigger (critique #19). */}
                <div className={classes.sliderRow}>
                  <span className={classes.sliderEndSmall} aria-hidden data-testid="cc-text-size-small">A</span>
                  <SpringSlider
                  label={t('webDesktopMenubar.cc.textSize')}
                  min={TEXT_SIZE_MIN}
                  max={TEXT_SIZE_MAX}
                  step={5}
                  value={prefs.textSize}
                  onChange={(v) => setPref('textSize', v)}
                  icon={<IconTextSize size={15} stroke={2} />}
                  animate={level === 'full'}
                  testId="cc-text-size"
                />
                  <span className={classes.sliderEndLarge} aria-hidden data-testid="cc-text-size-large">A</span>
                </div>
              </div>
            </div>
          </m.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}

/** One macOS module row: round icon button that fills with the accent when on, label and On/Off under it. */
function ToggleRow({ icon, label, title, checked, onChange, testId }: { icon: ReactNode; label: string; title?: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  const { t } = useT();
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={title ?? label} title={title} className={classes.ccRow} data-on={checked || undefined} data-testid={testId} onClick={() => onChange(!checked)}>
      <span className={classes.ccCircle}>{icon}</span>
      <span className={classes.ccRowText}>
        <span className={classes.ccRowLabel}>{label}</span>
        <span className={classes.ccRowSub}>{checked ? t('webDesktopMenubar.on') : t('webDesktopMenubar.off')}</span>
      </span>
    </button>
  );
}

/** How far (px) a drag past the end can stretch the track at most. */
const STRETCH_MAX = 14;
/** Rubber band: the further you pull, the less it gives (iOS/macOS formula). */
const rubber = (over: number, dim: number) => (1 - 1 / ((over * 0.55) / dim + 1)) * dim;

/**
 * The macOS Control Center slider: a 28 px capsule that fills to its value (no knob), the fill follows
 * a spring (snappy), its glyph gives a small "tick" on every step, and dragging past either end
 * stretches the track a little and springs back on release. Keyboard: ←/→/↑/↓, Home/End, PageUp/Down.
 */
export function SpringSlider({
  label,
  min,
  max,
  step,
  value,
  onChange,
  icon,
  animate: springy,
  testId,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  icon?: ReactNode;
  animate: boolean;
  testId?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLSpanElement>(null);
  const frac = (value - min) / (max - min);
  const target = useMotionValue(frac);
  const fill = useSpring(target, desktopMotion.spring.snappy);
  const stretch = useMotionValue(0);
  const stretchSpring = useSpring(stretch, desktopMotion.spring.bouncy);
  const width = useTransform(springy ? fill : target, (f) => `${Math.max(0, Math.min(1, f)) * 100}%`);
  const scaleX = useTransform(springy ? stretchSpring : stretch, (s) => 1 + Math.abs(s) / 300);
  const scaleY = useTransform(springy ? stretchSpring : stretch, (s) => 1 - Math.abs(s) / 220);
  const origin = useTransform(stretch, (s) => (s < 0 ? 'right center' : 'left center'));
  const last = useRef(value);

  useEffect(() => {
    target.set(frac);
    if (last.current !== value && springy && knobRef.current) {
      animate(knobRef.current, { scale: [1, 1.12, 1] }, { type: 'spring', ...desktopMotion.spring.press });
    }
    last.current = value;
  }, [frac, value, target, springy]);

  const snap = (raw: number) => Math.min(max, Math.max(min, Math.round(raw / step) * step));
  const fromPointer = (clientX: number) => {
    const r = trackRef.current?.getBoundingClientRect();
    if (!r) return;
    const f = (clientX - r.left) / r.width;
    const over = clientX < r.left ? -(r.left - clientX) : clientX > r.right ? clientX - r.right : 0;
    stretch.set(over === 0 ? 0 : Math.sign(over) * rubber(Math.abs(over), STRETCH_MAX));
    const v = snap(min + Math.min(1, Math.max(0, f)) * (max - min));
    if (v !== value) onChange(v);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const big = (max - min) / 4;
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowUp' ? value + step
      : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? value - step
      : e.key === 'PageUp' ? value + big
      : e.key === 'PageDown' ? value - big
      : e.key === 'Home' ? min
      : e.key === 'End' ? max
      : null;
    if (next === null) return;
    e.preventDefault();
    const v = snap(next);
    if (v !== value) onChange(v);
    else if (springy) {
      // Pushing against the end: a short stretch and back, like a haptic bump.
      stretch.set(next > max ? STRETCH_MAX / 2 : -STRETCH_MAX / 2);
      window.setTimeout(() => stretch.set(0), 90);
    }
  };

  return (
    <m.div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${value}%`}
      className={classes.slider}
      style={{ scaleX, scaleY, transformOrigin: origin }}
      data-testid={testId}
      onKeyDown={onKey}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        fromPointer(e.clientX);
      }}
      onPointerMove={(e) => {
        if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) fromPointer(e.clientX);
      }}
      onPointerUp={() => stretch.set(0)}
      onPointerCancel={() => stretch.set(0)}
    >
      <m.span className={classes.sliderFill} style={{ width }} />
      {icon ? (
        <span ref={knobRef} className={classes.sliderIcon}>
          {icon}
        </span>
      ) : null}
    </m.div>
  );
}
