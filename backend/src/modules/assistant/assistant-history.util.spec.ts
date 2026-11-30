import {
  auditOutcome,
  blockOutcome,
  historyCsv,
  historyKindForTool,
  historyTitle,
  makeCursor,
  parseCursor,
  suggestionOutcome,
  undoStateFor,
} from './assistant-history.util.js';

const now = new Date('2026-11-03T10:00:00Z');
const ctx = { now, lang: 'english' as const, routingOrCapi: false, undone: false };
const src = (kind: any, over: Partial<{ at: Date; payload: Record<string, unknown> }> = {}) => ({
  source: 'audit',
  rowId: 'r1',
  kind,
  at: new Date('2026-11-03T09:00:00Z'),
  payload: {},
  ...over,
});

describe('history mapping', () => {
  it('maps tools to kinds and drops reads', () => {
    expect(historyKindForTool('send_message')).toBe('message_sent');
    expect(historyKindForTool('update_lead_stage')).toBe('lead_updated');
    expect(historyKindForTool('send_proforma')).toBe('proforma');
    expect(historyKindForTool('get_lead')).toBeNull();
    expect(historyKindForTool('search_leads')).toBeNull();
    expect(historyKindForTool('remember')).toBeNull();
    expect(historyKindForTool('assign_lead')).toBe('other');
  });

  it('maps outcomes', () => {
    expect(auditOutcome('message_sent', true)).toBe('sent');
    expect(auditOutcome('task_done', true)).toBe('done');
    expect(auditOutcome('task_done', false)).toBe('failed');
    expect(blockOutcome('confirm', 'confirmed')).toBe('done');
    expect(blockOutcome('confirm', 'cancelled')).toBe('declined');
    expect(blockOutcome('confirm', null)).toBe('proposed');
    expect(blockOutcome('draft', null)).toBe('proposed');
    expect(suggestionOutcome('acted')).toBe('done');
    expect(suggestionOutcome('dismissed')).toBe('declined');
    expect(suggestionOutcome('shown')).toBe('proposed');
  });

  it('titles come from the server i18n', () => {
    expect(historyTitle('setting_changed', 'english')).toBe('Org setting changed');
    expect(historyTitle('followup_created', 'hinglish')).toBe('Follow-up set');
  });
});

describe('undo matrix', () => {
  it('sent things never undo', () => {
    for (const k of ['message_sent', 'template_sent', 'proforma', 'products_sent']) {
      expect(undoStateFor(src(k), ctx)).toMatchObject({ able: false, reason: 'Sent — cannot undo' });
    }
  });

  it('a task the AI completed can be reopened', () => {
    expect(undoStateFor(src('task_done'), ctx)).toMatchObject({ able: true });
  });

  it('stage changes undo even with routing / CAPI on (source undo), non-stage lead updates have no undo', () => {
    const stage = src('lead_updated', { payload: { arguments: { stageId: 's2' } } });
    expect(undoStateFor(stage, { ...ctx, routingOrCapi: true })).toMatchObject({ able: true });
    expect(undoStateFor(stage, ctx)).toEqual({ able: true, reason: null, ref: { kind: 'lead_updated', id: 'audit:r1' } });
    expect(undoStateFor(src('lead_updated', { payload: { arguments: { name: 'x' } } }), ctx)).toBeNull();
  });

  it('24 h window, already-undone and failed rows', () => {
    expect(undoStateFor(src('followup_created'), ctx)?.able).toBe(true);
    expect(undoStateFor(src('followup_created', { at: new Date('2026-11-01T09:00:00Z') }), ctx)?.reason).toBe('Older than 24 hours');
    expect(undoStateFor(src('note_added'), { ...ctx, undone: true })?.reason).toBe('Undone');
    expect(undoStateFor(src('note_added', { payload: { success: false } }), ctx)).toBeNull();
    expect(undoStateFor(src('memory_deleted', { payload: { before: { text: 'x' } } }), ctx)?.able).toBe(true);
    expect(undoStateFor(src('suggestion'), ctx)).toBeNull();
  });
});

describe('cursor + csv', () => {
  it('round-trips the cursor and ignores junk', () => {
    const c = makeCursor({ at: '2026-11-03T09:00:00.000Z', id: 'audit:r1' });
    expect(parseCursor(c)).toEqual({ at: new Date('2026-11-03T09:00:00.000Z'), id: 'audit:r1' });
    expect(parseCursor('junk')).toBeNull();
    expect(parseCursor(null)).toBeNull();
  });

  it('writes English headers and escapes commas', () => {
    const csv = historyCsv([
      { id: 'a:1', at: '2026-11-03T09:00:00.000Z', kind: 'note_added', title: 'Note added', detail: 'said "hi", ok', leadName: 'Sharma', outcome: 'done', undo: { able: true, ref: { kind: 'note_added', id: 'a:1' } }, sources: [] },
    ]);
    expect(csv.split('\n')[0]).toBe('At,Kind,Title,Detail,Lead,Outcome,Undo');
    expect(csv.split('\n')[1]).toContain('"said ""hi"", ok"');
    expect(csv.split('\n')[1]).toContain(',yes');
  });
});
