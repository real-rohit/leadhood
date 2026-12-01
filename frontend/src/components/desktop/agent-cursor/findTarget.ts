/**
 * Finds the element a step acts on: a CSS selector, `role=…[name=…]`, `{ role, name }` or `{ text }`.
 * Role + name follow Playwright's getByRole closely enough for app screens: explicit `role`,
 * the common implicit roles, and the accessible name from aria-labelledby / aria-label /
 * <label> / placeholder / title / text. Hidden elements and the cursor overlay are skipped.
 */
import type { AgentTarget } from './types';

export const OVERLAY_ATTR = 'data-agent-cursor-ui';

const IMPLICIT: Record<string, (el: Element) => boolean> = {
  button: (el) =>
    el.tagName === 'BUTTON' ||
    (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes((el as HTMLInputElement).type)) ||
    el.tagName === 'SUMMARY',
  link: (el) => el.tagName === 'A' && el.hasAttribute('href'),
  textbox: (el) =>
    el.tagName === 'TEXTAREA' ||
    (el.tagName === 'INPUT' &&
      ['text', 'email', 'tel', 'url', ''].includes((el as HTMLInputElement).type) &&
      !el.hasAttribute('list')) ||
    (el as HTMLElement).isContentEditable,
  searchbox: (el) => el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'search',
  combobox: (el) =>
    el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.hasAttribute('list')),
  checkbox: (el) => el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'checkbox',
  radio: (el) => el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'radio',
  heading: (el) => /^H[1-6]$/.test(el.tagName),
  listitem: (el) => el.tagName === 'LI',
  row: (el) => el.tagName === 'TR',
  img: (el) => el.tagName === 'IMG' && el.hasAttribute('alt'),
};

const CANDIDATES =
  'button,a[href],input,textarea,select,summary,[role],[contenteditable="true"],h1,h2,h3,h4,h5,h6,li,tr,img[alt]';

function roleOf(el: Element): string | null {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit.split(/\s+/)[0];
  for (const [role, test] of Object.entries(IMPLICIT)) if (test(el)) return role;
  return null;
}

function textOf(el: Element): string {
  return (el.textContent || '').replace(/\s+/g, ' ').trim();
}

/** Accessible name, close enough to the spec for real screens. */
export function accessibleName(el: Element): string {
  const doc = el.ownerDocument;
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const s = labelledBy
      .split(/\s+/)
      .map((id) => doc.getElementById(id))
      .filter(Boolean)
      .map((n) => textOf(n!))
      .join(' ')
      .trim();
    if (s) return s;
  }
  const aria = el.getAttribute('aria-label');
  if (aria?.trim()) return aria.trim();
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    const labels = el.labels ? Array.from(el.labels).map(textOf).join(' ').trim() : '';
    if (labels) return labels;
    if (el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type) && el.value) return el.value;
    const ph = el.getAttribute('placeholder');
    if (ph) return ph;
    const title = el.getAttribute('title');
    if (title) return title;
    return '';
  }
  if (el instanceof HTMLImageElement) return el.alt;
  return textOf(el) || el.getAttribute('title') || '';
}

export function isVisible(el: Element): boolean {
  if (el.closest(`[${OVERLAY_ATTR}]`)) return false;
  const he = el as HTMLElement;
  if (he.hidden || el.closest('[aria-hidden="true"]')) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !style || (style.visibility !== 'hidden' && style.display !== 'none');
}

function nameMatches(actual: string, want: string | RegExp | undefined, exact?: boolean): boolean {
  if (want === undefined) return true;
  if (want instanceof RegExp) return want.test(actual);
  const a = actual.replace(/\s+/g, ' ').trim();
  const w = want.replace(/\s+/g, ' ').trim();
  return exact ? a === w : a.toLowerCase().includes(w.toLowerCase());
}

/** `role=button[name="Today"]` → { role, name }. */
function parseRoleSelector(s: string): { role: string; name?: string; exact?: boolean } | null {
  const m = /^role=([\w-]+)(?:\[name=(["'])(.*)\2(i|s)?\])?$/.exec(s.trim());
  if (!m) return null;
  return { role: m[1], name: m[3], exact: m[4] === 's' };
}

function byRole(root: ParentNode, role: string, name?: string | RegExp, exact?: boolean): Element[] {
  const out: Element[] = [];
  for (const el of Array.from(root.querySelectorAll(CANDIDATES))) {
    if (roleOf(el) !== role || !isVisible(el)) continue;
    if (nameMatches(accessibleName(el), name, exact)) out.push(el);
  }
  return out;
}

/** Deepest visible elements whose own text matches (so a click lands on the words, then bubbles). */
function byText(root: ParentNode, text: string | RegExp, exact?: boolean): Element[] {
  const all = Array.from(root.querySelectorAll('body *')).filter(
    (el) => !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName) && isVisible(el),
  );
  const hits = all.filter((el) => nameMatches(textOf(el), text, exact));
  return hits.filter((el) => !hits.some((other) => other !== el && el.contains(other)));
}

/** All matches, document order. */
export function findAll(target: AgentTarget, root: ParentNode = document): Element[] {
  if (typeof target === 'string') {
    const role = parseRoleSelector(target);
    if (role) return byRole(root, role.role, role.name, role.exact);
    try {
      return Array.from(root.querySelectorAll(target)).filter(isVisible);
    } catch {
      return [];
    }
  }
  if ('role' in target) return byRole(root, target.role, target.name, target.exact);
  if ('text' in target) return byText(root, target.text, target.exact);
  return Array.from(root.querySelectorAll(target.selector)).filter(isVisible);
}

export function findTarget(target: AgentTarget, root: ParentNode = document): Element | null {
  const nth = typeof target === 'object' && 'nth' in target && typeof target.nth === 'number' ? target.nth : 0;
  return findAll(target, root)[nth] ?? null;
}

/** A short human description, for errors ("Could not find: button "Today""). */
export function describeTarget(target: AgentTarget): string {
  if (typeof target === 'string') return target;
  if ('role' in target) return `${target.role}${target.name ? ` "${String(target.name)}"` : ''}`;
  if ('text' in target) return `text "${String(target.text)}"`;
  return target.selector;
}
