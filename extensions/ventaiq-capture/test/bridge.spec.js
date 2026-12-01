/**
 * @jest-environment node
 *
 * agent/bridge.js without a browser or a server: the hand-written socket.io v4 / engine.io v4
 * client (challenge → signed hello → ready → nudges, ping/pong), the attended gate, local
 * idempotency (a re-delivered command re-posts its stored result and never runs twice), a late
 * answer (409), and Stop / revoke nudges.
 */
const { load, memStore, listener } = require('./helpers');

if (!globalThis.crypto || !globalThis.crypto.subtle) globalThis.crypto = require('crypto').webcrypto;

const session = memStore();
const local = memStore();
const posted = [];
const runs = [];
let fetchImpl = async (path, body) => {
  posted.push({ path, body });
  return { ok: true };
};

globalThis.chrome = {
  runtime: {
    id: 'ext-id',
    getURL: (p) => `chrome-extension://ext-id/${p}`,
    getManifest: () => ({ version: '1.8.0', host_permissions: [] }),
    onConnect: listener(),
  },
  storage: { session, local },
  tabs: { onRemoved: listener(), get: async () => null },
  alarms: { create: jest.fn(), onAlarm: listener() },
  permissions: { getAll: async () => ({ origins: [] }), contains: async () => true },
  scripting: { executeScript: jest.fn(async () => [{}]) },
  sidePanel: {},
};

globalThis.getSettings = async () => ({ apiBase: 'https://api.ventaiq.ai', token: 't', tokenApiBase: 'https://api.ventaiq.ai' });
globalThis.loadSources = async () => [];
globalThis.callTool = jest.fn();
globalThis.bumpDailyCount = jest.fn();
globalThis.VentaiqDeviceKey = {
  current: jest.fn(async () => null),
  signedFetch: jest.fn((path, body) => fetchImpl(path, body)),
  sign: jest.fn(async (s) => `sig(${s})`),
  helloString: (d, n) => `device-hello\n${d}\n${n}`,
  sha256hex: async (s) => require('crypto').createHash('sha256').update(typeof s === 'string' ? s : Buffer.from(s)).digest('hex'),
  forget: jest.fn(async () => undefined),
  pair: jest.fn(),
};
globalThis.VentaiqExecutor = {
  run: jest.fn(async (cmd) => {
    runs.push(cmd.idemKey);
    return { ok: true, data: { read: true }, origin: 'https://shop.example.com', durationMs: 5 };
  }),
};
globalThis.VentaiqCdp = { granted: async () => false, detachAll: jest.fn(async () => undefined) };
globalThis.VentaiqLookup = { tick: jest.fn() };

load('agent/site-rules.data.js');
load('agent/site-rules.js');
load('agent/bridge.js', ['VentaiqSio', 'VentaiqDeviceSocket', 'VentaiqBridge']);
const { _test: T } = globalThis.VentaiqBridge;

describe('socket.io packets', () => {
  it('encodes and decodes namespace events', () => {
    const s = VentaiqSio.encode({ type: 2, data: ['hello', { sig: 'x' }] });
    expect(s).toBe('42/device,["hello",{"sig":"x"}]');
    expect(VentaiqSio.decode(s.slice(1))).toEqual({ type: 2, nsp: '/device', data: ['hello', { sig: 'x' }] });
    expect(VentaiqSio.encode({ type: 0, data: { deviceId: 'd1' } })).toBe('40/device,{"deviceId":"d1"}');
    expect(VentaiqSio.decode('0/device,{"sid":"abc"}')).toEqual({ type: 0, nsp: '/device', data: { sid: 'abc' } });
    expect(VentaiqSio.decode('2/device,12["cmd",{"n":1}]')).toEqual({ type: 2, nsp: '/device', id: 12, data: ['cmd', { n: 1 }] });
    expect(VentaiqSio.decode('4/device,{"message":"no"}')).toMatchObject({ type: 4 });
    expect(VentaiqSio.decode('5-/device,["x",{"_placeholder":true}]')).toBeNull();
    expect(VentaiqSio.decode('2/device,[broken')).toBeNull();
  });

  it('builds the websocket address from the API address', () => {
    expect(VentaiqSio.socketUrl('https://api.ventaiq.ai')).toBe('wss://api.ventaiq.ai/socket.io/?EIO=4&transport=websocket');
    expect(VentaiqSio.socketUrl('http://localhost:4000/')).toBe('ws://localhost:4000/socket.io/?EIO=4&transport=websocket');
  });
});

describe('device socket', () => {
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.sent = [];
      this.readyState = 1;
      FakeWS.last = this;
    }
    send(t) {
      this.sent.push(t);
    }
    close() {
      this.readyState = 3;
      this.onclose && this.onclose();
    }
    serve(t) {
      this.onmessage({ data: t });
    }
  }

  it('challenge → signed hello → ready → nudges; answers pings', async () => {
    const states = [];
    const events = [];
    const hello = jest.fn(async (nonce) => ({ sig: `signed:${nonce}`, extVersion: '1.8.0', panelOpen: true, sessionId: null }));
    const s = new VentaiqDeviceSocket({ url: 'wss://x', deviceId: 'd1', hello, onEvent: (n, d) => events.push([n, d]), onState: (st) => states.push(st), WebSocketImpl: FakeWS });
    s.open();
    const ws = FakeWS.last;
    ws.serve('0{"sid":"e1","pingInterval":25000,"pingTimeout":20000}');
    expect(ws.sent[0]).toBe('40/device,{"deviceId":"d1"}');
    ws.serve('40/device,{"sid":"s1"}');
    expect(states).toContain('hello');
    ws.serve('42/device,["challenge",{"nonce":"n-123"}]');
    await new Promise((r) => setTimeout(r, 0));
    expect(hello).toHaveBeenCalledWith('n-123');
    expect(ws.sent[1]).toBe('42/device,["hello",{"sig":"signed:n-123","extVersion":"1.8.0","panelOpen":true,"sessionId":null}]');
    ws.serve('42/device,["ready",{}]');
    expect(s.state).toBe('ready');
    ws.serve('2');
    expect(ws.sent[ws.sent.length - 1]).toBe('3');
    ws.serve('42/device,["cmd",{"n":2}]');
    ws.serve('42/other,["cmd",{"n":9}]');
    await new Promise((r) => setTimeout(r, 0));
    expect(events).toEqual([['cmd', { n: 2 }]]);
    s.emit('panel', { open: false, sessionId: null });
    expect(ws.sent[ws.sent.length - 1]).toBe('42/device,["panel",{"open":false,"sessionId":null}]');
    s.close(true);
    expect(s.state).toBe('off');
    expect(s.closedByUs).toBe(true);
  });

  it('a refused connect closes the socket', () => {
    const s = new VentaiqDeviceSocket({ url: 'wss://x', deviceId: 'd1', hello: async () => ({}), onEvent: () => undefined, onState: () => undefined, WebSocketImpl: FakeWS });
    s.open();
    FakeWS.last.serve('0{}');
    FakeWS.last.serve('44/device,{"message":"device_auth"}');
    expect(s.state).toBe('off');
  });
});

describe('attended gate', () => {
  const port = {};
  afterEach(async () => {
    T.panelPorts.clear();
    await session.remove('viqAttended');
  });

  it('needs the open panel, a session, a click within 30 minutes and the same session', async () => {
    expect(await T.attendedFor('s1')).toEqual({ ok: false, why: 'panel_closed' });
    T.panelPorts.add(port);
    expect(await T.attendedFor('s1')).toEqual({ ok: false, why: 'no_session' });
    await session.set({ viqAttended: { sessionId: 's1', lastClickAt: Date.now() - 31 * 60_000, tabs: [1] } });
    expect((await T.attendedFor('s1')).why).toBe('timeout');
    await session.set({ viqAttended: { sessionId: 's1', lastClickAt: Date.now() - 5 * 60_000, tabs: [1] } });
    expect((await T.attendedFor('s2')).why).toBe('other_session');
    expect((await T.attendedFor(undefined)).why).toBe('other_session');
    expect((await T.attendedFor('s1')).ok).toBe(true);
  });
});

describe('commands', () => {
  beforeEach(() => {
    posted.length = 0;
    runs.length = 0;
    fetchImpl = async (path, body) => {
      posted.push({ path, body });
      return { ok: true };
    };
  });

  it('a re-delivered command re-posts the stored result and never runs twice', async () => {
    const cmd = { idemKey: 'run-1:3:0', kind: 'tool', tool: 'browser_read_page', sessionId: 's1', args: {} };
    await T.runOne(cmd);
    await T.runOne({ ...cmd });
    expect(runs).toEqual(['run-1:3:0']);
    const results = posted.filter((p) => p.path === `/api/device/commands/${encodeURIComponent('run-1:3:0')}/result`);
    expect(results).toHaveLength(2);
    expect(results[0].body).toEqual(results[1].body);
    expect(results[0].body).toEqual({ ok: true, data: { read: true }, origin: 'https://shop.example.com', durationMs: 5 });
  });

  it('an answer the server no longer wants (409) is marked late, not retried', async () => {
    fetchImpl = async (path) => {
      if (path.includes('/result')) throw Object.assign(new Error('gone'), { status: 409 });
      return {};
    };
    await T.runOne({ idemKey: 'run-2:1:0', kind: 'tool', tool: 'browser_scroll', sessionId: 's1', args: {} });
    const { viqSteps, viqOutbox } = await session.get(['viqSteps', 'viqOutbox']);
    expect(viqSteps.find((s) => s.id === 'run-2:1:0').note).toBe('late');
    expect(viqOutbox || []).toHaveLength(0);
  });

  it('a network failure keeps the answer for the next pull', async () => {
    fetchImpl = async () => {
      throw new Error('offline');
    };
    await T.runOne({ idemKey: 'run-3:1:0', kind: 'tool', tool: 'browser_scroll', sessionId: 's1', args: {} });
    const { viqOutbox } = await session.get('viqOutbox');
    expect(viqOutbox.map((o) => o.idemKey)).toContain('run-3:1:0');
  });

  it('the result body has only the posted fields', () => {
    expect(T.resultBody({ ok: false, error: 'stale', message: 'm', data: { reason: 'x' }, origin: 'o', tabId: 3, fp: 'f', durationMs: 9, screenshotId: 'sc', extra: 1 })).toEqual({
      ok: false,
      error: 'stale',
      message: 'm',
      data: { reason: 'x' },
      origin: 'o',
      tabId: 3,
      fp: 'f',
      durationMs: 9,
      screenshotId: 'sc',
    });
  });
});

describe('stop and revoke nudges', () => {
  it('stop clears the session, detaches the debugger and shows who stopped it', async () => {
    await session.set({ viqAttended: { sessionId: 's1', lastClickAt: Date.now(), tabs: [] } });
    await T.onNudge('stop', { scope: 'all', byName: 'Ankit' });
    const st = await session.get(['viqAttended', 'viqCards', 'viqStopped']);
    expect(st.viqAttended).toBeUndefined();
    expect(st.viqStopped).toMatchObject({ scope: 'all', by: 'Ankit' });
    expect(st.viqCards.some((c) => c.kind === 'stopped' && c.by === 'Ankit')).toBe(true);
    expect(VentaiqCdp.detachAll).toHaveBeenCalled();
    // A command after the stop is refused by the executor context.
    expect(T.toolCtx.stopped()).toBe(true);
  });

  it('stop with revoked deletes the key', async () => {
    await T.onNudge('stop', { scope: 'all', revoked: true });
    expect(VentaiqDeviceKey.forget).toHaveBeenCalled();
    expect((await local.get('viqDeviceRevokedAt')).viqDeviceRevokedAt).toBeGreaterThan(0);
  });
});
