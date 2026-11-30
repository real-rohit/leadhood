// VentaIQ Capture 1.8.0 — optional Chrome debugger (CDP) for the browser hands.
// Off unless the person turns it on in the side panel (a trusted click that calls
// chrome.permissions.request({permissions:['debugger']})) and the org allows it. Used for sites that
// ignore script clicks (Chrome's own Input events), screenshots of a tab that is not in front, and
// finding beforeunload listeners. Detached on session end, Stop, tab close and revoke.
const VentaiqCdp = (() => {
  const attached = new Set();
  let listening = false;

  const api = () => (globalThis.chrome && chrome.debugger && typeof chrome.debugger.attach === 'function' ? chrome.debugger : null);

  async function granted() {
    try {
      return await chrome.permissions.contains({ permissions: ['debugger'] });
    } catch {
      return false;
    }
  }

  function listen() {
    const dbg = api();
    if (listening || !dbg) return;
    listening = true;
    dbg.onDetach.addListener((source) => attached.delete(source.tabId));
    chrome.tabs.onRemoved.addListener((tabId) => attached.delete(tabId));
  }

  async function attach(tabId) {
    const dbg = api();
    if (!dbg || !(await granted())) throw new Error('debugger_not_allowed');
    listen();
    if (attached.has(tabId)) return;
    await dbg.attach({ tabId }, '1.3');
    attached.add(tabId);
  }

  async function send(tabId, method, params = {}) {
    await attach(tabId);
    return api().sendCommand({ tabId }, method, params);
  }

  /** A real (trusted) left click at page-viewport coordinates. */
  async function click(tabId, x, y) {
    const base = { x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 };
    await send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: base.x, y: base.y });
    await send(tabId, 'Input.dispatchMouseEvent', { ...base, type: 'mousePressed' });
    await send(tabId, 'Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' });
  }

  async function insertText(tabId, text) {
    await send(tabId, 'Input.insertText', { text: String(text) });
  }

  async function pressEnter(tabId) {
    const k = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    await send(tabId, 'Input.dispatchKeyEvent', { ...k, type: 'rawKeyDown' });
    await send(tabId, 'Input.dispatchKeyEvent', { ...k, type: 'char', text: '\r' });
    await send(tabId, 'Input.dispatchKeyEvent', { ...k, type: 'keyUp' });
  }

  /** JPEG of the tab even when it is not the visible one; base64 data. */
  async function screenshot(tabId, quality = 60) {
    const r = await send(tabId, 'Page.captureScreenshot', { format: 'jpeg', quality, captureBeyondViewport: false });
    return r && r.data ? r.data : null;
  }

  /** Does the page (its own world) listen for beforeunload? Then leaving the page commits something. */
  async function hasBeforeUnload(tabId) {
    try {
      const prop = await send(tabId, 'Runtime.evaluate', { expression: 'typeof window.onbeforeunload === "function"', returnByValue: true });
      if (prop && prop.result && prop.result.value === true) return true;
      const win = await send(tabId, 'Runtime.evaluate', { expression: 'window', objectGroup: 'viq' });
      const objectId = win && win.result && win.result.objectId;
      if (!objectId) return false;
      const l = await send(tabId, 'DOMDebugger.getEventListeners', { objectId });
      await send(tabId, 'Runtime.releaseObjectGroup', { objectGroup: 'viq' }).catch(() => undefined);
      return !!(l && Array.isArray(l.listeners) && l.listeners.some((x) => x.type === 'beforeunload'));
    } catch {
      return false;
    }
  }

  async function detach(tabId) {
    const dbg = api();
    if (!dbg || !attached.has(tabId)) return;
    attached.delete(tabId);
    await dbg.detach({ tabId }).catch(() => undefined);
  }

  async function detachAll() {
    await Promise.all([...attached].map((id) => detach(id)));
  }

  return { granted, attach, click, insertText, pressEnter, screenshot, hasBeforeUnload, detach, detachAll, isAttached: (id) => attached.has(id) };
})();
