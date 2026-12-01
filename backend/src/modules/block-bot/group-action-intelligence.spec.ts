import { GroupActionService } from './group-action.service.js';
import { normalizeGroupAliases } from '../evolution/utils/group-action.util.js';

jest.mock('../../shared/utils/org-timezone.util.js', () => ({ loadOrgTimezone: jest.fn().mockResolvedValue('Asia/Kolkata'), zonedDateKey: jest.fn().mockReturnValue('2026-10-06') }));
function fixture() {
  const s: any = Object.create(GroupActionService.prototype);
  s.botLanguage = { run: (_org: string, _where: unknown, fn: () => unknown) => fn() };
  const values = new Map<string, string>();
  s.redis = { get: jest.fn(async (k: string) => values.get(k) || null), set: jest.fn(async (k: string, v: string) => { values.set(k, v); }), del: jest.fn(async (k: string) => values.delete(k)), getClient: () => ({ eval: jest.fn().mockResolvedValue(1) }) };
  s.logger = { warn: jest.fn(), error: jest.fn() };
  s.reply = jest.fn().mockResolvedValue('bot-message');
  s.db = { db: { execute: jest.fn().mockResolvedValue([]) } };
  s.queue = { add: jest.fn() };
  s.aiCore = { generateStructured: jest.fn() };
  s.groupIdFor = jest.fn().mockResolvedValue('group');
  s.senderPhoneKey = jest.fn().mockResolvedValue('sender');
  s.logRun = jest.fn();
  return { s, values };
}
const job = { organizationId: 'org', groupJid: '123@g.us', formId: 'form', providerInstanceId: 'instance', actionType: 'fill_form', participantJid: 'sender', messageId: 'new-message', type: 'text' };
const draft = () => ({ id: 'draft', organizationId: 'org', groupId: 'group', groupJid: '123@g.us', senderPhone: 'sender', senderJid: 'sender', providerInstanceId: 'instance', senderName: 'Mohsin', formId: 'form', actionType: 'fill_form', status: 'collecting', mode: 'auto', texts: [{ id: 'm1', text: 'city Ajmer' }], media: [], asks: 0, evalToken: 'token', payload: { city: 'Ajmer' }, evidence: { city: { sourceIds: ['m1'], quote: 'Ajmer', certainty: 'clear' } } });
const pausedRow = () => ({ fields: { draft: draft() }, status: 'paused', action_config: { type: 'fill_form', formId: 'form', allowedMembers: [{ jid: 'sender' }] } });
const listKey = 'group-action:list:org:123@g.us:sender';

describe('group AI workflow scenarios (mocked dependencies, no production writes)', () => {
  it('lists forms without submitting and binds displayed order to sender', async () => {
    const { s, values } = fixture();
    s.aiCore.generateStructured.mockResolvedValue({ intent: 'list', index: 0, from: '2026-10-06', to: '2026-10-06' });
    s.db.db.execute.mockResolvedValue([1, 2, 3].map((n) => ({ id: `run-${n}`, payload: { city: `City${n}` }, form_snapshot: [{ key: 'city', label: 'City', type: 'text' }], sender_name: 'Mohsin', created_at: new Date().toISOString(), total: '3' })));
    s.opsForms = { submitForm: jest.fn() };
    expect(await s.handleFormConversation(job, 'sender', 'aaj forms ki list do', false)).toBe(true);
    expect(s.opsForms.submitForm).not.toHaveBeenCalled();
    expect(JSON.parse(values.get(listKey)!).runIds).toEqual(['run-1', 'run-2', 'run-3']);
    expect(s.reply).toHaveBeenCalledWith('instance', '123@g.us', expect.stringContaining('3.'), expect.objectContaining({ id: 'new-message' }));
  });
  it('routes 3rd-item edits to the exact saved run, without directly applying', async () => {
    const { s, values } = fixture();
    values.set(listKey, JSON.stringify({ runIds: ['r1', 'r2', 'r3'], messageId: 'list', createdAt: Date.now() }));
    s.aiCore.generateStructured.mockResolvedValue({ intent: 'edit', index: 3 });
    s.db.db.execute.mockResolvedValue([{ id: 'r3', status: 'saved' }]);
    s.handleEntryReply = jest.fn(); s.applyChange = jest.fn();
    await s.handleFormConversation(job, 'sender', '3rd wale me city Ajmer karo', false);
    expect(s.handleEntryReply).toHaveBeenCalledWith(job, 'sender', expect.objectContaining({ id: 'r3' }), '3rd wale me city Ajmer karo');
    expect(s.applyChange).not.toHaveBeenCalled();
  });
  it('isolates different senders lists', async () => {
    const { s, values } = fixture();
    values.set(listKey, JSON.stringify({ runIds: ['r1', 'r2', 'r3'], messageId: 'list', createdAt: Date.now() }));
    s.aiCore.generateStructured.mockResolvedValue({ intent: 'edit', index: 3 }); s.handleEntryReply = jest.fn();
    await s.handleFormConversation(job, 'other', '3rd edit karo', false);
    expect(s.handleEntryReply).not.toHaveBeenCalled();
    expect(s.reply).toHaveBeenCalledWith('instance', '123@g.us', expect.stringContaining('First ask for the list'), expect.objectContaining({ id: 'new-message' }));
  });
  it('does not turn history-query outages into new entries', async () => {
    const { s } = fixture(); s.aiCore.generateStructured.mockRejectedValue(new Error('provider outage'));
    expect(await s.handleFormConversation(job, 'sender', 'aaj forms ki list do', false)).toBe(true);
    expect(s.reply).toHaveBeenCalledWith('instance', '123@g.us', expect.stringContaining('No entry was changed'), expect.objectContaining({ id: 'new-message' }));
  });
  it('ignores webhooks already recorded in a durable run', async () => {
    const { s } = fixture(); s.db.db.execute.mockResolvedValue([{ exists: 1 }]); s.transcribeVoiceNote = jest.fn();
    await s.handleMessage({ ...job, type: 'audio' });
    expect(s.transcribeVoiceNote).not.toHaveBeenCalled(); expect(s.queue.add).not.toHaveBeenCalled();
  });
  it('preserves payload and evidence when extraction fails', async () => {
    const { s, values } = fixture(); values.set('key', JSON.stringify(draft())); s.readForm = jest.fn().mockRejectedValue(new Error('AI offline'));
    await s.evaluate({ draftKey: 'key', token: 'token' });
    const saved = JSON.parse(values.get('key')!);
    expect(saved.status).toBe('paused'); expect(saved.payload).toEqual({ city: 'Ajmer' }); expect(saved.evidence.city.sourceIds).toEqual(['m1']);
  });
  it('restores after Redis expiry, with a manager correction and mandatory confirmation', async () => {
    const { s } = fixture(); s.db.db.execute.mockResolvedValue([pausedRow()]);
    expect(await s.resumeRun('org', 'group', 'draft', 'manager-id', 'city Jaipur')).toEqual({ resumed: true, runId: 'draft', confirmationRequired: true });
    expect(s.logRun).toHaveBeenCalledWith(expect.objectContaining({ mode: 'confirm', resumedBy: 'manager-id', texts: expect.arrayContaining([expect.objectContaining({ text: 'city Jaipur', manager: true })]) }), 'collecting');
  });
  it('does not overwrite another active draft on recovery', async () => {
    const { s, values } = fixture(); s.db.db.execute.mockResolvedValue([pausedRow()]);
    values.set('group-action:draft:org:123@g.us:sender', JSON.stringify({ ...draft(), id: 'other' }));
    await expect(s.resumeRun('org', 'group', 'draft', 'manager')).rejects.toThrow('Another draft'); expect(s.queue.add).not.toHaveBeenCalled();
  });
  it('refuses automatic recovery of an uncertain save', async () => {
    const { s } = fixture(); s.db.db.execute.mockResolvedValue([{ ...pausedRow(), fields: { draft: { ...draft(), recoveryBlocked: true } } }]);
    await expect(s.resumeRun('org', 'group', 'draft', 'manager')).rejects.toThrow('cannot be resumed safely');
  });
  it('requires manual review after incomplete media reading', async () => {
    const { s, values } = fixture(); values.set('key', JSON.stringify(draft()));
    s.readForm = jest.fn(async (d) => { d.mediaReadWarning = 'photo unreadable'; return { payload: { city: 'Ajmer' }, summary: 'Ajmer' }; });
    s.save = jest.fn(); s.replyAndRemember = jest.fn();
    await s.evaluate({ draftKey: 'key', token: 'token' });
    expect(s.save).not.toHaveBeenCalled(); expect(s.replyAndRemember).toHaveBeenCalledWith('key', expect.objectContaining({ status: 'confirming' }), expect.stringContaining('photo unreadable'));
  });
  it('keeps per-message question scope and chronological corrections', () => {
    const { s } = fixture();
    const lines = s.messageLines({ ...draft(), askedFields: ['city'], texts: [{ id: 'a', text: '18', answer: true, askedFields: ['age'] }, { id: 'b', text: 'city Ajmer', voice: true }] }).join('\n');
    expect(lines).toContain('answering fields: age'); expect(lines).toContain('voice transcript'); expect(lines.indexOf('18')).toBeLessThan(lines.indexOf('city Ajmer'));
  });
  it('preserves known city when extraction only fills the missing mobile', async () => {
    const { s } = fixture();
    s.opsForms = { getForm: jest.fn().mockResolvedValue({ name: 'Visitor', fields: [{ key: 'city', label: 'City', type: 'text', required: true }, { key: 'mobile', label: 'Mobile', type: 'text', required: true }] }) };
    s.readDraft = jest.fn().mockResolvedValue({ answersJson: '{"mobile":"9999999968"}', rowsJson: '[]', evidenceJson: '{"mobile":{"sourceIds":["m2"],"quote":"9999999968","certainty":"clear"}}' });
    const d: any = { ...draft(), sources: [{ id: 'm1', kind: 'text', text: 'city Ajmer' }, { id: 'm2', kind: 'voice', text: 'mobile 9999999968' }] };
    const result = await s.readForm(d);
    expect(result.question).toBeUndefined(); expect(result.payload).toEqual({ city: 'Ajmer', mobile: '9999999968' }); expect(result.summary).toContain('voice note');
  });
  it('normalizes only explicitly configured aliases', () => {
    expect(normalizeGroupAliases([{ term: ' party ', meaning: ' vendor ' }, { term: 'PARTY', meaning: 'customer' }, { term: '', meaning: 'x' }])).toEqual([{ term: 'party', meaning: 'vendor' }]);
    expect(normalizeGroupAliases('party = vendor')).toEqual([]);
  });
});
