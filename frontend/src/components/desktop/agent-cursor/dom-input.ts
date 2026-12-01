/**
 * Real DOM input the way a person makes it, so React (and Mantine) controlled inputs update.
 *
 * React tracks an input's last value on the element; setting `el.value = …` updates that tracker
 * too, and React then ignores the `input` event. Calling the native prototype setter skips the
 * tracker, so the following `input` event reaches onChange with the new value.
 */

type Point = { x: number; y: number };

function nativeSetter(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  return Object.getOwnPropertyDescriptor(proto, 'value')?.set;
}

export function isTextField(el: Element): el is HTMLInputElement | HTMLTextAreaElement {
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'file'].includes(el.type));
}

/** Sets the value React-safely and fires `input` (with the typed text as `data`). */
export function setFieldValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string, data?: string) {
  const set = nativeSetter(el);
  if (set) set.call(el, value);
  else el.value = value;
  const ev =
    typeof InputEvent === 'function'
      ? new InputEvent('input', { bubbles: true, cancelable: false, data: data ?? null, inputType: data ? 'insertText' : 'deleteContentBackward' })
      : new Event('input', { bubbles: true });
  el.dispatchEvent(ev);
}

export function fireChange(el: Element) {
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export function key(el: Element, type: 'keydown' | 'keyup' | 'keypress', k: string) {
  el.dispatchEvent(
    new KeyboardEvent(type, { key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, bubbles: true, cancelable: true }),
  );
}

/** One character typed into the focused field (or a contenteditable). */
export function typeChar(el: Element, ch: string) {
  key(el, 'keydown', ch);
  if (isTextField(el)) {
    setFieldValue(el, el.value + ch, ch);
  } else if ((el as HTMLElement).isContentEditable) {
    // execCommand keeps the editor's own undo stack and fires `input` itself.
    if (!document.execCommand?.('insertText', false, ch)) {
      el.appendChild(document.createTextNode(ch));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' }));
    }
  }
  key(el, 'keyup', ch);
}

export function clearField(el: Element) {
  if (isTextField(el) && el.value) setFieldValue(el, '');
  else if ((el as HTMLElement).isContentEditable) el.textContent = '';
}

export function pressEnter(el: Element) {
  key(el, 'keydown', 'Enter');
  key(el, 'keypress', 'Enter');
  key(el, 'keyup', 'Enter');
  const form = (el as HTMLInputElement).form;
  if (form && el instanceof HTMLInputElement) form.requestSubmit?.();
}

/** Pointer + mouse events at a point, then a real `click()` (so links, checkboxes and labels act). */
export function clickAt(el: Element, p: Point) {
  const opts = { bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y, button: 0, view: window };
  const pointer = (type: string, buttons: number) =>
    typeof PointerEvent === 'function'
      ? new PointerEvent(type, { ...opts, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons })
      : new MouseEvent(type, { ...opts, buttons });
  el.dispatchEvent(pointer('pointerover', 0));
  el.dispatchEvent(new MouseEvent('mouseover', opts));
  el.dispatchEvent(pointer('pointerdown', 1));
  el.dispatchEvent(new MouseEvent('mousedown', { ...opts, buttons: 1 }));
  if (el instanceof HTMLElement && typeof el.focus === 'function') el.focus({ preventScroll: true });
  el.dispatchEvent(pointer('pointerup', 0));
  el.dispatchEvent(new MouseEvent('mouseup', opts));
  if (el instanceof HTMLElement) el.click();
  else el.dispatchEvent(new MouseEvent('click', opts));
}

export function centerOf(el: Element): Point {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** True when the element's centre is inside the viewport. */
export function inView(el: Element): boolean {
  const { x, y } = centerOf(el);
  return x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight;
}
