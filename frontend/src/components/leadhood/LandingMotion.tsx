'use client';

/**
 * Motion for the Leadhood landing: small client islands around a server-rendered page.
 * Reveal-on-scroll uses the marketing kit's useRevealGroup ([data-reveal] → [data-in]), with the
 * kit's contract: hidden state only once [data-js] is on the root, so without JS nothing is hidden.
 * Everything here settles on its final state under prefers-reduced-motion.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { useInView, useMediaQuery, useMergedRefs, useRevealGroup } from '@/components/marketing/hooks';
import styles from './Landing.module.css';

const REDUCED = '(prefers-reduced-motion: reduce)';

/** The page root: <main> with scroll reveal. Elements already on screen are shown at once. */
export function RevealRoot({ className, children }: { className?: string; children: ReactNode }) {
  const own = useRef<HTMLElement | null>(null);
  const group = useRevealGroup<HTMLElement>();
  const ref = useMergedRefs<HTMLElement>(own, group);
  useLayoutEffect(() => {
    const root = own.current;
    if (!root) return;
    const fold = window.innerHeight;
    root.querySelectorAll('[data-reveal]:not([data-in])').forEach((el) => {
      if (el.getBoundingClientRect().top < fold) el.setAttribute('data-in', '');
    });
    root.setAttribute('data-js', '');
  }, []);
  return (
    <main ref={ref} className={className}>
      {children}
    </main>
  );
}

/** One word in the headline that cycles; reads as the first word to screen readers and without motion. */
export function RotatingWord({ words, interval = 2400 }: { words: string[]; interval?: number }) {
  const reduced = useMediaQuery(REDUCED);
  const [i, setI] = useState(0);
  useEffect(() => {
    if (reduced || words.length < 2) return;
    const t = window.setInterval(() => setI((n) => (n + 1) % words.length), interval);
    return () => window.clearInterval(t);
  }, [reduced, words.length, interval]);
  const shown = reduced ? 0 : i;
  // The holder takes the width of the word on show, so a short word leaves no gap after it.
  const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = wordRefs.current[shown];
      if (el) setWidth(el.getBoundingClientRect().width);
    };
    measure();
    window.addEventListener('resize', measure);
    void document.fonts?.ready.then(measure);
    return () => window.removeEventListener('resize', measure);
  }, [shown]);
  return (
    <span className={styles.rotator}>
      <span className={styles.srOnly}>{words[0]}</span>
      <span className={styles.rotatorStack} aria-hidden="true" style={width == null ? undefined : { width }}>
        {words.map((w, k) => (
          <span
            key={w}
            ref={(el) => {
              wordRefs.current[k] = el;
            }}
            className={styles.rotatorWord}
            data-state={k === shown ? 'in' : k === (shown + words.length - 1) % words.length ? 'out' : 'wait'}
          >
            {w}
          </span>
        ))}
      </span>
    </span>
  );
}

/** Counts 0 → value the first time it scrolls into view. Server and no-JS render the value. */
function useCountUp(target: number, durationMs = 1400) {
  const reduced = useMediaQuery(REDUCED);
  const [ref, inView] = useInView<HTMLElement>({ threshold: 0.4, once: true });
  const [n, setN] = useState(target);
  const started = useRef(false);
  useLayoutEffect(() => {
    if (!reduced && !started.current) setN(0);
  }, [reduced]);
  useEffect(() => {
    if (!inView || started.current) return;
    started.current = true;
    if (reduced) {
      setN(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      setN(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [inView, reduced, target, durationMs]);
  return [ref, reduced ? target : n] as const;
}

/** A stat number such as "87" or "40+": the digits count up, the rest stays. */
export function CountUp({ value, className }: { value: string; className?: string }) {
  const m = /^(\d+)(.*)$/.exec(value);
  const [ref, n] = useCountUp(m ? Number(m[1]) : 0);
  if (!m) return <div className={className}>{value}</div>;
  return (
    <div ref={ref as (el: HTMLDivElement | null) => void} className={className}>
      <span className={styles.srOnly}>{value}</span>
      <span aria-hidden="true">
        {n}
        {m[2]}
      </span>
    </div>
  );
}

/** The score dial: the ring and the number fill to `score` when it scrolls into view. */
export function ScoreDial({ score, label }: { score: number; label: string }) {
  const [ref, n] = useCountUp(score, 1600);
  return (
    <div ref={ref as (el: HTMLDivElement | null) => void} className={styles.dial} style={{ ['--v' as string]: n } as CSSProperties}>
      <div className={styles.dialInner}>
        <span className={styles.dialN}>
          <span className={styles.srOnly}>{score}</span>
          <span aria-hidden="true">{n}</span>
        </span>
        <span className={styles.dialL}>{label}</span>
      </div>
    </div>
  );
}

/**
 * A light that follows the pointer over any [data-spot] child: sets --mx / --my on that child.
 * Pointer only; touch and keyboard see the cards as they are.
 */
export function Spotlight({ className, children, ...rest }: { className?: string; children: ReactNode } & Record<`data-${string}`, string>) {
  const onMove = useCallback((e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-spot]');
    if (!card || !e.currentTarget.contains(card)) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, []);
  return (
    <div className={className} onPointerMove={onMove} {...rest}>
      {children}
    </div>
  );
}
