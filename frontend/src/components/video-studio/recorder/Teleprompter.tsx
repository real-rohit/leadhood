'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { lineAt, type PreparedScript } from './logic';
import type { PrompterPlacement } from './types';
import classes from './StudioRecorder.module.css';

/** Where the current line sits, from the top of the teleprompter box (0..1). */
const READING_LINE = 0.3;

export interface TeleprompterProps {
  script: PreparedScript;
  shownRef: RefObject<number>;
  line: number;
  fontSize: number;
  mirror: boolean;
  highlight: boolean;
  placement: PrompterPlacement;
  emptyText: string;
  endText: string;
  atEnd: boolean;
  status?: string;
}

/**
 * Script lines that scroll so the current one stays on the reading line, near the lens.
 * The scroll is applied straight to the DOM each frame (no React re-render per frame).
 */
export function Teleprompter(props: TeleprompterProps) {
  const { script, shownRef, line, fontSize, mirror, highlight, placement } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLParagraphElement | null>>([]);

  useEffect(() => {
    let raf = 0;
    let lastY = NaN;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const box = boxRef.current;
      const track = trackRef.current;
      if (!box || !track || !script.lines.length) return;
      const { line: l, frac } = lineAt(script, shownRef.current ?? 0);
      const el = lineRefs.current[l];
      if (!el) return;
      const y = box.clientHeight * READING_LINE - (el.offsetTop + el.offsetHeight * frac);
      if (Math.abs(y - lastY) < 0.25) return;
      lastY = y;
      track.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)${mirror ? ' scaleX(-1)' : ''}`;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [script, shownRef, mirror, fontSize]);

  const boxClass = [classes.prompter, placement === 'overlay' ? classes.prompterOverlay : classes.prompterAbove].join(' ');

  if (!script.lines.length) {
    return (
      <div className={boxClass}>
        <div className={classes.prompterEmpty}>{props.emptyText}</div>
      </div>
    );
  }

  return (
    <div ref={boxRef} className={boxClass} data-testid="teleprompter" data-line={line} aria-live="off">
      <div
        className={classes.prompterMarker}
        style={{ top: `calc(${READING_LINE * 100}% - 0.1em)`, fontSize }}
        aria-hidden
      />
      <div ref={trackRef} className={classes.prompterTrack} style={{ fontSize }}>
        {script.lines.map((l, i) => {
          const cls = [classes.prompterLine];
          if (i < line) cls.push(classes.prompterLineDone);
          if (i === line) cls.push(highlight ? classes.prompterLineHighlight : classes.prompterLineCurrent);
          return (
            <p
              key={l.id}
              ref={(el) => {
                lineRefs.current[i] = el;
              }}
              className={cls.join(' ')}
              data-current={i === line || undefined}
            >
              {l.cue ? <span className={classes.prompterCue}>{l.cue}</span> : null}
              {l.text}
            </p>
          );
        })}
        <p className={`${classes.prompterLine} ${classes.prompterLineDone}`}>{props.atEnd ? props.endText : ' '}</p>
      </div>
      {props.status ? <div className={classes.prompterStatus}>{props.status}</div> : null}
    </div>
  );
}
