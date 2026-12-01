'use client';

/**
 * Small "life" moments every face on the page may play: a glance towards something (a new
 * notification, an overdue task), a nod (you finished typing), perking up (you came back), a yawn
 * (late at night, now and then). Faces subscribe; nothing re-renders the app.
 */
export type FaceMoment =
  | { kind: 'glance'; x: number; y: number }
  | { kind: 'nod' }
  | { kind: 'perk' }
  | { kind: 'yawn' };

type Listener = (m: FaceMoment, target?: string) => void;
const listeners = new Set<Listener>();

export const faceSignal = {
  /** `target`: only faces with that `who` (e.g. an employee id) react; none = every face. */
  emit(m: FaceMoment, target?: string) {
    listeners.forEach((fn) => fn(m, target));
  },
  /** Glance at an element on screen (its centre). */
  glanceAt(el: Element | null | undefined, target?: string) {
    if (!el) return;
    const r = el.getBoundingClientRect();
    this.emit({ kind: 'glance', x: r.left + r.width / 2, y: r.top + r.height / 2 }, target);
  },
  on(fn: Listener): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
