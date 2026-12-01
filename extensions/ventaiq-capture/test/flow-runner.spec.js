/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://flow.google.com/project/1111"}
 *
 * The Google Flow runner (agent/flow-runner.js) driving the saved Flow page (test/fixtures/flow)
 * through mocked chrome.* APIs: a whole clip (photos, prompt, one Generate, download, upload,
 * done), "Sign in to Flow in Chrome", no second Generate after a worker restart, and Flow not
 * allowed in Chrome. Every step is posted to VentaIQ's job log.
 */
const fs = require('fs');
const path = require('path');
const { EXT, load, memStore } = require('./helpers');

Element.prototype.scrollIntoView = function scrollIntoView() {};
const fixture = (name) => fs.readFileSync(path.join(EXT, 'test/fixtures/flow', name), 'utf8');
const JOB = '22222222-2222-4222-8222-222222222222';

let calls;
let generatePresses;
let allowed;
let session;

function page(name) {
  document.open();
  document.write(fixture(name));
  document.close();
  generatePresses = 0;
  if (name !== 'project.html') return;
  document.querySelector('[aria-label="Settings trigger"]').addEventListener('click', () => document.getElementById('settings-menu').removeAttribute('hidden'));
  document.querySelector('[aria-label="Add ingredients"]').addEventListener('click', () => document.getElementById('upload-menu').removeAttribute('hidden'));
  document.querySelector('#upload-menu [role="menuitem"]').addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    document.body.appendChild(input);
  });
  const prompt = document.querySelector('textarea');
  const go = document.querySelector('[aria-label="Start generation"]');
  prompt.addEventListener('input', () => (go.disabled = !prompt.value.trim()));
  go.addEventListener('click', () => {
    generatePresses += 1;
    const tile = document.createElement('flow-video-tile');
    tile.innerHTML = '<video src="https://flow-content.google/video/9999-new"></video>';
    document.querySelector('.assets').prepend(tile);
  });
}

beforeAll(() => {
  globalThis.DataTransfer = class {
    constructor() {
      const list = [];
      this.items = { add: (f) => list.push(f) };
      this.files = list;
    }
  };
  Object.defineProperty(HTMLInputElement.prototype, 'files', { configurable: true, set() {}, get: () => [] });
  require(path.join(EXT, 'agent/flow-page.js'));
  session = memStore();
  globalThis.chrome = {
    runtime: { getManifest: () => ({ version: '1.10.0' }) },
    alarms: { create: jest.fn(), onAlarm: { addListener: jest.fn() } },
    storage: { session },
    permissions: { contains: async () => allowed },
    tabs: {
      get: async (id) => ({ id, url: location.href, status: 'complete' }),
      query: async () => [{ id: 1, url: location.href }],
      create: jest.fn(async () => ({ id: 1 })),
    },
    scripting: {
      executeScript: async ({ func, args }) => (func ? [{ result: await func(...args) }] : [{ result: true }]),
    },
  };
  globalThis.VentaiqDeviceKey = {
    current: async () => ({ deviceId: 'd1' }),
    signedFetch: jest.fn(async (p, body, opts) => {
      calls.push({ path: p, body, opts });
      if (opts && opts.binary) return { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mime: 'image/jpeg' };
      return { ok: true };
    }),
  };
  globalThis.fetch = jest.fn(async (url) => ({
    ok: /flow-content\.google\/video\/9999-new/.test(url),
    headers: { get: () => 'video/mp4' },
    arrayBuffer: async () => new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]).buffer,
  }));
  load('agent/flow-runner.js', ['VentaiqFlow']);
  globalThis.VentaiqFlow._test.timing({ step: 0, short: 0, load: 2_000, generate: 2_000, poll: 5, settle: 5 });
});

beforeEach(async () => {
  calls = [];
  allowed = true;
  await session.remove(['viqFlowRun', 'viqFlow']);
});

const job = (over = {}) => ({
  id: JOB,
  kind: 'video',
  mode: 'ingredients',
  model: 'flow-veo-3.1-fast',
  aspect: '9:16',
  seconds: 8,
  prompt: 'Slow dolly over white marble slabs in a showroom',
  refs: [{ index: 0, role: 'ingredient' }],
  hasResult: false,
  ...over,
});
const finish = () => calls.filter((c) => c.path.endsWith('/finish')).map((c) => c.body);
const steps = () => calls.filter((c) => c.path.endsWith('/progress')).map((c) => c.body.step);

describe('VentaiqFlow runner', () => {
  it('makes one clip: photos, prompt, one Generate, download, upload, done', async () => {
    page('project.html');
    await globalThis.VentaiqFlow._test.runJob(job(), false);
    expect(finish()).toEqual([{ ok: true }]);
    expect(generatePresses).toBe(1);
    expect(steps()).toEqual(['open', 'signed_in', 'mode', 'model', 'aspect', 'refs', 'prompt', 'generate', 'download', 'upload']);
    expect(calls.find((c) => c.path === `/api/device/flow/jobs/${JOB}/refs/0`)).toBeTruthy();
    const up = calls.find((c) => c.path.includes('/upload?'));
    expect(up.path).toBe(`/api/device/flow/jobs/${JOB}/upload?mimeType=video%2Fmp4&part=main`);
    expect(up.body.raw).toBeInstanceOf(Uint8Array);
    expect(document.querySelector('textarea').value).toBe('Slow dolly over white marble slabs in a showroom');
    // Every signed call says which extension version it is.
    expect(calls.every((c) => c.opts.headers['x-viq-ext-version'] === '1.10.0')).toBe(true);
  });

  it('stops with "Sign in to Flow in Chrome" on a signed-out page and presses nothing', async () => {
    page('signed-out.html');
    await globalThis.VentaiqFlow._test.runJob(job(), false);
    expect(finish()).toEqual([{ ok: false, code: 'signed_out', message: 'Sign in to Flow in Chrome.' }]);
    expect(calls.some((c) => c.path.includes('/upload'))).toBe(false);
    const st = await globalThis.VentaiqFlow.state();
    expect(st.lastError).toMatchObject({ code: 'signed_out' });
  });

  it('after a worker restart it waits for the clip and never presses Generate again', async () => {
    page('project.html');
    // The earlier worker pressed Generate (noted first), then stopped; the new clip is on the page.
    await session.set({ viqFlowRun: { jobId: JOB, tabId: 1, submitted: { [`${JOB}:video`]: { before: ['https://flow-content.google/video/0000-old'], at: Date.now() } } } });
    const tile = document.createElement('flow-video-tile');
    tile.innerHTML = '<video src="https://flow-content.google/video/9999-new"></video>';
    document.querySelector('.assets').prepend(tile);
    await globalThis.VentaiqFlow._test.runJob(job(), false);
    expect(generatePresses).toBe(0);
    expect(finish()).toEqual([{ ok: true }]);
  });

  it('does nothing until Google Flow is allowed in Chrome', async () => {
    allowed = false;
    page('project.html');
    await globalThis.VentaiqFlow._test.runJob(job(), false);
    expect(finish()).toEqual([expect.objectContaining({ ok: false, code: 'not_allowed' })]);
    expect(generatePresses).toBe(0);
  });

  it('a confirm needs Flow allowed first; pull shows the batches', async () => {
    allowed = false;
    await expect(globalThis.VentaiqFlow.confirm('b1')).rejects.toMatchObject({ code: 'not_allowed' });
    globalThis.VentaiqDeviceKey.signedFetch.mockResolvedValueOnce({ usable: true, dailyCap: 10, usedToday: 2, batches: [{ batchId: 'b1', count: 2, items: [] }], job: null });
    await globalThis.VentaiqFlow.pull('test');
    const st = await globalThis.VentaiqFlow.state();
    expect(st).toMatchObject({ usable: true, dailyCap: 10, usedToday: 2, allowed: false });
    expect(st.batches).toHaveLength(1);
  });
});
