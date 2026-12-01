/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://flow.google.com/project/1111"}
 *
 * The Google Flow playbook steps (agent/flow-page.js) on saved copies of the Flow page
 * (test/fixtures/flow/*.html): what the page is (signed out, home, project), the settings picks,
 * the product photos, the prompt, Generate, and every outcome (new clip, no credits, refused,
 * failed, still working). A missing control answers `page_changed` with its name.
 */
const fs = require('fs');
const path = require('path');
const { EXT } = require('./helpers');

const fixture = (name) => fs.readFileSync(path.join(EXT, 'test/fixtures/flow', name), 'utf8');
Element.prototype.scrollIntoView = function scrollIntoView() {};

let FP;
beforeAll(() => {
  require(path.join(EXT, 'agent/flow-page.js'));
  FP = globalThis.VentaiqFlowPage;
});

function show(html) {
  document.open();
  document.write(html);
  document.close();
}

/** The fixture's own behaviour: the chip opens the settings menu, Add ingredients opens the upload menu. */
function wireProject() {
  show(fixture('project.html'));
  const clicks = [];
  document.addEventListener('click', (ev) => clicks.push((ev.target.getAttribute('aria-label') || ev.target.textContent || '').trim()), true);
  document.querySelector('[aria-label="Settings trigger"]').addEventListener('click', () => document.getElementById('settings-menu').removeAttribute('hidden'));
  document.querySelector('[aria-label="Add ingredients"]').addEventListener('click', () => document.getElementById('upload-menu').removeAttribute('hidden'));
  for (const b of document.querySelectorAll('#settings-menu [role="radio"], #settings-menu [role="option"]')) {
    b.addEventListener('click', () => {
      for (const sib of b.parentElement.children) sib.setAttribute(sib.getAttribute('role') === 'option' ? 'aria-selected' : 'aria-checked', String(sib === b));
    });
  }
  // Upload media puts a fresh file input in the page (as Flow does).
  document.querySelector('#upload-menu [role="menuitem"]').addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.style.display = 'none';
    document.body.appendChild(input);
  });
  const prompt = document.querySelector('textarea');
  prompt.addEventListener('input', () => {
    document.querySelector('[aria-label="Start generation"]').disabled = !prompt.value.trim();
  });
  return clicks;
}

describe('Flow addresses', () => {
  it('knows Flow on flow.google.com and the older labs.google path, and the Google sign-in page', () => {
    expect(FP.isFlowUrl('https://flow.google.com/project/abc')).toBe(true);
    expect(FP.isFlowUrl('https://flow.google/')).toBe(true);
    expect(FP.isFlowUrl('https://labs.google/fx/tools/flow/project/abc')).toBe(true);
    expect(FP.isFlowUrl('https://labs.google/fx/en/tools/flow')).toBe(true);
    expect(FP.isFlowUrl('https://labs.google/fx/tools/whisk')).toBe(false);
    expect(FP.isFlowUrl('http://flow.google.com/')).toBe(false);
    expect(FP.isFlowUrl('https://flow.google.com.evil.test/')).toBe(false);
    expect(FP.isSignInUrl('https://accounts.google.com/v3/signin/identifier')).toBe(true);
    expect(FP.isFlowUrl('https://accounts.google.com/')).toBe(false);
  });
});

describe('what the page is', () => {
  it('signed out: a Sign in button and no composer', () => {
    show(fixture('signed-out.html'));
    expect(FP.classify(document, 'https://flow.google.com/')).toMatchObject({ state: 'signed_out' });
    expect(FP.classify(document, 'https://accounts.google.com/signin')).toMatchObject({ state: 'signed_out', reason: 'sign_in_page' });
  });

  it('home: New project, no composer', () => {
    show(fixture('home.html'));
    expect(FP.classify(document, 'https://flow.google.com/')).toEqual({ state: 'home' });
  });

  it('project: the composer is there', () => {
    show(fixture('project.html'));
    expect(FP.classify(document, 'https://flow.google.com/project/1111')).toEqual({ state: 'project', project: true });
    expect(FP.classify(document, 'https://example.com/')).toEqual({ state: 'not_flow' });
  });
});

describe('making a clip', () => {
  it('picks mode, reference mode, model, shape, count and length in the settings menu', async () => {
    const clicks = wireProject();
    expect(await FP.run('pickMode', { kind: 'video' })).toMatchObject({ ok: true });
    expect(clicks).toContain('Settings trigger');
    expect(await FP.run('pickReferenceMode', { mode: 'frames' })).toMatchObject({ ok: true });
    expect(await FP.run('pickModel', { model: 'flow-veo-3.1-quality' })).toMatchObject({ ok: true });
    expect(await FP.run('pickAspect', { aspect: '9:16' })).toMatchObject({ ok: true });
    expect(await FP.run('pickOne', {})).toMatchObject({ ok: true });
    expect(await FP.run('pickDuration', { seconds: 6 })).toMatchObject({ ok: true });
    const on = (text) => [...document.querySelectorAll('#settings-menu [role]')].find((b) => b.textContent.trim() === text);
    expect(on('Video from Frames').getAttribute('aria-checked')).toBe('true');
    expect(on('Veo 3.1 - Quality').getAttribute('aria-selected')).toBe('true');
    expect(on('9:16').getAttribute('aria-checked')).toBe('true');
    expect(on('6s').getAttribute('aria-checked')).toBe('true');
    // Already on: not clicked again (Video, x1).
    expect(clicks.filter((c) => c === 'Video')).toHaveLength(0);
    expect(clicks.filter((c) => c === 'x1')).toHaveLength(0);
  });

  it('adds up to 3 product photos through Add ingredients → Upload media', async () => {
    wireProject();
    globalThis.DataTransfer = class {
      constructor() {
        const list = [];
        this.items = { add: (f) => list.push(f) };
        this.files = list;
      }
    };
    const file = { b64: Buffer.from('fake-jpeg').toString('base64'), mime: 'image/jpeg', name: 'photo-1.jpg' };
    let changed = 0;
    document.addEventListener('change', () => changed++, true);
    // jsdom's input.files only takes a FileList: keep what is handed over.
    const handed = [];
    Object.defineProperty(HTMLInputElement.prototype, 'files', { configurable: true, set(v) { handed.push(v); }, get() { return handed[handed.length - 1] || []; } });
    const out = await FP.run('attach', { files: [file, file, file, file], slot: null });
    expect(out).toMatchObject({ ok: true, attached: 3, multiple: true });
    expect(handed[0]).toHaveLength(3);
    expect(handed[0][0].type).toBe('image/jpeg');
    expect(changed).toBe(1);
    delete HTMLInputElement.prototype.files;
  });

  it('types the prompt so the page sees it, then presses Generate once it is on', async () => {
    const clicks = wireProject();
    expect(await FP.run('submit', {})).toEqual({ ok: false, disabled: true });
    expect(await FP.run('setPrompt', { text: 'Slow dolly over white Makrana marble, morning light' })).toEqual({ ok: true });
    expect(document.querySelector('textarea').value).toBe('Slow dolly over white Makrana marble, morning light');
    expect(await FP.run('submit', {})).toEqual({ ok: true });
    expect(clicks).toContain('Start generation');
  });

  it('tells the new clip from the older ones, and reads every outcome', async () => {
    wireProject();
    const before = (await FP.run('results', { kind: 'video' })).sources;
    expect(before).toEqual(['https://flow-content.google/video/0000-old']);
    expect(await FP.run('progress', { kind: 'video', before })).toMatchObject({ state: 'working' });

    const bar = document.createElement('div');
    bar.setAttribute('role', 'progressbar');
    bar.textContent = 'Generating 42%';
    document.querySelector('.assets').appendChild(bar);
    expect(await FP.run('progress', { kind: 'video', before })).toMatchObject({ state: 'working', busy: true, percent: 42 });

    const tile = document.createElement('flow-video-tile');
    tile.innerHTML = '<video src="https://flow-content.google/video/1234-new"></video>';
    document.querySelector('.assets').prepend(tile);
    expect(await FP.run('progress', { kind: 'video', before })).toEqual({ ok: true, state: 'done', src: 'https://flow-content.google/video/1234-new' });
  });

  it.each([
    ["You're out of credits. Upgrade your plan to keep creating.", 'no_credits'],
    ['We couldn\'t generate this video because the prompt violates our policies.', 'policy_blocked'],
    ['Generation failed. Something went wrong.', 'generation_failed'],
  ])('a Flow message "%s" ends the job with %s', async (text, code) => {
    wireProject();
    const note = document.createElement('div');
    note.setAttribute('role', 'alert');
    note.textContent = text;
    document.body.appendChild(note);
    expect(await FP.run('progress', { kind: 'video', before: ['https://flow-content.google/video/0000-old'] })).toMatchObject({ state: 'failed', code });
  });

  it('a page without a control it needs answers page_changed with the control', async () => {
    show(fixture('home.html'));
    expect(await FP.run('setPrompt', { text: 'x' })).toMatchObject({ ok: false, code: 'page_changed', control: 'prompt' });
    expect(await FP.run('submit', {})).toMatchObject({ ok: false, code: 'page_changed', control: 'generate' });
    expect(await FP.run('pickModel', { model: 'flow-veo-3.1-fast' })).toMatchObject({ ok: false, code: 'page_changed', control: 'settings' });
    // An optional pick on an older layout is skipped, never guessed.
    expect(await FP.run('pickAspect', { aspect: '9:16' })).toMatchObject({ ok: true, skipped: true });
    show(fixture('signed-out.html'));
    expect(await FP.run('newProject', {})).toMatchObject({ ok: false, code: 'page_changed', control: 'new_project' });
  });

  it('never types into a password field', () => {
    show('<html><body><input type="password"><textarea hidden></textarea></body></html>');
    expect(FP.promptBox(document)).toBeNull();
  });

  it('keeps every selector in FLOW_UI', () => {
    const src = fs.readFileSync(path.join(EXT, 'agent/flow-page.js'), 'utf8');
    const body = src.slice(src.indexOf('// ───────── small helpers'));
    // No CSS selector literals outside FLOW_UI (only the generic button / input lists).
    const literals = body.match(/querySelectorAll\('([^']+)'\)/g) || [];
    expect(literals.every((l) => /button, \[role="button"\]/.test(l))).toBe(true);
  });
});
