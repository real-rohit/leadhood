/**
 * The agent cursor engine: runs a script of steps on the real page with a visible AI cursor.
 *
 * Framework-free (plain DOM + gsap) so it runs inside the app and on a bare fixture page.
 * Every wait is a gsap tween held in `pending`, so pause() freezes the cursor mid-flight,
 * resume() carries on from there and stop() ends at once — keeping whatever was already done.
 */
import { gsap } from 'gsap';
import { motion } from '@/theme/tokens.generated';
import { clickAt, centerOf, clearField, fireChange, inView, isTextField, pressEnter, typeChar } from './dom-input';
import { describeTarget, findTarget, OVERLAY_ATTR } from './findTarget';
import { AGENT_CURSOR_CSS, STYLE_ID } from './styles';
import {
  DEFAULT_LABELS,
  type AgentCursorConfig,
  type AgentCursorEventName,
  type AgentCursorEvents,
  type AgentCursorLabels,
  type AgentCursorState,
  type AgentStep,
  type AgentTarget,
  type PauseReason,
  type RunResult,
} from './types';

/**
 * Timing (ms). Move/dwell/ripple/typing are the "agent takes control" spec; fades and settles
 * reuse the motion tokens.
 */
export const TIMING = {
  moveMin: 350,
  moveMax: 600,
  /** ms of travel added per pixel, between moveMin and moveMax. */
  movePerPx: 0.35,
  dwell: 250,
  ripple: 300,
  rippleRadius: 28,
  typeMin: 30,
  typeMax: 45,
  fade: motion.duration.effectsFast,
  reducedFade: 150,
  settle: motion.duration.spatial,
  /** The narration pill eases after the cursor this long (no jitter). */
  pillFollow: motion.duration.spatial,
  /** The page under the narration can change (a list loads): look again this often. */
  pillRecheck: 300,
  targetTimeout: 4000,
  poll: 100,
  /** Real pointer travel (px) that counts as "the user took the mouse". */
  userMoveThreshold: 30,
} as const;

const STOP = Symbol('agent-cursor-stop');

type Pending = { tween: gsap.core.Animation; reject: (e: unknown) => void };
type Listener<K extends AgentCursorEventName> = (payload: AgentCursorEvents[K]) => void;

/** Arrow tip at (2, 2); the I-beam (typing) is centred on the same point. */
const CURSOR_SVG = `<svg width="34" height="40" viewBox="0 0 34 40" aria-hidden="true">
<path class="ac-arrow" d="M2.6 2.2 C2.2 1.9 2 2.1 2 2.6 L2 28.4 C2 29.1 2.6 29.4 3.1 28.9 L9.3 23.1 L14 33.9 C14.2 34.4 14.7 34.6 15.2 34.4 L19 32.8 C19.5 32.6 19.7 32.1 19.5 31.6 L14.9 21 L23.4 21 C24 21 24.3 20.3 23.8 19.9 Z"/>
<path class="ac-ibeam-halo" d="M-2 -8 Q2 -8 2 -5 Q2 -8 6 -8 M2 -5 L2 9 M-2 12 Q2 12 2 9 Q2 12 6 12"/>
<path class="ac-ibeam" d="M-2 -8 Q2 -8 2 -5 Q2 -8 6 -8 M2 -5 L2 9 M-2 12 Q2 12 2 9 Q2 12 6 12"/>
<path class="ac-spark" d="M27 3 L28.6 7.4 L33 9 L28.6 10.6 L27 15 L25.4 10.6 L21 9 L25.4 7.4 Z"/></svg>`;

/** Tiny inline icons for the control bar (fill: currentColor). */
const ICON = {
  pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="2.5" width="3" height="11" rx="1.2"/><rect x="9.5" y="2.5" width="3" height="11" rx="1.2"/></svg>',
  resume: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.9v10.2c0 .7.8 1.1 1.4.7l7.6-5.1c.5-.4.5-1.1 0-1.4L5.9 2.2c-.6-.4-1.4 0-1.4.7z"/></svg>',
  takeover: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.2v9.6c0 .4.5.6.8.3l2.3-2.2 1.8 4.1c.1.3.4.4.7.3l1.3-.6c.3-.1.4-.4.3-.7L8.4 9h3.2c.4 0 .6-.5.3-.8L3.8 1.9c-.3-.3-.8-.1-.8.3z"/></svg>',
  stop: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2.2"/></svg>',
} as const;

/** Trail dots behind the moving cursor. */
const TRAIL = 6;

export class AgentCursorController {
  private _state: AgentCursorState = 'idle';
  private pauseReason: PauseReason | undefined;
  private config: AgentCursorConfig = {};
  private labels: AgentCursorLabels = { ...DEFAULT_LABELS };
  private listeners = new Map<AgentCursorEventName, Set<(p: unknown) => void>>();
  private pending = new Set<Pending>();
  private resumeWaiters: Array<() => void> = [];
  private stopWaiters: Array<(e: unknown) => void> = [];
  private runToken = 0;
  private completed = 0;
  private pos = { x: -100, y: -100 };
  private userMoveOrigin: { x: number; y: number } | null = null;
  private host: HTMLElement | null = null;
  /** The element the cursor is working on: the narration keeps clear of it. */
  private targetRect: DOMRect | null = null;
  private pillKey = '';
  private pillAt: { x: number; y: number } | null = null;
  private pillAtTime = 0;
  private targetEl: Element | null = null;
  private pillTo: { x: (v: number) => void; y: (v: number) => void } | null = null;
  private pillShown = false;
  private trail: Array<{ x: number; y: number }> = [];
  private trailIdle = 0;
  private total = 0;
  private els: {
    root: HTMLElement;
    glow: HTMLElement;
    cursor: HTMLElement;
    ripple: HTMLElement;
    ripple2: HTMLElement;
    ring: HTMLElement;
    dots: HTMLElement[];
    progress: HTMLElement;
    pill: HTMLElement;
    bar: HTMLElement;
    msg: HTMLElement;
    pause: HTMLButtonElement;
    resume: HTMLButtonElement;
    takeover: HTMLButtonElement;
    stop: HTMLButtonElement;
  } | null = null;

  get state(): AgentCursorState {
    return this._state;
  }

  /** Words, translator, openApp and the reduced-motion check (the React layer sets these). */
  configure(config: AgentCursorConfig) {
    this.config = { ...this.config, ...config };
    this.labels = { ...DEFAULT_LABELS, ...this.config.labels };
    this.renderBar();
  }

  /** Put the overlay inside `host` (default: document.body). */
  attach(host?: HTMLElement) {
    this.host = host ?? null;
    if (this.els && host && this.els.root.parentElement !== host) host.appendChild(this.els.root);
  }

  /** Remove the overlay (stops a running script). */
  detach() {
    this.stop();
    gsap.ticker.remove(this.trailLoop);
    this.trailLoopOn = false;
    if (typeof document !== 'undefined') document.documentElement.classList.remove('ac-driving');
    this.pillTo = null;
    this.els?.root.remove();
    this.els = null;
    this.host = null;
  }

  on<K extends AgentCursorEventName>(event: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn as (p: unknown) => void);
    return () => set!.delete(fn as (p: unknown) => void);
  }

  private emit<K extends AgentCursorEventName>(event: K, payload: AgentCursorEvents[K]) {
    for (const fn of this.listeners.get(event) ?? []) {
      try {
        fn(payload);
      } catch (err) {
        console.error('[agent-cursor] listener failed', err);
      }
    }
  }

  private setState(state: AgentCursorState, reason?: PauseReason) {
    this._state = state;
    if (this.els) {
      this.els.root.dataset.paused = String(state === 'paused');
      this.els.root.dataset.state = state;
    }
    this.renderBar();
    this.emit('state', { state, reason });
  }

  private reduced(): boolean {
    if (this.config.reducedMotion) return this.config.reducedMotion();
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }

  private text(s: string, params?: Record<string, string | number>): string {
    const out = this.config.translate ? this.config.translate(s, params) : s;
    return out.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m));
  }

  // ---------------------------------------------------------------- public controls

  /** Runs a script. A script already running is stopped first. Resolves when it ends. */
  async run(steps: AgentStep[]): Promise<RunResult> {
    if (this._state === 'running' || this._state === 'paused') this.stop();
    const token = ++this.runToken;
    this.mount();
    this.showOverlay(true);
    this.listen(true);
    this.setState('running');
    this.emit('start', { total: steps.length });
    this.total = steps.length;
    this.progress(0);

    let completed = 0;
    this.completed = 0;
    let result: RunResult = { status: 'done', completed: 0, total: steps.length };
    try {
      for (let i = 0; i < steps.length; i++) {
        await this.gate();
        const step = steps[i];
        this.emit('step', { index: i, step });
        this.progress(i + 0.35);
        this.placeBar();
        try {
          await this.exec(step);
        } catch (err) {
          if (err === STOP) throw err;
          const message = err instanceof Error ? err.message : String(err);
          this.emit('error', { index: i, message });
          result = { status: 'error', completed, total: steps.length, error: message };
          return result;
        }
        completed++;
        this.completed = completed;
        this.emit('stepDone', { index: i, step });
        this.progress(i + 1);
      }
      result = { status: 'done', completed, total: steps.length };
      this.say(this.labels.done);
      return result;
    } catch (err) {
      if (err !== STOP) throw err;
      result = { status: 'stopped', completed, total: steps.length };
      return result;
    } finally {
      if (token === this.runToken) {
        this.listen(false);
        this.hideRing();
        if (result.status !== 'stopped') this.setState('idle');
        // Leave the last line up a moment, then step aside.
        const fadeAfter = result.status === 'done' ? 900 : 1600;
        gsap.delayedCall(fadeAfter / 1000, () => {
          if (token === this.runToken && this._state !== 'running' && this._state !== 'paused') {
            this.showOverlay(false);
            if (this._state === 'stopped') this.setState('idle');
          }
        });
      }
      this.emit('done', result);
    }
  }

  /** Freezes the cursor where it is. `user` shows "You took control — Resume?". */
  pause(reason: PauseReason = 'api') {
    if (this._state !== 'running') return;
    this.pauseReason = reason;
    for (const p of this.pending) p.tween.pause();
    this.setState('paused', reason);
    this.emit('pause', { reason });
  }

  resume() {
    if (this._state !== 'paused') return;
    this.pauseReason = undefined;
    this.userMoveOrigin = null;
    this.setState('running');
    if (this.els) gsap.to(this.els.glow, { opacity: 1, duration: this.fadeS() });
    for (const p of this.pending) p.tween.resume();
    const waiters = this.resumeWaiters.splice(0);
    waiters.forEach((w) => w());
    this.emit('resume', {});
  }

  /** The user wants the wheel: pause, dim the glow, hide the cursor. Resume brings it back. */
  takeOver() {
    if (this._state !== 'running' && this._state !== 'paused') return;
    if (this._state === 'running') this.pause('user');
    this.pauseReason = 'user';
    this.renderBar();
    if (this.els) gsap.to([this.els.glow, this.els.ring], { opacity: 0, duration: this.fadeS() });
    this.emit('takeover', {});
  }

  /** Ends the script now. What was already done stays done. */
  stop() {
    if (this._state !== 'running' && this._state !== 'paused') return;
    for (const p of this.pending) {
      p.tween.kill();
      p.reject(STOP);
    }
    this.pending.clear();
    this.stopWaiters.splice(0).forEach((r) => r(STOP));
    this.resumeWaiters = [];
    this.pauseReason = undefined;
    this.setState('stopped');
    this.say(this.labels.stopped);
    this.emit('stop', { completed: this.completed });
  }

  // ---------------------------------------------------------------- waiting

  private fadeS(): number {
    return (this.reduced() ? TIMING.reducedFade : TIMING.fade) / 1000;
  }

  /** A tween the run waits on: pausable, and rejected by stop(). */
  private play(tween: gsap.core.Animation): Promise<void> {
    return new Promise((resolve, reject) => {
      const entry: Pending = { tween, reject };
      this.pending.add(entry);
      tween.eventCallback('onComplete', () => {
        this.pending.delete(entry);
        resolve();
      });
      if (this._state === 'paused') tween.pause();
    });
  }

  private sleep(ms: number): Promise<void> {
    return this.play(gsap.delayedCall(Math.max(0, ms) / 1000, () => undefined));
  }

  /** Waits while paused; throws STOP once stopped. */
  private gate(): Promise<void> {
    if (this._state === 'stopped') return Promise.reject(STOP);
    if (this._state !== 'paused') return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.resumeWaiters.push(resolve);
      this.stopWaiters.push(reject);
    });
  }

  private async waitFor(target: AgentTarget, timeout: number = TIMING.targetTimeout): Promise<Element> {
    const start = performance.now();
    let waited = 0;
    for (;;) {
      await this.gate();
      const el = findTarget(target);
      if (el) return el;
      // Paused time does not count against the timeout.
      if (waited >= timeout || performance.now() - start > timeout * 20) {
        throw new Error(`Could not find: ${describeTarget(target)}`);
      }
      await this.sleep(TIMING.poll);
      waited += TIMING.poll;
    }
  }

  // ---------------------------------------------------------------- steps

  private async exec(step: AgentStep) {
    if (step.say && step.kind !== 'say') this.say(this.text(step.say, step.params));
    switch (step.kind) {
      case 'say': {
        const line = this.text(step.say ?? step.text ?? '', step.params);
        this.say(line);
        await this.sleep(step.ms ?? Math.min(2400, Math.max(900, 600 + line.length * 40)));
        return;
      }
      case 'wait':
        if (step.target) await this.waitFor(step.target, step.ms);
        else await this.sleep(step.ms ?? 600);
        return;
      case 'openApp': {
        const id = step.text ?? '';
        if (!step.say) this.say(this.text(this.labels.opening, { app: this.config.appName?.(id) ?? id }));
        if (!this.config.openApp) throw new Error(`No way to open app: ${id}`);
        await this.config.openApp(id);
        await this.sleep(step.ms ?? TIMING.settle);
        this.placeBar();
        return;
      }
      case 'move': {
        const el = await this.reach(step);
        await this.moveTo(centerOf(el));
        this.showRing(el);
        return;
      }
      case 'click': {
        const el = await this.reach(step);
        await this.moveTo(centerOf(el));
        this.showRing(el);
        await this.sleep(TIMING.dwell);
        await this.gate();
        await this.clickEl(el);
        return;
      }
      case 'type': {
        const el = await this.reach(step);
        await this.moveTo(centerOf(el));
        this.showRing(el);
        await this.sleep(TIMING.dwell);
        await this.gate();
        await this.clickEl(el);
        const field = this.editable(el);
        if (!step.append) clearField(field);
        this.setMode('type');
        try {
          for (const ch of this.text(step.text ?? '', step.params)) {
            await this.gate();
            typeChar(field, ch);
            await this.sleep(TIMING.typeMin + Math.random() * (TIMING.typeMax - TIMING.typeMin));
          }
        } finally {
          this.setMode('point');
        }
        fireChange(field);
        if (step.enter) pressEnter(field);
        return;
      }
      case 'scroll': {
        const behavior: ScrollBehavior = this.reduced() ? 'auto' : 'smooth';
        if (step.target) {
          const el = await this.waitFor(step.target, step.ms);
          el.scrollIntoView({ block: 'center', behavior });
          await this.sleep(TIMING.settle);
          await this.moveTo(centerOf(el));
          this.showRing(el);
        } else {
          const box = this.scrollBoxAt(this.pos);
          box.scrollBy({ top: step.amount ?? Math.round(window.innerHeight * 0.6), behavior });
          await this.sleep(TIMING.settle);
        }
        return;
      }
      default:
        throw new Error(`Unknown step: ${(step as { kind: string }).kind}`);
    }
  }

  /** The target, scrolled into view if needed. */
  private async reach(step: AgentStep): Promise<Element> {
    if (!step.target) throw new Error(`Step "${step.kind}" needs a target`);
    const el = await this.waitFor(step.target, step.ms);
    if (!inView(el)) {
      el.scrollIntoView({ block: 'center', behavior: this.reduced() ? 'auto' : 'smooth' });
      await this.sleep(this.reduced() ? 0 : TIMING.settle);
    }
    // Known before the glide, so the narration steps aside while the cursor travels.
    this.targetEl = el;
    this.targetRect = this.boxOf(el);
    this.placePill();
    return el;
  }

  /** A label or wrapper → the input inside it. */
  private editable(el: Element): Element {
    if (isTextField(el) || (el as HTMLElement).isContentEditable) return el;
    const inner = el.querySelector('input,textarea,[contenteditable="true"]');
    return inner ?? el;
  }

  private scrollBoxAt(p: { x: number; y: number }): Element {
    let el: Element | null = document.elementFromPoint(p.x, p.y);
    while (el && el !== document.body) {
      if (!el.closest(`[${OVERLAY_ATTR}]`)) {
        const s = getComputedStyle(el);
        if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight) return el;
      }
      el = el.parentElement;
    }
    return document.scrollingElement ?? document.documentElement;
  }

  private async clickEl(el: Element) {
    const p = centerOf(el);
    this.ripple(p);
    clickAt(el, p);
    await this.sleep(TIMING.ripple / 2);
  }

  // ---------------------------------------------------------------- visuals

  private mount() {
    if (this.els || typeof document === 'undefined') return;
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = AGENT_CURSOR_CSS;
      document.head.appendChild(style);
    }
    const root = document.createElement('div');
    root.className = 'ac-root';
    root.setAttribute(OVERLAY_ATTR, '');
    root.dataset.active = 'false';
    const btn = (k: keyof typeof ICON, hidden = false) =>
      `<button type="button" data-ac="${k}"${hidden ? ' hidden' : ''}>${ICON[k]}<span></span></button>`;
    root.innerHTML = `<div class="ac-glow"><i class="ac-bloom"></i><i class="ac-edge"></i></div><div class="ac-ring"></div>
<div class="ac-ripple"></div><div class="ac-ripple"></div>${'<div class="ac-dot"></div>'.repeat(TRAIL)}
<div class="ac-cursor" data-testid="agent-cursor">${CURSOR_SVG}</div>
<div class="ac-pill" role="status" aria-live="polite" data-testid="agent-cursor-say"></div>
<div class="ac-bar" role="group" data-testid="agent-cursor-bar"><span class="ac-bar-dot" aria-hidden="true"></span><span class="ac-bar-msg"></span>
${btn('pause')}${btn('resume', true)}${btn('takeover')}${btn('stop')}
<div class="ac-progress" aria-hidden="true"><div class="ac-progress-fill"></div></div></div>`;
    (this.host ?? document.body).appendChild(root);
    const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
    this.els = {
      root,
      glow: q('.ac-glow'),
      cursor: q('.ac-cursor'),
      ripple: q('.ac-ripple'),
      ripple2: root.querySelectorAll<HTMLElement>('.ac-ripple')[1],
      ring: q('.ac-ring'),
      dots: Array.from(root.querySelectorAll<HTMLElement>('.ac-dot')),
      progress: q('.ac-progress-fill'),
      pill: q('.ac-pill'),
      bar: q('.ac-bar'),
      msg: q('.ac-bar-msg'),
      pause: q('[data-ac="pause"]'),
      resume: q('[data-ac="resume"]'),
      takeover: q('[data-ac="takeover"]'),
      stop: q('[data-ac="stop"]'),
    };
    this.els.pause.addEventListener('click', () => this.pause('api'));
    this.els.resume.addEventListener('click', () => this.resume());
    this.els.takeover.addEventListener('click', () => this.takeOver());
    this.els.stop.addEventListener('click', () => this.stop());
    if (this.pos.x < 0) this.pos = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    this.place(this.pos.x, this.pos.y);
    this.renderBar();
  }

  private renderBar() {
    const e = this.els;
    if (!e) return;
    const paused = this._state === 'paused';
    const byUser = paused && this.pauseReason === 'user';
    e.bar.setAttribute('aria-label', this.labels.controls);
    e.msg.textContent = byUser ? this.labels.youTookControl : this.labels.agentWorking;
    const label = (b: HTMLButtonElement, text: string) => {
      const span = b.querySelector('span');
      if (span) span.textContent = text;
      else b.textContent = text;
    };
    label(e.pause, this.labels.pause);
    label(e.resume, this.labels.resume);
    label(e.takeover, this.labels.takeOver);
    label(e.stop, this.labels.stop);
    e.pause.hidden = paused;
    e.resume.hidden = !paused;
    e.takeover.hidden = byUser;
  }

  private showOverlay(on: boolean) {
    const e = this.els;
    if (!e) return;
    const d = this.fadeS();
    gsap.killTweensOf([e.glow, e.cursor, e.bar, e.pill]);
    document.documentElement.classList.toggle('ac-driving', on);
    if (on) {
      e.root.dataset.active = 'true';
      this.placeBar();
      gsap.to([e.glow, e.cursor, e.bar], { opacity: 1, duration: d });
    } else {
      this.pillShown = false;
      gsap.to([e.glow, e.cursor, e.bar, e.pill, e.ring, ...e.dots], {
        opacity: 0,
        duration: d,
        onComplete: () => {
          if (this._state === 'idle') e.root.dataset.active = 'false';
        },
      });
    }
  }

  /** Narration: short, big, next to the cursor. */
  private say(line: string) {
    const e = this.els;
    if (!e || !line) return;
    e.pill.textContent = line;
    this.pillKey = '';
    this.emit('say', { text: line });
    // A hidden pill jumps into place; a visible one glides to its new spot.
    this.placePill(!this.pillShown);
    this.pillShown = true;
    gsap.to(e.pill, { opacity: 1, duration: this.fadeS() });
  }

  private place(x: number, y: number) {
    this.pos = { x, y };
    const e = this.els;
    if (!e) return;
    // The arrow tip is at (2, 2) of the SVG.
    gsap.set(e.cursor, { x: x - 2, y: y - 2 });
    this.trailTick();
    this.placePill();
  }

  /** Free screen band: below the menu bar, above the dock (the shell tells us; else the viewport). */
  private band(): { top: number; bottom: number } {
    const b = this.config.insets?.() ?? { top: 0, bottom: window.innerHeight };
    return { top: b.top, bottom: Math.min(b.bottom, window.innerHeight) };
  }

  /**
   * The target's whole box: the element plus its label (Mantine input wrapper / <label for>),
   * so the narration never sits on the field's own label.
   */
  private boxOf(el: Element): DOMRect {
    let r = el.getBoundingClientRect();
    const grow = (o: Element | null | undefined) => {
      if (!o) return;
      const q = o.getBoundingClientRect();
      if (!q.width || !q.height) return;
      const left = Math.min(r.left, q.left);
      const top = Math.min(r.top, q.top);
      r = new DOMRect(left, top, Math.max(r.right, q.right) - left, Math.max(r.bottom, q.bottom) - top);
    };
    const wrap = el.closest('.mantine-InputWrapper-root, [data-agent-box]');
    // Only a wrapper about the field's size (not a whole form).
    if (wrap && wrap.getBoundingClientRect().height < r.height * 4 + 60) grow(wrap);
    const id = (el as HTMLElement).id;
    if (id) grow(document.querySelector(`label[for="${CSS.escape(id)}"]`));
    return r;
  }

  /** How many sample points of `rect` land on text (labels, headings, values). */
  private textHits(rect: { x: number; y: number; w: number; h: number }): number {
    let hits = 0;
    for (const fx of [0.06, 0.3, 0.5, 0.7, 0.94]) {
      for (const fy of [0.2, 0.8]) {
        const x = rect.x + rect.w * fx;
        const y = rect.y + rect.h * fy;
        const under = document.elementsFromPoint(x, y).find((n) => !n.closest(`[${OVERLAY_ATTR}]`));
        if (under && hasOwnText(under) && under.getBoundingClientRect().width * under.getBoundingClientRect().height < rect.w * rect.h * 6) hits++;
      }
    }
    return hits;
  }

  /**
   * Narration placement.
   * With a target: anchored to the target's whole box (label included) — above it with a 12 px
   * gap, else below, right or left — never over the target, never over text where a clear
   * spot exists, always inside the free band (menu bar … dock). Computed once per target and
   * line, then the pill eases there (gsap.quickTo), so it never jitters.
   * Without a target (travelling, opening an app): it trails the cursor.
   */
  private placePill(snap = false) {
    const e = this.els;
    if (!e) return;
    const w = e.pill.offsetWidth || 200;
    const h = e.pill.offsetHeight || 44;
    const M = 16;
    const band = this.band();
    const minY = band.top + 8;
    const maxY = band.bottom - 8 - h;
    const r = this.targetRect;
    const clampX = (x: number) => Math.min(Math.max(M, x), window.innerWidth - w - M);
    let x: number;
    let y: number;
    if (r) {
      const key = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${w},${h}`;
      const fresh = performance.now() - this.pillAtTime < TIMING.pillRecheck;
      const keep =
        this.pillAt && !fresh && key === this.pillKey && this.textHits({ ...this.pillAt, w, h }) === 0;
      if (this.pillAt && key === this.pillKey && (fresh || keep)) {
        ({ x, y } = this.pillAt);
        if (keep) this.pillAtTime = performance.now();
      } else {
        const G = 12;
        const cands = [
          { x: clampX(r.left), y: r.top - h - G },
          { x: clampX(r.left), y: r.bottom + G },
          { x: r.right + G, y: r.top + (r.height - h) / 2 },
          { x: r.left - w - G, y: r.top + (r.height - h) / 2 },
        ];
        const ok = (c: { x: number; y: number }) =>
          c.x >= M && c.x + w <= window.innerWidth - M && c.y >= minY && c.y <= maxY &&
          (c.x + w + 6 < r.left || c.x - 6 > r.right || c.y + h + 6 < r.top || c.y - 6 > r.bottom);
        // Above but on a heading / eyebrow: step up past it once.
        const above = cands[0];
        if (ok(above) && this.textHits({ ...above, w, h }) > 0) cands.splice(1, 0, { x: above.x, y: above.y - h - 8 });
        let best = cands.find(ok) ?? cands[0];
        let bestHits = Infinity;
        for (const c of cands) {
          if (!ok(c)) continue;
          const hits = this.textHits({ ...c, w, h });
          if (hits < bestHits) {
            best = c;
            bestHits = hits;
          }
          if (hits === 0) break;
        }
        x = clampX(best.x);
        y = Math.min(Math.max(minY, best.y), maxY);
        this.pillKey = key;
        this.pillAt = { x, y };
        this.pillAtTime = performance.now();
      }
    } else {
      this.pillKey = '';
      const { x: cx, y: cy } = this.pos;
      x = cx + 24 + w > window.innerWidth - M ? cx - w - 14 : cx + 24;
      y = cy + 30 + h > band.bottom - 8 ? cy - h - 18 : cy + 30;
      x = clampX(x);
      y = Math.min(Math.max(minY, y), maxY);
    }
    if (snap || this.reduced()) {
      gsap.set(e.pill, { x, y });
      this.pillTo = null;
      return;
    }
    if (!this.pillTo) {
      this.pillTo = {
        x: gsap.quickTo(e.pill, 'x', { duration: TIMING.pillFollow / 1000, ease: 'power3.out' }),
        y: gsap.quickTo(e.pill, 'y', { duration: TIMING.pillFollow / 1000, ease: 'power3.out' }),
      };
    }
    this.pillTo.x(x);
    this.pillTo.y(y);
  }

  /** The control bar: centred in the open window's title bar, else just under the menu bar. */
  private placeBar() {
    const e = this.els;
    if (!e) return;
    const anchor = this.config.barAnchor?.();
    const a = anchor?.getBoundingClientRect();
    const h = e.bar.offsetHeight || 36;
    const top = a && a.height ? a.top + (a.height - h) / 2 : this.band().top + 8;
    e.bar.style.top = `${Math.max(0, Math.round(top))}px`;
    e.glow.style.top = `${Math.round(this.band().top)}px`;
  }

  /** Comet trail: each dot trails a few frames behind; it melts into the cursor when it stops. */
  private trailTick() {
    const e = this.els;
    if (!e || this.reduced()) return;
    this.trail.unshift({ ...this.pos });
    this.trail.length = Math.min(this.trail.length, TRAIL * 2 + 1);
    this.trailIdle = 0;
    if (!this.trailLoopOn) {
      this.trailLoopOn = true;
      gsap.ticker.add(this.trailLoop);
    }
    this.drawTrail();
  }

  private trailLoopOn = false;
  private recheck = () => {
    if (!this.targetRect || !this.pillShown || performance.now() - this.pillAtTime < TIMING.pillRecheck) return;
    if (this.targetEl?.isConnected) this.targetRect = this.boxOf(this.targetEl);
    this.placePill();
  };
  private trailLoop = () => {
    // Keep feeding the resting position so the tail catches up, then stop.
    if (++this.trailIdle > 1) this.trail.unshift({ ...this.pos });
    this.trail.length = Math.min(this.trail.length, TRAIL * 2 + 1);
    this.drawTrail();
    if (this.trailIdle > TRAIL * 2 + 2) {
      gsap.ticker.remove(this.trailLoop);
      this.trailLoopOn = false;
    }
  };

  private drawTrail() {
    const e = this.els;
    if (!e) return;
    e.dots.forEach((d, i) => {
      const p = this.trail[(i + 1) * 2] ?? this.pos;
      const gap = Math.hypot(p.x - this.pos.x, p.y - this.pos.y);
      const k = 1 - (i + 1) / (TRAIL + 1);
      gsap.set(d, { x: p.x, y: p.y, scale: 0.35 + 0.65 * k, opacity: gap < 3 ? 0 : 0.55 * k });
    });
  }

  private setMode(mode: 'point' | 'type') {
    if (this.els) this.els.cursor.dataset.mode = mode;
  }

  private progress(done: number) {
    const e = this.els;
    if (!e) return;
    const pct = this.total ? Math.min(100, (done / this.total) * 100) : 0;
    e.progress.style.width = `${pct}%`;
  }

  /** Smooth, slightly curved travel; a jump under reduced motion. */
  private async moveTo(to: { x: number; y: number }) {
    const from = { ...this.pos };
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) return;
    if (this.reduced()) {
      this.place(to.x, to.y);
      return;
    }
    const ms = Math.min(TIMING.moveMax, Math.max(TIMING.moveMin, TIMING.moveMin + (dist - 100) * TIMING.movePerPx));
    const bend = Math.min(dist * 0.18, 90);
    const cx = (from.x + to.x) / 2 + (-dy / dist) * bend;
    const cy = (from.y + to.y) / 2 + (dx / dist) * bend;
    const o = { t: 0 };
    await this.play(
      gsap.to(o, {
        t: 1,
        duration: ms / 1000,
        ease: 'power2.inOut',
        onUpdate: () => {
          const t = o.t;
          const u = 1 - t;
          this.place(u * u * from.x + 2 * u * t * cx + t * t * to.x, u * u * from.y + 2 * u * t * cy + t * t * to.y);
        },
      }),
    );
  }

  private showRing(el: Element) {
    const e = this.els;
    if (!e) return;
    const r = el.getBoundingClientRect();
    this.targetEl = el;
    this.targetRect = this.boxOf(el);
    const pad = 6;
    gsap.set(e.ring, { x: r.left - pad, y: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 });
    gsap.to(e.ring, { opacity: 1, duration: this.fadeS() });
  }

  private hideRing() {
    this.targetRect = null;
    this.targetEl = null;
    if (this.els) gsap.to(this.els.ring, { opacity: 0, duration: this.fadeS() });
  }

  private ripple(p: { x: number; y: number }) {
    const e = this.els;
    if (!e || this.reduced()) return;
    const size = TIMING.rippleRadius * 2;
    const d = TIMING.ripple / 1000;
    gsap.fromTo(
      e.ripple,
      { x: p.x, y: p.y, xPercent: -50, yPercent: -50, width: 0, height: 0, opacity: 0.9 },
      { width: size, height: size, opacity: 0, duration: d, ease: 'power2.out' },
    );
    gsap.fromTo(
      e.ripple2,
      { x: p.x, y: p.y, xPercent: -50, yPercent: -50, width: 0, height: 0, opacity: 0.7 },
      { width: size * 1.7, height: size * 1.7, opacity: 0, duration: d * 1.5, delay: d * 0.2, ease: 'power2.out' },
    );
    // The cursor presses down and springs back.
    gsap.fromTo(e.cursor, { scale: 0.86 }, { scale: 1, duration: d, ease: 'back.out(3)', transformOrigin: '2px 2px' });
  }

  // ---------------------------------------------------------------- the user takes the wheel

  private onKey = (ev: KeyboardEvent) => {
    if (!ev.isTrusted) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      this.stop();
      return;
    }
    if (this.inOverlay(ev.target)) return;
    if (this._state === 'running') this.pause('user');
  };

  private onPointerDown = (ev: PointerEvent) => {
    if (!ev.isTrusted || this.inOverlay(ev.target)) return;
    if (this._state === 'running') this.pause('user');
  };

  private onWheel = (ev: WheelEvent) => {
    if (ev.isTrusted && this._state === 'running') this.pause('user');
  };

  private onPointerMove = (ev: PointerEvent) => {
    if (!ev.isTrusted || this._state !== 'running' || this.inOverlay(ev.target)) return;
    if (!this.userMoveOrigin) {
      this.userMoveOrigin = { x: ev.clientX, y: ev.clientY };
      return;
    }
    const d = Math.hypot(ev.clientX - this.userMoveOrigin.x, ev.clientY - this.userMoveOrigin.y);
    if (d > TIMING.userMoveThreshold) this.pause('user');
  };

  private inOverlay(t: EventTarget | null): boolean {
    return t instanceof Element && Boolean(t.closest(`[${OVERLAY_ATTR}]`));
  }

  private listen(on: boolean) {
    if (typeof window === 'undefined') return;
    const m = on ? 'addEventListener' : 'removeEventListener';
    window[m]('keydown', this.onKey as EventListener, true);
    window[m]('pointerdown', this.onPointerDown as EventListener, true);
    window[m]('wheel', this.onWheel as EventListener, { capture: true, passive: true } as AddEventListenerOptions);
    window[m]('pointermove', this.onPointerMove as EventListener, true);
    if (on) gsap.ticker.add(this.recheck);
    else gsap.ticker.remove(this.recheck);
    this.userMoveOrigin = null;
  }
}

/** The one controller for the page. */
export const agentCursor = new AgentCursorController();

/** True when the element itself holds visible words (not only nested elements). */
function hasOwnText(el: Element): boolean {
  for (const n of Array.from(el.childNodes)) if (n.nodeType === 3 && n.textContent && n.textContent.trim()) return true;
  return el instanceof HTMLInputElement && Boolean(el.value || el.placeholder);
}
