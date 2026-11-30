// VentaIQ Capture, IndiaMART BuyLeads page only, page world, before the page's own scripts.
// The autopilot keeps a pinned BuyLeads tab that usually sits behind other tabs. While the tab is
// hidden IndiaMART does not load the BuyLead list (it waits for the person to come back), so the
// autopilot's reloads read nothing. The page is told it is visible so the list loads as it does
// for a person looking at it.
(() => {
  if (window.__viqVisible) return;
  window.__viqVisible = true;
  const proto = Document.prototype;
  const realHidden = Object.getOwnPropertyDescriptor(proto, 'hidden')?.get;
  // A hidden tab runs no animation frames: run them on a timer so frame-driven rendering still happens.
  const raf = window.requestAnimationFrame?.bind(window);
  if (raf && realHidden) {
    window.requestAnimationFrame = (cb) => (realHidden.call(document) ? setTimeout(() => cb(performance.now()), 50) + 1e9 : raf(cb));
    const caf = window.cancelAnimationFrame.bind(window);
    window.cancelAnimationFrame = (id) => (id > 1e9 ? clearTimeout(id - 1e9) : caf(id));
  }
  try {
    Object.defineProperty(proto, 'hidden', { configurable: true, get: () => false });
    Object.defineProperty(proto, 'visibilityState', { configurable: true, get: () => 'visible' });
    Object.defineProperty(proto, 'webkitHidden', { configurable: true, get: () => false });
    Object.defineProperty(proto, 'webkitVisibilityState', { configurable: true, get: () => 'visible' });
    proto.hasFocus = () => true;
  } catch {
    // Page already locked these: nothing else to do.
  }
  // The page never hears that it went to the background.
  const stop = (e) => e.stopImmediatePropagation();
  for (const type of ['visibilitychange', 'webkitvisibilitychange']) document.addEventListener(type, stop, true);
  window.addEventListener('blur', stop, true);
  document.documentElement?.setAttribute('data-viq-visible', '1');
})();
