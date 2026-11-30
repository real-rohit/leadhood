/**
 * One real studio agent turn end to end (dry run, no model): "Hindi mein kar do" → script
 * translated + Hindi voice now, re-make + render as a plan → "haan" runs it with the confirmed
 * cost → "undo last change" puts the project back. DB is an in-memory fake; the MCP executor and
 * the studio service are mocks.
 */
jest.mock('../../ai/services/ai-core.service.js', () => ({ AiCoreService: class {} }));
jest.mock('../../mcp/mcp-executor.service.js', () => ({ McpExecutorService: class {} }));
jest.mock('../video-studio.service.js', () => ({ VideoStudioService: class {} }));
jest.mock('../../../infrastructure/realtime/realtime.gateway.js', () => ({ RealtimeGateway: class {} }));
jest.mock('../../../core/database/database.service.js', () => ({ DatabaseService: class {} }));
jest.mock('../../mcp/webmcp.util.js', () => ({ webMcpScopesForRole: () => ['products.read', 'products.write'] }));
jest.mock('../../mcp/mcp-call-context.js', () => ({
  withHumanAction: jest.fn((_u: string, fn: () => unknown) => fn()),
}));

import { studioAgentMessages, studioProjects } from '../../../core/database/schema/video_studio.js';
import { withHumanAction } from '../../mcp/mcp-call-context.js';
import { StudioAgentService } from './studio-agent.service.js';

const ORG = '00000000-0000-4000-8000-000000000001';
const PID = '00000000-0000-4000-8000-0000000000aa';
const viewer = { organizationId: ORG, userId: '00000000-0000-4000-8000-0000000000u1', role: 'owner', permissions: [] };

type Row = Record<string, any>;

function fakeDb(project: Row) {
  const messages: Row[] = [];
  let n = 0;
  let clock = Date.UTC(2026, 10, 18);
  const rowsOf = (table: unknown) => (table === studioAgentMessages ? messages : table === studioProjects ? [project] : []);
  const select = () => {
    let table: unknown;
    const q: any = {
      from(t: unknown) { table = t; return q; },
      where() { return q; },
      orderBy() { return q; },
      for() { return q; },
      limit(k: number) { return Promise.resolve([...rowsOf(table)].sort((a, b) => b.createdAt - a.createdAt).slice(0, k)); },
      then(res: (v: unknown) => unknown) { return Promise.resolve([...rowsOf(table)]).then(res); },
    };
    return q;
  };
  const db: any = {
    select,
    insert: () => ({
      values: (v: Row) => ({
        returning: async () => {
          const row = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, createdAt: new Date((clock += 1000)), undone: false, meta: {}, ...v };
          messages.push(row);
          return [row];
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: Row) => ({
        where: async () => {
          if (table === studioProjects) Object.assign(project, patch);
          // Agent messages: the last plan / undone change targets the newest matching row (tests use one at a time).
          if (table === studioAgentMessages) {
            const target = 'plan' in patch
              ? [...messages].reverse().find((m) => m.plan && m.plan.id === patch.plan.id)
              : [...messages].reverse().find((m) => m.snapshot && !m.undone);
            if (target) Object.assign(target, patch);
          }
        },
      }),
    }),
  };
  return { db, messages };
}

describe('StudioAgentService turn (dry run)', () => {
  const OLD_ENV = process.env.VIDEO_STUDIO_AI_DRY_RUN;
  beforeAll(() => { process.env.VIDEO_STUDIO_AI_DRY_RUN = 'true'; });
  afterAll(() => { process.env.VIDEO_STUDIO_AI_DRY_RUN = OLD_ENV; });

  function setup() {
    const project: Row = {
      id: PID,
      organizationId: ORG,
      title: 'Marble kitchen',
      status: 'editing',
      mode: 'faceless',
      settings: {},
      aspect: '9:16',
      language: 'en',
      source: { topic: 'marble' },
      voice: { voiceId: 'v-en' },
      avatar: null,
      videoId: null,
      timeline: { version: 1, aspect: '9:16', fps: 30, look: { preset: 'natural', intensity: 0.5 }, audio: { denoise: true, targetLufs: -14 }, aroll: [], broll: [], overlays: [] },
      script: {
        title: 'Marble kitchen', hook: 'Hello', cta: 'Call us', hashtags: [], language: 'en', estSeconds: 4,
        lines: [{ id: 'l1', text: 'Hello', estSeconds: 2 }, { id: 'l2', text: 'Call us', estSeconds: 2 }],
        brollSlots: [],
      },
    };
    const { db, messages } = fakeDb(project);
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const executor = {
      call: jest.fn(async (_actor: unknown, name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        if (name === 'studio_estimate_cost') return { structuredContent: { totalCredits: 12, dryRun: true } };
        if (name === 'studio_list_tts_voices') return { structuredContent: { items: [{ id: 'v-hi', name: 'Aditi', kind: 'stock', language: 'hi-IN' }] } };
        if (name === 'studio_set_project_voice') { project.voice = { voiceId: args.voiceId }; return { structuredContent: { ok: true } }; }
        if (name === 'studio_save_version') return { structuredContent: { number: 4 } };
        return { structuredContent: { ok: true } };
      }),
    };
    const studio = {
      assertEnabled: jest.fn(async () => ({})),
      orgSettings: jest.fn(async () => ({})),
      findProject: jest.fn(async () => project),
      emitCurrent: jest.fn(async () => undefined),
      updateProject: jest.fn(async (_o: string, _p: string, patch: Row) => { Object.assign(project, patch); return project; }),
      rewriteLine: jest.fn(async (_o: string, _p: string, lineId: string, instruction: string) => {
        const next = { ...project.script, lines: project.script.lines.map((l: Row) => (l.id === lineId ? { ...l, text: `[${instruction}] ${l.text}` } : l)) };
        project.script = next;
        return next.lines.find((l: Row) => l.id === lineId);
      }),
    };
    const svc = new StudioAgentService({ db } as never, studio as never, {} as never, executor as never);
    return { svc, project, messages, calls };
  }

  it('"Hindi mein kar do": free steps now, re-make + render wait for a yes; "haan" runs them; undo restores', async () => {
    const { svc, project, calls } = setup();
    const frames: string[] = [];
    const turn = await svc.send(viewer, PID, { text: 'Hindi mein kar do' }, (f) => frames.push(f.event));

    // Free part ran: language + script (dry run keeps the lines) and a Hindi voice.
    expect(project.language).toBe('hi');
    expect(project.voice).toEqual({ voiceId: 'v-hi' });
    expect(calls.map((c) => c.name)).toEqual(expect.arrayContaining(['studio_list_tts_voices', 'studio_set_project_voice', 'studio_estimate_cost', 'studio_save_version']));
    expect(calls.some((c) => c.name === 'studio_process_project' || c.name === 'studio_render_project')).toBe(false);

    // The costly part is a plan priced by studio_estimate_cost.
    expect(turn.pendingPlan).toMatchObject({ kind: 'language', costCredits: 12, status: 'pending', params: { language: 'Hindi' } });
    expect(turn.pendingPlan!.steps.map((s) => s.tool)).toEqual(['studio_process_project', 'studio_render_project']);
    expect((turn.pendingPlan!.steps[0] as unknown as Record<string, unknown>).args).toBeUndefined();
    const reply = turn.messages[turn.messages.length - 1];
    expect(reply).toMatchObject({ role: 'assistant', undoable: true, versionNumber: 4 });
    expect(turn.refresh).toEqual(expect.arrayContaining(['script', 'voice', 'versions']));
    expect(frames).toEqual(expect.arrayContaining(['turn', 'step', 'refresh', 'plan']));

    // "haan" confirms: process runs with the confirmed cost, as the person's own action.
    const yes = await svc.send(viewer, PID, { text: 'haan' });
    const proc = calls.find((c) => c.name === 'studio_process_project')!;
    expect(proc.args).toMatchObject({ projectId: PID, fromStep: 'narrate', confirmCostCredits: 12 });
    expect(calls.find((c) => c.name === 'studio_render_project')!.args).toMatchObject({ quality: 'preview' });
    expect(withHumanAction).toHaveBeenCalled();
    expect(yes.pendingPlan).toBeNull();

    // Undo puts language, script and voice back.
    const undo = await svc.send(viewer, PID, { text: 'undo last change' });
    expect(project.language).toBe('en');
    expect(project.voice).toEqual({ voiceId: 'v-en' });
    expect(undo.refresh).toContain('script');
  });

  it('"nahi" cancels the open plan and spends nothing', async () => {
    const { svc, calls } = setup();
    await svc.send(viewer, PID, { text: 'make it English' });
    const no = await svc.send(viewer, PID, { text: 'nahi' });
    expect(no.pendingPlan).toBeNull();
    expect(calls.some((c) => c.name === 'studio_process_project')).toBe(false);
    expect(no.messages[no.messages.length - 1].text).toMatch(/cancel/i);
  });

  it('focus line + "Hindi mein kar do": only that line is translated, the rest stays', async () => {
    const { svc, project, messages } = setup();
    const turn = await svc.send(viewer, PID, {
      text: 'Hindi mein kar do',
      focus: { type: 'line', id: 'l2', label: 'Line 2', value: 'Call us' },
    });
    expect(project.script.lines[0].text).toBe('Hello');
    expect(project.script.lines[1].text).toBe('[Translate this line to Hindi] Call us');
    expect(project.language).toBe('en');
    expect(turn.focusResult).toMatchObject({ type: 'line', id: 'l2', changed: true, before: 'Call us' });
    expect(turn.messages[0]).toMatchObject({ role: 'user', focus: { type: 'line', id: 'l2', label: 'Line 2' } });
    expect(turn.messages[1].text).toContain('Line 2');
    // An edit exists: the re-make waits as a plan; the line change can be undone.
    expect(turn.pendingPlan).toMatchObject({ kind: 'remake' });
    expect(messages.some((m) => m.role === 'assistant' && m.snapshot)).toBe(true);
  });

  it('focus caption: the word at that time is replaced, nothing else', async () => {
    const { svc, project, calls } = setup();
    project.timeline.captions = { styleId: 'bold_pop', words: [{ text: 'helo', startMs: 0, endMs: 300 }, { text: 'helo', startMs: 900, endMs: 1200 }] };
    const turn = await svc.send(viewer, PID, { text: 'hello', focus: { type: 'caption', id: '900', label: 'Caption word', value: 'helo' } });
    const saved = calls.find((c) => c.name === 'studio_update_timeline')!.args.timeline as Row;
    expect(saved.captions.words.map((w: Row) => w.text)).toEqual(['helo', 'hello']);
    expect(turn.focusResult).toMatchObject({ before: 'helo', after: 'hello', changed: true });
  });

  it('focus field: the value comes back for the form, and a known field is saved', async () => {
    const { svc, calls } = setup();
    const turn = await svc.send(viewer, PID, { text: 'set it to Diwali marble reel', focus: { type: 'field', id: 'script:title', label: 'Title', value: 'Marble kitchen' } });
    expect(turn.formFill).toEqual({ values: { 'script:title': 'Diwali marble reel' }, missing: [] });
    expect(calls.find((c) => c.name === 'studio_update_project')!.args).toMatchObject({ title: 'Diwali marble reel' });
    expect(turn.messages[1].text).toContain('Diwali marble reel');
  });

  it('a stale focus id is answered normally', async () => {
    const { svc } = setup();
    const turn = await svc.send(viewer, PID, { text: 'swap it', focus: { type: 'scene', id: 'gone', label: 'Scene 9' } });
    expect(turn.focusResult).toBeUndefined();
    expect(turn.messages[1].role).toBe('assistant');
  });

  it('form fill from chat (the start form, no project yet)', async () => {
    const { svc } = setup();
    const out = await svc.formFill(viewer, {
      form: 'start',
      fields: [
        { id: 'prompt', label: 'What is the video about', type: 'textarea' },
        { id: 'seconds', label: 'Length', type: 'number' },
        { id: 'aspect', label: 'Shape', type: 'select', options: [{ value: '9:16', label: 'Reel' }, { value: '16:9', label: 'YouTube' }] },
      ],
      text: '30 second reel about our new granite',
    });
    expect(out.values).toMatchObject({ seconds: 30, aspect: '9:16' });
    expect(out.missing).toEqual([]);
    expect(out.reply).toMatch(/Filled in/);
  });

  it('a second turn while one runs is refused', async () => {
    const { svc } = setup();
    const first = svc.send(viewer, PID, { text: 'shorten it' });
    await expect(svc.send(viewer, PID, { text: 'make it longer' })).rejects.toThrow('already working');
    await first;
  });
});
