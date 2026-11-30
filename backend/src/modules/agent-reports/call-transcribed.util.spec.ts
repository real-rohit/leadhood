import { CALL_TRANSCRIBED_EVENT_NAME, emitCallTranscribed, isRecentRecording } from './call-transcribed.util.js';

const ORG = 'org-1';
const NOTE = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const LEAD = '33333333-3333-4333-8333-333333333333';

function db(rows: unknown[]) {
  const c: any = {};
  for (const m of ['select', 'from', 'where']) c[m] = () => c;
  c.limit = async () => rows;
  return c;
}

describe('call-transcribed util', () => {
  const now = Date.parse('2026-11-03T10:00:00Z');

  it('isRecentRecording: within 24 h only', () => {
    expect(isRecentRecording('2026-11-03T02:00:00Z', now)).toBe(true);
    expect(isRecentRecording('2026-11-01T09:00:00Z', now)).toBe(false);
    expect(isRecentRecording(null, now)).toBe(false);
  });

  it('emits with the call ledger user + lead, falling back to the uploader', async () => {
    const events = { emit: jest.fn() } as any;
    await emitCallTranscribed(db([]), events, { organizationId: ORG, noteId: NOTE, conversationId: 'c1', meta: { leadId: LEAD, durationSeconds: 40 }, fallbackUserId: USER }, now);
    expect(events.emit).toHaveBeenCalledWith(CALL_TRANSCRIBED_EVENT_NAME, expect.objectContaining({ userId: USER, leadId: LEAD, noteId: NOTE, durationSec: 40 }));
    events.emit.mockClear();
    await emitCallTranscribed(db([{ userId: 'ledger-user', leadId: 'ledger-lead', durationSeconds: 90 }]), events, { organizationId: ORG, noteId: NOTE, conversationId: null, meta: {}, fallbackUserId: USER }, now);
    expect(events.emit).toHaveBeenCalledWith(CALL_TRANSCRIBED_EVENT_NAME, expect.objectContaining({ userId: 'ledger-user', leadId: 'ledger-lead', durationSec: 90 }));
  });

  it('automatic paths skip old recordings (a backfill never floods old leads)', async () => {
    const events = { emit: jest.fn() } as any;
    const sent = await emitCallTranscribed(db([]), events, { organizationId: ORG, noteId: NOTE, conversationId: null, meta: {}, createdAt: '2026-10-01T00:00:00Z', recentOnly: true }, now);
    expect(sent).toBe(false);
    expect(events.emit).not.toHaveBeenCalled();
  });
});
