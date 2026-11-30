// VentaIQ Capture 1.8.0 — the bridge between this browser and VentaIQ (WS8 plan §4, §6, §7, §8).
// The socket only nudges ("pull now"). Commands are pulled over signed HTTP: on connect, on every
// nudge, on the viqCommands alarm (1 minute) and every 2 s while a task runs. Results are posted over
// HTTP, idempotent by idem key; a command delivered twice re-posts the stored result and never runs
// twice. The bearer token never goes on the socket: the socket proves the device by signing the
// server's challenge.
//
// Socket: socket.io v4 over engine.io v4, websocket transport only, namespace /device, hand-written
// (no library): handshake.auth = {deviceId}; server `challenge {nonce}` → client `hello {sig,
// extVersion, panelOpen, sessionId}`; then `ready`. Server nudges: cmd, hold:update, task:update,
// stop, session:end. Client heartbeat: `panel {open, sessionId}` every 20 s (it also keeps this worker
// awake).
//
// Device and lease state live in IndexedDB (the key) and storage.session (session, nonces, results),
// never in KV_KEYS: content scripts can read neither.

// ───────── socket.io / engine.io v4 packets ─────────
const VentaiqSio = (() => {
  const NSP = '/device';
  /** socket.io packet → engine.io "4" message text. type: 0 CONNECT, 1 DISCONNECT, 2 EVENT, 3 ACK. */
  function encode({ type, nsp = NSP, id, data }) {
    let s = `4${type}`;
    if (nsp && nsp !== '/') s += `${nsp},`;
    if (Number.isInteger(id)) s += String(id);
    if (data !== undefined) s += JSON.stringify(data);
    return s;
  }
  /** A socket.io packet (the text after the engine.io "4"). null for binary or broken packets. */
  function decode(str) {
    const s = String(str || '');
    if (!/^[0-6]/.test(s)) return null;
    const type = Number(s[0]);
    if (type === 5 || type === 6) return null;
    let i = 1;
    let nsp = '/';
    if (s[i] === '/') {
      const comma = s.indexOf(',', i);
      if (comma < 0) {
        nsp = s.slice(i);
        i = s.length;
      } else {
        nsp = s.slice(i, comma);
        i = comma + 1;
      }
    }
    let idStr = '';
    while (i < s.length && /\d/.test(s[i])) idStr += s[i++];
    let data;
    if (i < s.length) {
      try {
        data = JSON.parse(s.slice(i));
      } catch {
        return null;
      }
    }
    return { type, nsp, ...(idStr ? { id: Number(idStr) } : {}), ...(data !== undefined ? { data } : {}) };
  }
  const socketUrl = (apiBase) => `${String(apiBase).replace(/^http/, 'ws').replace(/\/+$/, '')}/socket.io/?EIO=4&transport=websocket`;
  return { NSP, encode, decode, socketUrl };
})();

/** One websocket to /device. Calls back onEvent(name, data) and onState('connecting'|'hello'|'ready'|'off'). */
class VentaiqDeviceSocket {
  constructor({ url, deviceId, hello, onEvent, onState, WebSocketImpl }) {
    this.url = url;
    this.deviceId = deviceId;
    this.hello = hello;
    this.onEvent = onEvent;
    this.onState = onState;
    this.WS = WebSocketImpl || globalThis.WebSocket;
    this.ws = null;
    this.state = 'off';
    this.closedByUs = false;
    this.pingTimer = null;
    this.helloTimer = null;
  }

  setState(s) {
    this.state = s;
    try {
      this.onState(s);
    } catch {
      // ignore
    }
  }

  open() {
    this.closedByUs = false;
    this.setState('connecting');
    const ws = new this.WS(this.url);
    this.ws = ws;
    ws.onmessage = (e) => this.onPacket(String(e.data));
    ws.onclose = () => this.closed();
    ws.onerror = () => undefined;
  }

  send(text) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(text);
  }

  emit(name, data) {
    this.send(VentaiqSio.encode({ type: 2, data: [name, data] }));
  }

  watchdog(ms) {
    clearTimeout(this.pingTimer);
    // No ping from the server for pingInterval + pingTimeout: the link is dead.
    this.pingTimer = setTimeout(() => this.close(false), ms);
  }

  onPacket(p) {
    const t = p[0];
    if (t === '0') {
      let open = {};
      try {
        open = JSON.parse(p.slice(1));
      } catch {
        // defaults
      }
      this.pingMs = (Number(open.pingInterval) || 25000) + (Number(open.pingTimeout) || 20000);
      this.watchdog(this.pingMs);
      this.send(VentaiqSio.encode({ type: 0, data: { deviceId: this.deviceId } }));
    } else if (t === '2') {
      this.send('3');
      this.watchdog(this.pingMs || 45000);
    } else if (t === '1') {
      this.close(false);
    } else if (t === '4') {
      this.onSio(VentaiqSio.decode(p.slice(1)));
    }
  }

  async onSio(pkt) {
    if (!pkt || pkt.nsp !== VentaiqSio.NSP) return;
    if (pkt.type === 0) {
      this.setState('hello');
      // The server must send its challenge within 10 s.
      clearTimeout(this.helloTimer);
      this.helloTimer = setTimeout(() => this.state !== 'ready' && this.close(false), 15000);
    } else if (pkt.type === 4 || pkt.type === 1) {
      this.close(false);
    } else if (pkt.type === 2 && Array.isArray(pkt.data)) {
      const [name, data] = pkt.data;
      if (name === 'challenge') {
        try {
          const answer = await this.hello(data && data.nonce);
          this.emit('hello', answer);
        } catch {
          this.close(false);
        }
      } else if (name === 'ready') {
        clearTimeout(this.helloTimer);
        this.setState('ready');
      } else {
        this.onEvent(String(name), data || {});
      }
    }
  }

  closed() {
    clearTimeout(this.pingTimer);
    clearTimeout(this.helloTimer);
    this.ws = null;
    if (this.state !== 'off') this.setState('off');
  }

  close(byUs = true) {
    this.closedByUs = this.closedByUs || byUs;
    const ws = this.ws;
    this.closed();
    try {
      if (ws) ws.close();
    } catch {
      // already closed
    }
  }
}

const VentaiqBridge = (() => {
  const ATTENDED_MS = 30 * 60_000;
  const HEARTBEAT_MS = 20_000;
  const FAST_PULL_MS = 2_000;
  const DONE_KEEP = 200;
  const STEPS_KEEP = 60;
  const THUMBS_KEEP = 30;
  const BACKOFF = [1000, 2000, 5000, 10000, 30000, 60000];
  const PANEL_PAGE = () => chrome.runtime.getURL('sidepanel.html');
  const S = {
    attended: 'viqAttended',
    nonces: 'viqHoldNonces',
    done: 'viqDone',
    steps: 'viqSteps',
    thumbs: 'viqThumbs',
    cards: 'viqCards',
    pull: 'viqPull',
    me: 'viqMe',
    outbox: 'viqOutbox',
    deviceError: 'viqDeviceError',
    stopped: 'viqStopped',
    orgRules: 'viqOrgRules',
  };

  const panelPorts = new Set();
  let socket = null;
  let socketState = 'off';
  let backoffIdx = 0;
  let reconnectTimer = null;
  /** After device_off (Browser hands switched off, extension too old): no socket until then. */
  let socketOffUntil = 0;
  let heartbeat = null;
  let pulling = null;
  let pullAgain = false;
  let fastTimer = null;
  let chain = Promise.resolve();
  let schedChain = Promise.resolve();
  const inflight = new Set();
  let stopAt = 0;
  let orgRules = {};
  let meCache = null;
  let lastGrantedSent = 0;

  const extVersion = () => chrome.runtime.getManifest().version;
  const sget = async (k) => (await chrome.storage.session.get(k))[k];
  const sset = (k, v) => chrome.storage.session.set({ [k]: v });
  const clean = (v, max = 300) =>
    String(v == null ? '' : v)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

  // ───────── device ─────────
  async function paired() {
    const dev = await VentaiqDeviceKey.current();
    if (!dev) return null;
    const s = await getSettings();
    if (!s.token || s.tokenApiBase !== s.apiBase || dev.apiBase !== s.apiBase) return null;
    return dev;
  }

  async function call(path, body, opts) {
    try {
      const out = await VentaiqDeviceKey.signedFetch(path, body, opts);
      if (await sget(S.deviceError)) {
        await sset(S.deviceError, null);
        broadcast();
      }
      return out;
    } catch (err) {
      if (err.code === 'device_auth') await sset(S.deviceError, 'device_auth');
      if (err.code === 'device_revoked') await revokedHere();
      if (err.code === 'signed_out') closeSocket();
      broadcast();
      throw err;
    }
  }

  async function grantedOrigins() {
    try {
      return ((await chrome.permissions.getAll()).origins || []).slice(0, 100);
    } catch {
      return [];
    }
  }

  async function capabilities() {
    return { sidePanel: !!chrome.sidePanel, debugger: await VentaiqCdp.granted() };
  }

  async function pair(name) {
    const dev = await VentaiqDeviceKey.pair({
      name: clean(name, 80) || 'Chrome',
      extVersion: extVersion(),
      capabilities: await capabilities(),
      grantedOrigins: await grantedOrigins(),
    });
    await sset(S.deviceError, null);
    await chrome.storage.local.remove('viqDeviceRevokedAt');
    meCache = null;
    await me(true).catch(() => undefined);
    ensureSocket();
    pull('paired').catch(() => undefined);
    broadcast();
    return dev;
  }

  /** The kill switch in the extension: VentaIQ revokes the device, the key is deleted, everything stops. */
  async function disconnectDevice() {
    if (await VentaiqDeviceKey.current()) await call('/api/device/disconnect', {}).catch(() => undefined);
    await forgetHere('disconnected');
    return { disconnected: true };
  }

  async function forgetHere(reason) {
    await stopLocal({ scope: 'all', by: null, reason });
    closeSocket();
    await VentaiqDeviceKey.forget();
    await chrome.storage.session.remove([S.nonces, S.pull, S.outbox, S.deviceError, S.me]);
    meCache = null;
    broadcast();
  }

  /** VentaIQ said this device was disconnected (web Disconnect or a signed 401 device_revoked). */
  async function revokedHere() {
    await chrome.storage.local.set({ viqDeviceRevokedAt: Date.now() });
    await forgetHere('revoked');
  }

  /** /api/device/me: names, panel language and the org's browser-hands settings (cached 30 min). */
  async function me(force) {
    if (!force && meCache && Date.now() - meCache.at < 30 * 60_000) return meCache;
    if (!force) {
      const stored = await sget(S.me);
      if (stored && Date.now() - stored.at < 30 * 60_000) return (meCache = stored);
    }
    const r = await call('/api/device/me', { extVersion: extVersion() });
    meCache = { ...(r || {}), at: Date.now() };
    if (r && r.siteRules) orgRules = r.siteRules;
    await sset(S.me, meCache);
    return meCache;
  }

  // /api/device/me answers the settings at the top level ({debuggerAllowed, screenshots, lookup…});
  // a nested `settings` object is read too.
  const settings = () => {
    const s = (meCache && (meCache.settings || meCache)) || {};
    return {
      debuggerAllowed: s.debuggerAllowed !== false,
      screenshots: s.screenshots === 'holds_only' ? 'holds_only' : 'steps',
      lookup: s.lookup && typeof s.lookup === 'object' ? s.lookup : {},
      usable: s.usable !== false,
    };
  };

  // ───────── socket ─────────
  async function ensureSocket() {
    const dev = await paired();
    if (!dev) return closeSocket();
    if (Date.now() < socketOffUntil) return;
    if (socket && socket.state !== 'off') return;
    clearTimeout(reconnectTimer);
    const s = new VentaiqDeviceSocket({
      url: VentaiqSio.socketUrl(dev.apiBase),
      deviceId: dev.deviceId,
      hello: async (nonce) => {
        if (typeof nonce !== 'string' || !nonce) throw new Error('no nonce');
        const a = await sget(S.attended);
        return {
          sig: await VentaiqDeviceKey.sign(VentaiqDeviceKey.helloString(dev.deviceId, nonce)),
          extVersion: extVersion(),
          panelOpen: panelPorts.size > 0,
          sessionId: (a && a.sessionId) || null,
        };
      },
      onEvent: (name, data) => onNudge(name, data).catch(() => undefined),
      onState: (st) => {
        socketState = st;
        if (st === 'ready') {
          backoffIdx = 0;
          startHeartbeat();
          pull('socket').catch(() => undefined);
        }
        if (st === 'off') {
          stopHeartbeat();
          if (socket === s && !s.closedByUs) scheduleReconnect();
        }
        broadcast();
      },
    });
    socket = s;
    s.open();
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    const ms = BACKOFF[Math.min(backoffIdx++, BACKOFF.length - 1)] + Math.round(Math.random() * 500);
    reconnectTimer = setTimeout(() => {
      socket = null;
      ensureSocket().catch(() => undefined);
    }, ms);
  }

  function closeSocket() {
    clearTimeout(reconnectTimer);
    stopHeartbeat();
    if (socket) socket.close(true);
    socket = null;
    socketState = 'off';
  }

  function startHeartbeat() {
    stopHeartbeat();
    const beat = async () => {
      const a = await sget(S.attended);
      if (socket && socket.state === 'ready') socket.emit('panel', { open: panelPorts.size > 0, sessionId: (a && a.sessionId) || null });
    };
    beat();
    heartbeat = setInterval(beat, HEARTBEAT_MS);
  }

  function stopHeartbeat() {
    clearInterval(heartbeat);
    heartbeat = null;
  }

  async function onNudge(name, data) {
    // 1.10.0: a Google Flow job for the Video Studio waits (its own pull, its own routes).
    if (name === 'cmd' && typeof VentaiqFlow !== 'undefined') VentaiqFlow.tick('nudge');
    if (name === 'stop') {
      await stopLocal({ scope: data.scope || 'all', by: data.byName || data.by || null, reason: 'stopped' });
      if (data.revoked) await revokedHere();
      return;
    }
    if (name === 'session:end') {
      await endLocal(data.reason || 'ended');
      return;
    }
    if (name === 'device_off') {
      // Not a key problem: the key stays, the panel shows the off state from the next pull, and the
      // socket waits 10 minutes before it tries again.
      socketOffUntil = Date.now() + 10 * 60_000;
      closeSocket();
      broadcast();
      return;
    }
    if (name === 'device_auth') {
      // The server did not accept the hello signature: "Reconnect this browser" (the key stays).
      await sset(S.deviceError, 'device_auth');
      closeSocket();
      broadcast();
      return;
    }
    // cmd, hold:update, task:update: pull now. Anything else is ignored.
    if (name === 'cmd' || name === 'hold:update' || name === 'task:update') await pull(name);
  }

  // ───────── attended ─────────
  /** May an AI command run now? The panel is open, a local click within 30 min, the same session. */
  async function attendedFor(sessionId) {
    if (!panelPorts.size) return { ok: false, why: 'panel_closed' };
    const a = await sget(S.attended);
    if (!a || !a.sessionId) return { ok: false, why: 'no_session' };
    if (Date.now() - a.lastClickAt > ATTENDED_MS) return { ok: false, why: 'timeout' };
    if (!sessionId || sessionId !== a.sessionId) return { ok: false, why: 'other_session' };
    return { ok: true, session: a };
  }

  /** "Start helping on this tab" or "Still here": a trusted click in the panel starts or extends the session. */
  async function startSession({ tabId, windowId, origin }) {
    if (!(await paired())) throw new Error('Connect this browser first.');
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error('That tab is closed.');
    const url = tab.url || '';
    const realOrigin = (() => {
      try {
        return new URL(url).origin;
      } catch {
        return '';
      }
    })();
    if (!realOrigin || (origin && origin !== realOrigin)) throw new Error('VentaIQ cannot see this tab. Allow the site first.');
    if (VentaiqSiteRules.ruleFor(url, orgRules).rule === 'never') throw new Error(VentaiqSiteRules.blockReason(url));
    const prev = await sget(S.attended);
    const clickAt = Date.now();
    const r = await call('/api/device/sessions', { tabId, origin: realOrigin, clickAt: new Date(clickAt).toISOString(), ...(prev && prev.sessionId ? { sessionId: prev.sessionId } : {}) });
    const sessionId = (r && (r.sessionId || r.id)) || null;
    if (!sessionId) throw new Error('VentaIQ did not start a session.');
    const same = prev && prev.sessionId === sessionId;
    const next = {
      sessionId,
      startedAt: same ? prev.startedAt : clickAt,
      lastClickAt: clickAt,
      tabId: same ? prev.tabId : tabId,
      windowId: same ? prev.windowId : windowId || tab.windowId,
      origin: same ? prev.origin : realOrigin,
      tabs: same ? [...new Set([...(prev.tabs || []), tabId])] : [tabId],
    };
    await sset(S.attended, next);
    stopAt = 0;
    await chrome.storage.session.remove(S.stopped);
    await dropCards((c) => c.kind === 'stopped' || c.kind === 'session_end');
    broadcast();
    pull('session').catch(() => undefined);
    return { sessionId, lastClickAt: clickAt };
  }

  /** Another trusted click in the panel (Send, Start, Approve…): keeps the session attended. */
  async function touchSession() {
    const a = await sget(S.attended);
    if (!a || !a.sessionId) return null;
    if (Date.now() - a.lastClickAt > 60_000) return startSession({ tabId: a.tabId, windowId: a.windowId, origin: a.origin }).catch(() => null);
    return a;
  }

  async function endSession(reason = 'closed') {
    const a = await sget(S.attended);
    if (a && a.sessionId) await call(`/api/device/sessions/${encodeURIComponent(a.sessionId)}/end`, { reason }).catch(() => undefined);
    await endLocal(reason);
    return { ended: true };
  }

  async function endLocal(reason) {
    await clearPages();
    await VentaiqCdp.detachAll();
    await chrome.storage.session.remove(S.attended);
    if (reason && reason !== 'closed') await addCard({ kind: 'session_end', reason });
    broadcast();
  }

  async function addTab(tabId) {
    const a = await sget(S.attended);
    if (!a) return;
    a.tabs = [...new Set([...(a.tabs || []), tabId])];
    await sset(S.attended, a);
  }

  /** Removes overlays and blur from every tab of the session. */
  async function clearPages() {
    const a = await sget(S.attended);
    for (const id of (a && a.tabs) || []) {
      await chrome.scripting
        .executeScript({
          target: { tabId: id, frameIds: [0] },
          world: 'ISOLATED',
          func: () => globalThis.__viqAgent && globalThis.__viqAgent.clearOverlays(),
        })
        .catch(() => undefined);
    }
  }

  /** Stop from the server (Stop all, a run stopped, revoke) or the panel's own Stop. */
  async function stopLocal({ scope, by, reason }) {
    stopAt = Date.now();
    await clearPages();
    await VentaiqCdp.detachAll();
    await chrome.storage.session.remove(S.attended);
    await sset(S.stopped, { at: stopAt, scope: scope || 'all', by: by || null });
    if (reason !== 'disconnected') await addCard({ kind: 'stopped', by: by || null, scope: scope || 'all' });
    broadcast();
  }

  // ───────── pull and commands ─────────
  async function pull(reason) {
    if (pulling) {
      pullAgain = true;
      return pulling;
    }
    pulling = (async () => {
      try {
        do {
          pullAgain = false;
          await pullOnce(reason);
        } while (pullAgain);
      } finally {
        pulling = null;
      }
    })();
    return pulling;
  }

  async function pullOnce() {
    if (!(await paired())) return;
    await flushOutbox();
    const a = await sget(S.attended);
    const body = {
      panelOpen: panelPorts.size > 0,
      extVersion: extVersion(),
      ...(a && a.sessionId ? { sessionId: a.sessionId, lastClickAt: new Date(a.lastClickAt).toISOString() } : {}),
    };
    if (Date.now() - lastGrantedSent > 10 * 60_000) {
      body.grantedOrigins = await grantedOrigins();
      body.capabilities = await capabilities();
      lastGrantedSent = Date.now();
    }
    const r = (await call('/api/device/pull', body)) || {};
    const nonces = (await sget(S.nonces)) || {};
    const holds = (Array.isArray(r.holds) ? r.holds : []).map((h) => {
      if (h && typeof h.nonce === 'string' && h.holdId) nonces[h.holdId] = h.nonce;
      const { nonce, ...rest } = h || {};
      return rest;
    });
    const live = new Set(holds.map((h) => h.holdId));
    for (const id of Object.keys(nonces)) if (!live.has(id)) delete nonces[id];
    await sset(S.nonces, nonces);
    if (r.siteRules && typeof r.siteRules === 'object') {
      orgRules = r.siteRules;
      await sset(S.orgRules, orgRules);
    }
    if (r.settings && meCache) meCache = { ...meCache, settings: { ...(meCache.settings || {}), ...r.settings } };
    // The server ended this session (timeout, Stop all, offline): end it here too. A session started
    // in the last 10 s may not be in this answer yet.
    const serverSession = r.session ? r.session.sessionId || r.session.id || null : null;
    if (a && a.sessionId && !r.off && r.session !== undefined && serverSession !== a.sessionId && Date.now() - a.lastClickAt > 10_000) {
      await endLocal((r.session && r.session.ended) || 'ended');
    }
    // `tasks` holds both the requests waiting for Start and this session's tasks.
    const allTasks = Array.isArray(r.tasks) ? r.tasks : [];
    const state = {
      at: Date.now(),
      off: r.off === true,
      holds,
      tasks: allTasks.filter((t) => t && t.status === 'awaiting_start'),
      active: Array.isArray(r.active) ? r.active : allTasks.filter((t) => t && t.status !== 'awaiting_start').slice(0, 5),
      waiting: Array.isArray(r.waiting) ? r.waiting : [],
      lookup: r.lookup || null,
    };
    await sset(S.pull, state);
    broadcast();
    const cmds = Array.isArray(r.commands) ? r.commands : [];
    for (const c of cmds) enqueue(c);
    const running = state.active.some((t) => t && t.status === 'running');
    clearTimeout(fastTimer);
    if ((running || cmds.length) && panelPorts.size) fastTimer = setTimeout(() => pull('fast').catch(() => undefined), FAST_PULL_MS);
  }

  function enqueue(cmd) {
    if (!cmd || typeof cmd.idemKey !== 'string' || inflight.has(cmd.idemKey)) return;
    inflight.add(cmd.idemKey);
    // Scheduled capture reads (minutes each, in their own pinned tab) run one at a time on their
    // own line, so they never hold up a step the person is watching in the panel.
    if (cmd.kind === 'schedule') {
      schedChain = schedChain
        .then(() => runOne(cmd))
        .catch(() => undefined)
        .finally(() => inflight.delete(cmd.idemKey));
      return;
    }
    chain = chain
      .then(() => runOne(cmd))
      .catch(() => undefined)
      .finally(() => inflight.delete(cmd.idemKey));
  }

  async function resultHash(result) {
    return VentaiqDeviceKey.sha256hex(JSON.stringify(result));
  }

  const toolCtx = {
    attended: attendedFor,
    stopped: () => stopAt > 0,
    orgRules: () => orgRules,
    settings,
    addTab,
    clearPages,
    endLocal,
    card: (c) => addCard(c),
    useCdp: async () => {
      const { viqUseDebugger } = await chrome.storage.local.get('viqUseDebugger');
      return !!viqUseDebugger && settings().debuggerAllowed && (await VentaiqCdp.granted());
    },
    upload: async (bytes, meta) =>
      // The server's raw-body parser takes application/octet-stream (the bytes are a JPEG).
      call('/api/device/screenshots', { raw: bytes, contentType: 'application/octet-stream' }, {
        headers: {
          'x-viq-idem': meta.idemKey,
          'x-viq-sha256': await VentaiqDeviceKey.sha256hex(bytes),
          'x-viq-blurred': String(meta.blurred || 0),
          'x-viq-width': String(meta.width || 0),
          'x-viq-height': String(meta.height || 0),
          ...(meta.origin ? { 'x-viq-origin': meta.origin } : {}),
          ...(meta.purpose ? { 'x-viq-purpose': meta.purpose } : {}),
        },
      }),
    saveThumb: async (id, dataUrl) => {
      const thumbs = (await sget(S.thumbs)) || {};
      thumbs[id] = { at: Date.now(), dataUrl };
      const keep = Object.entries(thumbs)
        .sort((x, y) => y[1].at - x[1].at)
        .slice(0, THUMBS_KEEP);
      await sset(S.thumbs, Object.fromEntries(keep));
    },
    recipeByKey: async (key, host) => {
      const items = await loadSources(false);
      const hit = items.find((r) => r.key === key && (r.recipe.hosts || []).map((h) => String(h).toLowerCase()).includes(host));
      return hit ? hit.recipe : null;
    },
    countPages: (n) => bumpDailyCount(n),
  };

  /**
   * The "already ran" memory is per idem key and approval: VentaIQ may queue a step again under the
   * same idem key for a new approval when the page refused it before acting (stale / needs approval).
   */
  const doneKey = (cmd) => (cmd.holdId ? `${cmd.idemKey}#${cmd.holdId}` : cmd.idemKey);

  async function runOne(cmd) {
    const done = (await sget(S.done)) || {};
    const dk = doneKey(cmd);
    let result;
    if (done[dk]) {
      // Delivered again (a lost answer, a re-lease): post the stored result, never run twice.
      result = done[dk].result;
    } else {
      // After a Stop nothing runs until a person starts a new session here (startSession clears it).
      result = await VentaiqExecutor.run(cmd, toolCtx);
      const fresh = (await sget(S.done)) || {};
      // storage.session holds 10 MB: a huge answer (recipe rows) is kept without its rows; sent again,
      // it no longer matches and VentaIQ answers 409 (it already has the first one).
      const big = JSON.stringify(result).length > 1_000_000;
      const kept = big ? { ...result, data: { ...(result.data || {}), pages: undefined, rows: undefined, detail: undefined, detailUrls: undefined, truncated: true } } : result;
      fresh[dk] = { resultHash: await resultHash(result), result: kept, at: Date.now() };
      const keep = Object.entries(fresh)
        .sort((x, y) => y[1].at - x[1].at)
        .slice(0, DONE_KEEP);
      await sset(S.done, Object.fromEntries(keep));
      await addStep(cmd, result);
    }
    await postResult(cmd.idemKey, result, dk);
  }

  function resultBody(result) {
    const { ok, data, error, message, origin, tabId, fp, durationMs, screenshotId } = result;
    return {
      ok: !!ok,
      ...(data !== undefined ? { data } : {}),
      ...(error ? { error } : {}),
      ...(message ? { message } : {}),
      origin: origin || '',
      ...(Number.isInteger(tabId) ? { tabId } : {}),
      ...(fp ? { fp } : {}),
      durationMs: Number(durationMs) || 0,
      ...(screenshotId ? { screenshotId } : {}),
    };
  }

  async function postResult(idemKey, result, dk = idemKey) {
    const path = `/api/device/commands/${encodeURIComponent(idemKey)}/result`;
    try {
      await call(path, resultBody(result));
    } catch (err) {
      if (err.status === 409) {
        // Cancelled, expired or lost on the server before this answer arrived.
        await addStepNote(idemKey, 'late');
        return;
      }
      if (err.status && err.status < 500 && err.status !== 429) return;
      const outbox = (await sget(S.outbox)) || [];
      if (!outbox.some((o) => (o.dk || o.idemKey) === dk)) outbox.push({ idemKey, dk, at: Date.now() });
      await sset(S.outbox, outbox.slice(-50));
    }
  }

  async function flushOutbox() {
    const outbox = (await sget(S.outbox)) || [];
    if (!outbox.length) return;
    await sset(S.outbox, []);
    const done = (await sget(S.done)) || {};
    for (const o of outbox) {
      const dk = o.dk || o.idemKey;
      if (done[dk]) await postResult(o.idemKey, done[dk].result, dk);
    }
  }

  // ───────── the step list and cards ─────────
  const TIER0 = new Set(['browser_open_tab', 'browser_read_page', 'browser_screenshot', 'browser_scroll', 'browser_wait_for', 'browser_highlight', 'browser_hand_over']);

  async function addStep(cmd, result) {
    const steps = (await sget(S.steps)) || [];
    const args = cmd.args || {};
    steps.push({
      id: cmd.idemKey,
      at: Date.now(),
      kind: cmd.kind || 'tool',
      tool: cmd.tool,
      tier: Number.isInteger(cmd.tier) ? cmd.tier : TIER0.has(cmd.tool) || cmd.kind === 'probe' ? 0 : 2,
      origin: result.origin || args.origin || '',
      label: clean(result._label || (result.data && (result.data.label || result.data.title)) || args.label || '', 80),
      text: cmd.tool === 'browser_type' ? `${String(args.text || '').length} characters` : '',
      ok: !!result.ok,
      error: result.error || null,
      screenshotId: result.screenshotId || (result.data && result.data.screenshotId) || null,
      taskId: cmd.taskId || null,
    });
    await sset(S.steps, steps.slice(-STEPS_KEEP));
    broadcast();
    if (typeof VentaiqActivity !== 'undefined') {
      const last = steps[steps.length - 1];
      const tool = String(last.tool || '').replace(/^browser_/, '');
      VentaiqActivity.emit({
        jobId: `hands:${last.taskId || 'session'}`,
        kind: 'hands',
        code: 'hands.step',
        level: last.ok ? 'info' : 'warn',
        text: `${tool}${last.label ? `: ${last.label}` : ''}${last.ok ? '' : ' (did not work)'}`,
        vars: { tool, label: last.label, origin: last.origin, ok: last.ok },
        state: 'running',
        controls: ['stop'],
        meta: { taskId: last.taskId || '', screenshotId: last.screenshotId || '' },
      }).catch(() => undefined);
    }
  }

  async function addStepNote(idemKey, note) {
    const steps = (await sget(S.steps)) || [];
    const s = steps.find((x) => x.id === idemKey);
    if (s) s.note = note;
    await sset(S.steps, steps);
    broadcast();
  }

  async function addCard(card) {
    const cards = (await sget(S.cards)) || [];
    if (card.kind === 'allow_site' && cards.some((c) => c.kind === 'allow_site' && c.origin === card.origin)) return;
    if (card.kind === 'stopped' || card.kind === 'session_end') {
      for (let i = cards.length - 1; i >= 0; i--) if (cards[i].kind === card.kind) cards.splice(i, 1);
    }
    cards.push({ id: rid(), at: Date.now(), ...card });
    await sset(S.cards, cards.slice(-20));
    broadcast();
  }

  async function dropCards(pred) {
    const cards = (await sget(S.cards)) || [];
    await sset(
      S.cards,
      cards.filter((c) => !pred(c)),
    );
  }

  async function dismissCard(id) {
    await dropCards((c) => c.id === id);
    broadcast();
    return { ok: true };
  }

  async function siteAllowed(origin) {
    await dropCards((c) => c.kind === 'allow_site' && c.origin === origin);
    lastGrantedSent = 0;
    broadcast();
    pull('site').catch(() => undefined);
    return { ok: true };
  }

  // ───────── tasks, holds, stop ─────────
  async function startTask(goal, continueOf) {
    const a = await touchSession();
    if (!a) throw new Error('Press "Start helping on this tab" first.');
    const tab = await chrome.tabs.get(a.tabId).catch(() => null);
    const text = clean(goal, 2000);
    if (!text) throw new Error('Type what VentaIQ should do.');
    const r = await call('/api/device/tasks', {
      sessionId: a.sessionId,
      goal: text,
      startUrl: (tab && tab.url) || null,
      ...(tab && tab.url ? { tab: { origin: new URL(tab.url).origin, url: tab.url, title: clean(tab.title, 200) } } : {}),
      ...(continueOf ? { continueOf } : {}),
    });
    if (continueOf) await dropCards((c) => c.kind === 'your_turn' && c.taskId === continueOf);
    pull('task').catch(() => undefined);
    return r;
  }

  async function answerTask(taskId, accept) {
    if (accept && !(await touchSession())) throw new Error('Press "Start helping on this tab" first.');
    const a = await sget(S.attended);
    const tab = a && a.tabId != null ? await chrome.tabs.get(a.tabId).catch(() => null) : null;
    const r = await call('/api/device/tasks', {
      taskId,
      accept: !!accept,
      ...(a && a.sessionId ? { sessionId: a.sessionId } : {}),
      ...(accept && tab && tab.url ? { tab: { origin: new URL(tab.url).origin, url: tab.url, title: clean(tab.title, 200) } } : {}),
    });
    pull('task').catch(() => undefined);
    return r;
  }

  async function nonceFor(holdId) {
    const nonces = (await sget(S.nonces)) || {};
    if (nonces[holdId]) return nonces[holdId];
    // After a browser restart the nonce is gone: rotate it.
    const r = await call(`/api/device/holds/${encodeURIComponent(holdId)}/nonce`, {});
    if (!r || typeof r.nonce !== 'string') throw new Error('VentaIQ did not give a new approval code. Try again.');
    return r.nonce;
  }

  async function decideHold({ holdId, action, seenFp, forSession }) {
    if (action !== 'approve' && action !== 'reject') throw new Error('Unknown answer.');
    await touchSession();
    const nonce = await nonceFor(holdId);
    const nonces = (await sget(S.nonces)) || {};
    delete nonces[holdId];
    await sset(S.nonces, nonces);
    const r = await call(`/api/device/holds/${encodeURIComponent(holdId)}/decide`, { action, nonce, ...(seenFp ? { seenFp } : {}), ...(forSession ? { forSession: true } : {}) });
    pull('hold').catch(() => undefined);
    return r;
  }

  async function panelStop() {
    const a = await sget(S.attended);
    await stopLocal({ scope: 'session', by: 'you', reason: 'stopped' });
    await call('/api/device/stop', a && a.sessionId ? { sessionId: a.sessionId } : {}).catch(() => undefined);
    pull('stop').catch(() => undefined);
    return { stopped: true };
  }

  async function askSupport(taskId) {
    return call('/api/device/help', { taskId });
  }

  async function lookupControl(action, jobId) {
    if (!['start', 'pause', 'resume'].includes(action)) throw new Error('Unknown lookup action.');
    const r = await call(`/api/device/lookup/${action}`, { jobId, ...(action === 'pause' ? { reason: 'person' } : {}) });
    pull('lookup').catch(() => undefined);
    return r;
  }

  async function setDebugger(on) {
    await chrome.storage.local.set({ viqUseDebugger: !!on });
    if (!on) await VentaiqCdp.detachAll();
    broadcast();
    return { on: !!on };
  }

  async function setLanguage(lang) {
    if (!['english', 'hinglish', 'hindi'].includes(lang)) throw new Error('Unknown language.');
    await chrome.storage.local.set({ viqPanelLanguage: lang });
    broadcast();
    return { lang };
  }

  // ───────── the panel ─────────
  async function state() {
    const s = await getSettings();
    const dev = await VentaiqDeviceKey.current();
    const signedIn = !!s.token && s.tokenApiBase === s.apiBase;
    const keys = await chrome.storage.session.get([S.attended, S.pull, S.steps, S.thumbs, S.cards, S.deviceError, S.stopped]);
    const local = await chrome.storage.local.get(['signedOutAt', 'viqUseDebugger', 'viqPanelLanguage', 'viqDeviceRevokedAt']);
    const a = keys[S.attended];
    const p = keys[S.pull] || {};
    return {
      extVersion: extVersion(),
      apiBase: s.apiBase,
      signedIn,
      signedOutAt: local.signedOutAt || null,
      device: dev && dev.apiBase === s.apiBase ? { deviceId: dev.deviceId, name: dev.name } : null,
      revokedAt: local.viqDeviceRevokedAt || null,
      deviceError: keys[S.deviceError] || null,
      socket: socketState,
      attended: a
        ? { sessionId: a.sessionId, origin: a.origin, tabId: a.tabId, lastClickAt: a.lastClickAt, endsAt: a.lastClickAt + ATTENDED_MS, tabs: a.tabs || [] }
        : null,
      holds: p.holds || [],
      tasks: p.tasks || [],
      active: p.active || [],
      waiting: p.waiting || [],
      lookup: p.lookup || null,
      off: !!p.off || settings().usable === false,
      steps: keys[S.steps] || [],
      thumbs: Object.fromEntries(Object.entries(keys[S.thumbs] || {}).map(([k, v]) => [k, v.dataUrl])),
      cards: keys[S.cards] || [],
      stopped: keys[S.stopped] || null,
      useDebugger: !!local.viqUseDebugger,
      debuggerGranted: await VentaiqCdp.granted(),
      settings: settings(),
      role: (meCache && meCache.role) || null,
      lookupEnabled: !!(meCache && meCache.lookupEnabled !== false && (meCache.lookupEnabled || settings().lookup.enabled)),
      me: meCache ? { userName: meCache.userName || (meCache.user && meCache.user.name) || null, orgName: meCache.orgName || (meCache.org && meCache.org.name) || null } : null,
      language: local.viqPanelLanguage || (meCache && meCache.language) || 'english',
    };
  }

  let broadcastTimer = null;
  function broadcast() {
    if (!panelPorts.size) return;
    clearTimeout(broadcastTimer);
    broadcastTimer = setTimeout(async () => {
      const st = await state().catch(() => null);
      if (!st) return;
      for (const port of panelPorts) {
        try {
          port.postMessage({ type: 'state', state: st });
        } catch {
          // closed
        }
      }
    }, 50);
  }

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'viq-panel') return;
    // Only this extension's own side panel page; a content script may not open this port.
    const s = port.sender || {};
    if (s.id !== chrome.runtime.id || typeof s.url !== 'string' || !s.url.startsWith(PANEL_PAGE())) {
      port.disconnect();
      return;
    }
    panelPorts.add(port);
    port.onMessage.addListener((m) => {
      if (m && m.type === 'hb') broadcast();
    });
    port.onDisconnect.addListener(() => {
      panelPorts.delete(port);
      if (socket && socket.state === 'ready') socket.emit('panel', { open: panelPorts.size > 0, sessionId: null });
    });
    ensureSocket().catch(() => undefined);
    me().catch(() => undefined);
    broadcast();
    pull('panel').catch(() => undefined);
    if (typeof VentaiqActivity !== 'undefined') VentaiqActivity.onPanelOpen().catch(() => undefined);
  });

  chrome.tabs.onRemoved.addListener(async (tabId) => {
    const a = await sget(S.attended).catch(() => null);
    if (a && (a.tabs || []).includes(tabId)) {
      a.tabs = a.tabs.filter((t) => t !== tabId);
      await sset(S.attended, a);
      broadcast();
    }
  });

  // ───────── alarms ─────────
  function startAlarms() {
    chrome.alarms.create('viqCommands', { periodInMinutes: 1 });
    chrome.alarms.create('viqLookup', { periodInMinutes: 1 });
  }

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'viqCommands') {
      ensureSocket().catch(() => undefined);
      pull('alarm').catch(() => undefined);
    }
    if (alarm.name === 'viqLookup') lookupTick().catch(() => undefined);
  });

  async function lookupTick() {
    if (!(await paired())) return;
    const p = (await sget(S.pull)) || {};
    await me().catch(() => undefined);
    const job = p.lookup || null;
    const say = (res) => {
      // 1.9.0: every tick says what it did or why it waits (quiet hours, daily cap, the gap).
      if (typeof VentaiqActivity === 'undefined') return;
      VentaiqActivity.lookupEventFor(job, res)
        .then((ev) => (ev ? VentaiqActivity.emitIfNew(ev) : null))
        .catch(() => undefined);
    };
    const res = await VentaiqLookup.tick({
      job,
      settings: settings().lookup,
      call,
      card: addCard,
      onChange: () => pull('lookup').catch(() => undefined),
      onStep: ({ query, source }) => {
        if (typeof VentaiqActivity === 'undefined' || !job) return;
        const done = Number(job.done ?? job.doneCount ?? 0);
        const total = Number(job.total ?? job.totalCount ?? 0) || null;
        const name = String(query || '').replace(/\s+phone$/i, '').slice(0, 60);
        VentaiqActivity.emit({
          jobId: `lookup:${job.jobId}`,
          kind: 'lookup',
          code: 'lookup.searching',
          text: total ? `Row ${done + 1} of ${total}: ${name} on ${source}` : `Row ${done + 1}: ${name} on ${source}`,
          vars: { row: done + 1, total, name, source },
          progress: { done, ...(total ? { total } : {}), found: Number(job.found ?? job.foundCount ?? 0) },
          state: 'running',
          controls: ['pause', 'stop'],
          meta: { lookupJobId: job.jobId },
        }).catch(() => undefined);
      },
    });
    // A job the server paused (quiet hours, daily cap, a check) or finished says so once.
    if (job && job.state && job.state !== 'running' && job.state !== 'awaiting_start') say({ skipped: job.state === 'done' ? 'done' : job.state === 'paused' ? 'paused' : null });
    else say(res);
    return res;
  }

  /** 1.9.0: a message to every open panel (the activity registry uses it). */
  function panelPost(msg) {
    for (const port of panelPorts) {
      try {
        port.postMessage(msg);
      } catch {
        // closed
      }
    }
    return panelPorts.size;
  }

  /** Disconnect (the panel's Settings) also revokes this device. */
  async function onSignedOut() {
    closeSocket();
    await stopLocal({ scope: 'all', by: null, reason: 'disconnected' }).catch(() => undefined);
    broadcast();
  }

  // On every worker start: the stored org rules, then the socket if paired.
  sget(S.orgRules)
    .then((r) => {
      if (r) orgRules = r;
    })
    .catch(() => undefined);
  sget(S.me)
    .then((m) => {
      if (m) meCache = m;
    })
    .catch(() => undefined);
  ensureSocket().catch(() => undefined);

  return {
    startAlarms,
    state,
    pair,
    disconnectDevice,
    startSession,
    endSession,
    startTask,
    answerTask,
    decideHold,
    panelStop,
    askSupport,
    lookupControl,
    setDebugger,
    setLanguage,
    dismissCard,
    siteAllowed,
    onSignedOut,
    pull,
    panelPost,
    panelOpen: () => panelPorts.size > 0,
    me,
    _test: { attendedFor, runOne, onNudge, resultBody, toolCtx, panelPorts },
  };
})();
