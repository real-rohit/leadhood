import {
  LeadContextRefreshListener,
  LEAD_CONTEXT_REFRESH_DELAY_MS,
} from './lead-context-refresh.listener';
import { MEMORY_EXTRACT_DEBOUNCE_MS } from '../utils/memory-extraction-job.util';
import { strongestRefreshReason } from '../constants/lead-context-events';

describe('LeadContextRefreshListener (§10ba)', () => {
  it('replaces the pending summary job for the conversation and re-queues it after ~1 minute', async () => {
    const existing = { remove: jest.fn() };
    const queue = {
      getJob: jest.fn().mockResolvedValue(existing),
      add: jest.fn(),
    };
    await new LeadContextRefreshListener(queue as any).handle({
      organizationId: 'org',
      conversationId: 'conv-1',
      reason: 'call_recording',
    });
    expect(existing.remove).toHaveBeenCalled();
    // 'extract-memory' is the name the worker runs; the old spec asserted 'extract', which it never processed.
    // The event's reason rides along so the worker can decide whether to re-run the type classifier.
    expect(queue.add).toHaveBeenCalledWith(
      'extract-memory',
      expect.objectContaining({
        conversationId: 'conv-1',
        organizationId: 'org',
        trigger: 'context',
        reason: 'call_recording',
      }),
      expect.objectContaining({
        jobId: 'conv-1',
        delay: LEAD_CONTEXT_REFRESH_DELAY_MS,
      }),
    );
  });

  describe("a voice note's transcript (reason voice_transcript) is chat, not team context", () => {
    it('does nothing while a run is already pending for the conversation (that run reads the bumped row)', async () => {
      const queue = { getJob: jest.fn().mockResolvedValue({ id: 'conv-1', remove: jest.fn() }), add: jest.fn() };
      await new LeadContextRefreshListener(queue as any).handle({
        organizationId: 'org',
        conversationId: 'conv-1',
        reason: 'voice_transcript',
      });
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('otherwise queues a chat-debounced message run (5 min), never the 1-minute note/call run', async () => {
      const queue = { getJob: jest.fn().mockResolvedValue(null), add: jest.fn() };
      await new LeadContextRefreshListener(queue as any).handle({
        organizationId: 'org',
        conversationId: 'conv-1',
        reason: 'voice_transcript',
      });
      expect(queue.add).toHaveBeenCalledTimes(1);
      expect(queue.add).toHaveBeenCalledWith(
        'extract-memory',
        expect.objectContaining({ conversationId: 'conv-1', trigger: 'message', queuedMessages: 0 }),
        expect.objectContaining({ jobId: 'conv-1', delay: MEMORY_EXTRACT_DEBOUNCE_MS }),
      );
      expect(MEMORY_EXTRACT_DEBOUNCE_MS).toBeGreaterThan(LEAD_CONTEXT_REFRESH_DELAY_MS);
    });
  });

  it('keeps a pending facts / labels / staff_edit reason when a weaker event replaces the job', async () => {
    const existing = {
      remove: jest.fn(),
      data: { conversationId: 'conv-1', organizationId: 'org', trigger: 'context', reason: 'facts' },
    };
    const queue = {
      getJob: jest.fn().mockImplementation(async (id: string) => (id === 'conv-1' ? existing : null)),
      add: jest.fn(),
    };
    await new LeadContextRefreshListener(queue as any).handle({
      organizationId: 'org',
      conversationId: 'conv-1',
      reason: 'call_log',
    });
    expect(queue.add).toHaveBeenCalledWith(
      'extract-memory',
      expect.objectContaining({ conversationId: 'conv-1', organizationId: 'org', trigger: 'context', reason: 'facts' }),
      expect.objectContaining({ jobId: 'conv-1', delay: LEAD_CONTEXT_REFRESH_DELAY_MS }),
    );
  });

  it('a forcing reason replaces a pending plain refresh', async () => {
    const existing = {
      remove: jest.fn(),
      data: { conversationId: 'conv-1', organizationId: 'org', trigger: 'message', reason: undefined },
    };
    const queue = {
      getJob: jest.fn().mockImplementation(async (id: string) => (id === 'conv-1' ? existing : null)),
      add: jest.fn(),
    };
    await new LeadContextRefreshListener(queue as any).handle({
      organizationId: 'org',
      conversationId: 'conv-1',
      reason: 'labels',
    });
    expect(queue.add).toHaveBeenCalledWith(
      'extract-memory',
      expect.objectContaining({ trigger: 'context', reason: 'labels' }),
      expect.anything(),
    );
  });

  it('strongestRefreshReason: forcing reasons win over summary / message refreshes', () => {
    expect(strongestRefreshReason('facts', undefined)).toBe('facts');
    expect(strongestRefreshReason(undefined, 'labels')).toBe('labels');
    expect(strongestRefreshReason('call_log', 'staff_edit')).toBe('staff_edit');
    expect(strongestRefreshReason('call_log', 'lead_note')).toBe('lead_note');
    expect(strongestRefreshReason(undefined, undefined)).toBeUndefined();
  });

  it('does nothing without a conversation and never throws on queue errors', async () => {
    const queue = {
      getJob: jest.fn().mockRejectedValue(new Error('redis down')),
      add: jest.fn(),
    };
    const l = new LeadContextRefreshListener(queue as any);
    await expect(
      l.handle({
        organizationId: 'org',
        conversationId: null,
        reason: 'lead_note',
      }),
    ).resolves.toBeUndefined();
    await expect(
      l.handle({
        organizationId: 'org',
        conversationId: 'c',
        reason: 'lead_note',
      }),
    ).resolves.toBeUndefined();
    expect(queue.add).not.toHaveBeenCalled();
  });
});
