import { AssistantCallSummaryService, chipsOnlyBlock, memoryCommitments, needsConfirmOf } from './assistant-call-summary.service.js';
import { CONV_ID, fakeRedis, LEAD_ID, NOTE_ID, ORG_ID, USER_ID, wsdPack } from './assistant-ws-d.fixture.js';

const viewer = { organizationId: ORG_ID, userId: USER_ID, role: 'agent' };

const MODEL_JSON = JSON.stringify({
  summary: 'Discussed Makrana White for 2000 sqft, visit on Friday',
  outcome: 'interested',
  priceQuoted: '₹220/sqft',
  discountAsked: null,
  commitments: [{ by: 'us', text: 'Send sample photos', dueAt: '2099-11-04T11:00' }],
  objections: ['Price a bit high'],
  nextStep: 'Visit Friday',
  stageName: 'Visit',
  followUp: { dueAt: '2099-11-06T10:00', subject: 'Yard visit' },
  coachLine: 'Good: you fixed a date',
});

type Recording = { transcript?: string | null; duration?: number | null } | null;

function make(opts: { text?: string; fail?: boolean; recording?: Recording; loggedCall?: boolean; callSummaryOff?: boolean; noteFails?: boolean } = {}) {
  const redis = fakeRedis();
  const generateForService = jest.fn(async () => {
    if (opts.fail) throw new Error('aborted');
    return { text: opts.text ?? MODEL_JSON };
  });
  const addNote = jest.fn(async (_org: string, _user: string, _lead: string, _dto: { content: string }, _scope: unknown) => {
    if (opts.noteFails) throw new Error('x');
    return { id: 'lead-note-1' };
  });
  const sqlTexts: string[] = [];
  const execute = jest.fn(async (q: any) => {
    const text = JSON.stringify(q?.queryChunks ?? q ?? '');
    sqlTexts.push(text);
    if (text.includes('callSummary')) return [{ v: opts.callSummaryOff ? 'false' : null }];
    if (text.includes('isCallRecording')) {
      const r = opts.recording === undefined ? { transcript: 'Customer: rate? Agent: 220 per sqft. Visit Friday.', duration: 180 } : opts.recording;
      return r ? [{ id: NOTE_ID, conversation_id: CONV_ID, created_at: '2026-11-03T09:00:00.000Z', transcript: r.transcript ?? null, duration: r.duration ?? null }] : [];
    }
    if (text.includes('lead_activities')) return opts.loggedCall ? [{ outcome: 'interested' }] : [];
    if (text.includes('lead_stages')) return [{ name: 'New' }, { name: 'Qualified' }, { name: 'Visit' }];
    return [];
  });
  const select = () => ({ from: () => ({ where: () => ({ limit: async () => [{ settings: {} }] }) }) });
  const moduleRef = { get: (token: any) => (token?.name === 'LeadsService' ? { addNote } : { generateForService }) } as any;
  const context = { languageOf: async () => 'english', member: async () => ({ name: 'Ravi', aiAgent: true, role: 'agent', blocked: false }) } as any;
  const leads = { pack: jest.fn(async () => wsdPack()), version: async () => 'v1', invalidate: jest.fn(async () => undefined) } as any;
  const realtime = { emitToUser: jest.fn() } as any;
  const queue = { add: jest.fn(async () => undefined) } as any;
  const svc = new AssistantCallSummaryService({ db: { execute, select } } as any, redis as any, moduleRef, context, leads, realtime, queue);
  return { svc, generateForService, addNote, redis, leads, realtime, queue, sqlTexts };
}

describe('call summary helpers', () => {
  it('needsConfirm only for a stage or a follow-up', () => {
    expect(needsConfirmOf({ stageName: null, followUp: null })).toBeNull();
    expect(needsConfirmOf({ stageName: 'Visit', followUp: null })).toEqual({ stageName: 'Visit' });
    expect(needsConfirmOf({ stageName: null, followUp: { dueAt: 'd', subject: 's' } })).toEqual({ followUp: { dueAt: 'd', subject: 's' } });
  });
  it('commitments in the pack memory shape', () => {
    expect(memoryCommitments({ commitments: [{ by: 'us', text: 'x', dueAt: null }] } as any, 'n1', 'at')).toEqual([{ by: 'us', text: 'x', dueAt: null, source: 'call', noteId: 'n1', at: 'at' }]);
  });
  it('chips-only card: pending keeps it in the list with an empty confirm', () => {
    expect(chipsOnlyBlock(wsdPack(), { pending: true, sources: [] }).needsConfirm).toEqual({});
    expect(chipsOnlyBlock(wsdPack(), { pending: false, sources: [] }).needsConfirm).toBeNull();
  });
});

describe('AssistantCallSummaryService.summarize', () => {
  it('auto-applies the note + commitments, proposes stage / follow-up as ONE confirm, parks it, money row filled', async () => {
    const { svc, addNote, redis, leads, generateForService, sqlTexts } = make();
    const out = await svc.summarize(viewer, { leadId: LEAD_ID, noteId: NOTE_ID });
    const b = out.block;
    expect(generateForService).toHaveBeenCalledWith(ORG_ID, 'staff_assistant_call_summary', expect.any(Array), expect.any(String), expect.objectContaining({ forceJson: true }));
    expect(addNote).toHaveBeenCalledWith(ORG_ID, USER_ID, LEAD_ID, { content: expect.stringContaining('Call summary: Discussed Makrana') }, { userId: USER_ID, role: 'agent' });
    // Transcript comes from the recording note row (SQL), never the raw recording tool.
    expect(sqlTexts.some((t) => t.includes('isCallRecording'))).toBe(true);
    expect(sqlTexts.some((t) => t.includes('get_call_recording'))).toBe(false);
    expect(sqlTexts.some((t) => t.includes('ai_memory') && t.includes('commitments'))).toBe(true);
    expect(leads.invalidate).toHaveBeenCalledWith(LEAD_ID);
    expect(b.autoApplied).toEqual({ noteId: 'lead-note-1', commitments: 1 });
    expect(b.needsConfirm).toEqual({ stageName: 'Visit', followUp: { dueAt: '2099-11-06T10:00', subject: 'Yard visit' } });
    expect(b.priceQuoted).toBe('₹220/sqft');
    expect(b.discountAsked).toBe('Not mentioned');
    expect(b.coachLine).toBe('Good: you fixed a date');
    expect(b.noteId).toBe(NOTE_ID);
    expect(out.note).toMatch(/saved/);
    expect(redis.hashes.get(`assistant:summaries:${ORG_ID}:${USER_ID}`)?.has(NOTE_ID)).toBe(true);
  });

  it('idempotent per noteId: the second run returns the stored card without a model call or a second note', async () => {
    const { svc, generateForService, addNote } = make();
    await svc.summarize(viewer, { leadId: LEAD_ID, noteId: NOTE_ID });
    const again = await svc.summarize(viewer, { leadId: LEAD_ID, noteId: NOTE_ID });
    expect(again.cached).toBe(true);
    expect(generateForService).toHaveBeenCalledTimes(1);
    expect(addNote).toHaveBeenCalledTimes(1);
  });

  it('nothing to confirm → not parked', async () => {
    const { svc, redis } = make({ text: JSON.stringify({ summary: 'Not picked', outcome: 'no_answer' }) });
    const out = await svc.summarize(viewer, { leadId: LEAD_ID, noteId: NOTE_ID });
    expect(out.block.needsConfirm).toBeNull();
    expect(redis.hashes.get(`assistant:summaries:${ORG_ID}:${USER_ID}`)).toBeUndefined();
  });

  it('under 20 s or no transcript → outcome chips only, no model call', async () => {
    for (const recording of [{ transcript: 'hello', duration: 12 }, { transcript: null, duration: 300 }]) {
      const { svc, generateForService, addNote } = make({ recording });
      const out = await svc.summarize(viewer, { leadId: LEAD_ID, noteId: NOTE_ID });
      expect(out.block.summary).toBe('');
      expect(out.block.autoApplied).toEqual({ noteId: null, commitments: 0 });
      expect(generateForService).not.toHaveBeenCalled();
      expect(addNote).not.toHaveBeenCalled();
    }
  });

  it('the member note alone is enough (no recording)', async () => {
    const { svc, generateForService } = make({ recording: null });
    const out = await svc.summarize(viewer, { leadId: LEAD_ID, note: 'interested, visit Friday', outcome: 'interested' });
    expect(generateForService).toHaveBeenCalledTimes(1);
    expect(out.block.outcome).toBe('interested');
  });

  it('job: recording with no logged outcome → a pending chips card (member confirms later), silent socket ping', async () => {
    const { svc, redis, realtime } = make({ recording: { transcript: null, duration: 200 } });
    await svc.runJob({ organizationId: ORG_ID, userId: USER_ID, leadId: LEAD_ID, noteId: NOTE_ID });
    const parked = JSON.parse(redis.hashes.get(`assistant:summaries:${ORG_ID}:${USER_ID}`)!.get(NOTE_ID)!);
    expect(parked.outcome).toBeNull();
    expect(parked.needsConfirm).toEqual({});
    expect(realtime.emitToUser).toHaveBeenCalledWith(ORG_ID, USER_ID, 'assistant:call_summary', expect.objectContaining({ silent: true }));
  });

  it('job with a logged outcome and no transcript → not parked', async () => {
    const { svc, redis } = make({ recording: { transcript: null, duration: 200 }, loggedCall: true });
    await svc.runJob({ organizationId: ORG_ID, userId: USER_ID, leadId: LEAD_ID, noteId: NOTE_ID });
    expect(redis.hashes.get(`assistant:summaries:${ORG_ID}:${USER_ID}`)).toBeUndefined();
  });

  it('model down / org switch off → chips with a note, never throws', async () => {
    const down = make({ fail: true });
    const out = await down.svc.summarize(viewer, { leadId: LEAD_ID, noteId: NOTE_ID });
    expect(out.block.summary).toBe('');
    expect(out.note).toMatch(/AI is busy/);
    const off = make({ callSummaryOff: true });
    expect((await off.svc.summarize(viewer, { leadId: LEAD_ID, noteId: NOTE_ID })).block.summary).toBe('');
    expect(off.generateForService).not.toHaveBeenCalled();
  });
});

describe('call transcribed → queue', () => {
  // CI loads .env.example (DISABLE_BACKGROUND_WORKERS=true), which skips the enqueue.
  const saved = process.env.DISABLE_BACKGROUND_WORKERS;
  beforeEach(() => {
    delete process.env.DISABLE_BACKGROUND_WORKERS;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.DISABLE_BACKGROUND_WORKERS;
    else process.env.DISABLE_BACKGROUND_WORKERS = saved;
  });
  it('enqueues once per note for a member with the agent on; skips without a user', async () => {
    const { svc, queue } = make();
    await svc.onCallTranscribed({ organizationId: ORG_ID, leadId: LEAD_ID, conversationId: CONV_ID, recordingId: NOTE_ID, noteId: NOTE_ID, userId: USER_ID });
    expect(queue.add).toHaveBeenCalledWith('summarize', { organizationId: ORG_ID, userId: USER_ID, leadId: LEAD_ID, noteId: NOTE_ID }, expect.objectContaining({ jobId: `callsum:${NOTE_ID}` }));
    await svc.onCallTranscribed({ organizationId: ORG_ID, leadId: LEAD_ID, conversationId: CONV_ID, recordingId: NOTE_ID, userId: null });
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});
