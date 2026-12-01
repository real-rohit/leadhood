/**
 * One tiny signal that every agent orb on the page reads each frame: its mood (state) and an
 * "energy" level. Typing, the mic level and streamed tokens push energy up; it decays on its own.
 * No React state: the orb reads it inside requestAnimationFrame, so typing never re-renders it.
 */
export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'done';

type Listener = (state: OrbState) => void;

let state: OrbState = 'idle';
let energy = 0;
let mic = 0;
let lastAt = 0;
let doneTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<Listener>();

/** How fast energy falls back (per second, exponential). */
const DECAY = 3.2;

export const orbSignal = {
  get state(): OrbState {
    return state;
  },
  setState(next: OrbState) {
    if (doneTimer) {
      clearTimeout(doneTimer);
      doneTimer = null;
    }
    if (next === state) return;
    state = next;
    listeners.forEach((fn) => fn(next));
  },
  /** "done" settles back to idle by itself after `ms`. */
  settle(ms: number) {
    this.setState('done');
    doneTimer = setTimeout(() => {
      doneTimer = null;
      if (state === 'done') this.setState('idle');
    }, ms);
  },
  /** A short kick: a key press (~0.25) or a streamed token (~0.15). */
  pulse(amount: number) {
    energy = Math.min(1, this.energy() + amount);
    lastAt = now();
  },
  /** Live microphone level 0..1 (0 when the mic is off). */
  setMic(level: number) {
    mic = Math.max(0, Math.min(1, level));
  },
  /** Current energy 0..1, decayed to now, mic included. */
  energy(): number {
    const t = now();
    if (lastAt) {
      energy *= Math.exp((-DECAY * (t - lastAt)) / 1000);
      lastAt = t;
    }
    return Math.min(1, Math.max(energy, mic));
  },
  on(fn: Listener): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
