'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { motion, useAnimate } from 'motion/react';
import { Tooltip } from '@mantine/core';
import { IconInfoCircle, IconMinus } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { AppT } from '@/i18n/app';
import type { WidgetDef, WidgetProps, WidgetSize } from './types';
import { desktopMotion } from '@/theme/tokens.generated';
import { DROP_SPRING, useMotionOk, useSpring } from './motion';
import classes from './widgets.module.css';

const LONG_PRESS_MS = 520;

/** What a widget shows and what a click does (Widget Studio: its own description). */
export function widgetAbout(def: WidgetDef, t: AppT): string {
  return def.blurbText?.trim() || t(def.about ?? def.blurb);
}

export interface WidgetCardProps {
  def: WidgetDef;
  size: WidgetSize;
  settings: Record<string, string>;
  onSettings: (next: Record<string, string>) => void;
  editing?: boolean;
  preview?: boolean;
  /** Bumped after a drop / move so the card plays the landing spring. */
  landKey?: number;
  /** New on the desktop: grow in with the spring. */
  fresh?: boolean;
  /** Alternate jiggle phase so neighbours don't move in lockstep. */
  alt?: boolean;
  onOpen?: () => void;
  onRemove?: () => void;
  /** Right-click or long-press: the size menu at that point. */
  onMenu?: (at: { x: number; y: number }) => void;
  style?: CSSProperties;
}

/** The glass card around one widget body. */
export function WidgetCard({
  def,
  size,
  settings,
  onSettings,
  editing,
  preview,
  landKey = 0,
  fresh,
  alt,
  onOpen,
  onRemove,
  onMenu,
  style,
}: WidgetCardProps) {
  const { t } = useT();
  const spring = useSpring(DROP_SPRING);
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const Icon = def.icon;
  const name = def.label ?? t(def.title);
  const Body = def.Body as React.ComponentType<WidgetProps>;
  const clickable = !!onOpen && !editing && !preview;
  const motionOk = useMotionOk();
  const [scope, animateLand] = useAnimate();
  const [poofing, setPoofing] = useState(false);
  const headless = def.kind === 'clock' && size === 'small';
  // The 'What is this?' button: on the live desktop only (not the gallery, not while arranging).
  const showInfo = !preview && !editing && !headless;
  const aboutId = useId();

  // Landing after a drag / size change: a small bouncy settle (no remount, so data and charts stay).
  const firstLand = useRef(landKey);
  useEffect(() => {
    if (!landKey || landKey === firstLand.current || !scope.current) return;
    void animateLand(scope.current, { scale: [0.95, 1] }, spring);
  }, [landKey, animateLand, scope, spring]);

  /** Remove with a "poof": the card puffs up and fades into a little cloud, then it's gone. */
  const poof = () => {
    if (!onRemove || poofing) return;
    if (!motionOk) return onRemove();
    setPoofing(true);
    window.setTimeout(onRemove, desktopMotion.duration.poof * 1.6);
  };

  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    if (!onMenu || e.button !== 0 || e.pointerType === 'mouse') return;
    const { clientX: x, clientY: y } = e;
    press.current = { x, y, fired: false, timer: window.setTimeout(() => {
      if (press.current) press.current.fired = true;
      onMenu({ x, y });
    }, LONG_PRESS_MS) };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const p = press.current;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) cancelPress();
  };
  const onKey = (e: KeyboardEvent) => {
    if (!clickable) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen?.();
    }
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      onMenu?.({ x: r.left + 24, y: r.top + 24 });
    }
  };

  return (
    <div className={classes.item} style={style}>
      <motion.div
        ref={scope}
        className={classes.itemInner}
        initial={fresh ? { scale: 0.6, opacity: 0 } : false}
        animate={{ scale: 1, opacity: 1 }}
        transition={spring}
      >
        <div
          className={`${classes.itemInner} ${editing && !poofing ? `${classes.jiggle} ${alt ? classes.jiggleAlt : ''}` : ''} ${poofing ? classes.poof : ''}`}
          data-poof={poofing || undefined}
        >
          {poofing && <span className={classes.poofCloud} aria-hidden />}
          {editing && onRemove && (
            <button
              type="button"
              className={`${classes.removeBadge} no-drag`}
              aria-label={t('webDesktopWidgets.edit.removeOne', { name })}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                poof();
              }}
            >
              <IconMinus size={16} stroke={3} />
            </button>
          )}
          <div
            className={`${classes.card} ${clickable ? classes.cardButton : ''} ${def.kind === 'note' ? classes.noteCard : ''} ${headless ? classes.headless : ''}`}
            role={clickable ? 'button' : 'group'}
            tabIndex={preview ? -1 : 0}
            aria-label={name}
            data-widget={def.kind}
            data-custom-widget={def.presetSettings?.widgetId}
            data-size={size}
            onClick={() => {
              if (press.current?.fired) {
                press.current = null;
                return;
              }
              if (clickable) onOpen?.();
            }}
            onKeyDown={onKey}
            onContextMenu={(e) => {
              if (!onMenu) return;
              e.preventDefault();
              onMenu({ x: e.clientX, y: e.clientY });
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={cancelPress}
            onPointerCancel={cancelPress}
          >
            <div className={`${classes.head} ${showInfo ? classes.headWithInfo : ''}`}>
              <span className={classes.chip} style={{ background: def.accent }}>
                <Icon size={13} stroke={2.4} />
              </span>
              <span className={classes.title}>{name}</span>
            </div>
            <div className={classes.body}>
              <Body size={size} settings={settings} onSettings={onSettings} preview={preview} />
            </div>
          </div>
          {showInfo && (
            <Tooltip label={widgetAbout(def, t)} multiline w={260} position="bottom-end" openDelay={150} events={{ hover: true, focus: true, touch: true }} withArrow>
              <button
                type="button"
                className={`${classes.infoBtn} no-drag`}
                aria-label={t('webDesktopWidgets.info.label', { name })}
                aria-describedby={aboutId}
                data-testid="widget-info"
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                <IconInfoCircle size={15} stroke={2} />
                <span id={aboutId} className={classes.srOnly}>
                  {widgetAbout(def, t)}
                </span>
              </button>
            </Tooltip>
          )}
        </div>
      </motion.div>
    </div>
  );
}
