/**
 * Hiding the real window during and after an effect. An attribute (not `style.visibility`), so
 * React re-rendering the window's own `style` can never show it by accident in the middle of an
 * effect. window-fx.css: `[data-vq-fx-hidden] { visibility: hidden !important }`.
 */
export const HIDDEN_ATTR = 'data-vq-fx-hidden';

export function hideWindow(el: Element) {
  el.setAttribute(HIDDEN_ATTR, '');
}

export function showWindow(el: Element) {
  el.removeAttribute(HIDDEN_ATTR);
}

export function isWindowHidden(el: Element): boolean {
  return el.hasAttribute(HIDDEN_ATTR);
}
