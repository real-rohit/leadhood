import { BadRequestException } from '@nestjs/common';
import { InboxService } from '../inbox.service.js';

describe('manual Calls recording attachment', () => {
  it('rejects a different chat phone before storing or redirecting audio', async () => {
    const service = Object.create(InboxService.prototype) as InboxService;
    const query = {
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue([{ id: 'chat-1', customerPhone: '8765432109' }]),
    };
    const storage = { uploadBuffer: jest.fn() };
    Object.defineProperty(service, 'db', { value: { select: jest.fn().mockReturnValue(query) } });
    Object.assign(service, {
      storage,
      isTeamNumberRecording: jest.fn().mockResolvedValue(false),
      assertConversationAccess: jest.fn().mockResolvedValue(undefined),
      findExistingImportedCall: jest.fn().mockResolvedValue(null),
    });
    await expect(service.importCallRecording('org-1', 'agent-1', 'chat-1', {
      fileName: 'call_9876543210_20261008_120000.m4a',
      mimeType: 'audio/mp4', fileData: Buffer.from('test audio').toString('base64'),
      phone: '9876543210', leadId: 'lead-1', matchMethod: 'manual_call_log',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.uploadBuffer).not.toHaveBeenCalled();
    expect(query.limit).toHaveBeenCalledTimes(2); // No redirect search.
  });
  it.each([
    // Real imports carry audio; an audio-less fallback stub elsewhere does not block.
    { leadId: 'lead-1', metadata: { conversationId: 'chat-other', storageKey: 'calls/a.m4a', sourceFingerprint: 'calllog:2:9876543210:1700000000000' } },
    { leadId: 'lead-other', metadata: { conversationId: 'chat-1', sourceFingerprint: 'calllog:2:9876543210:1700000000000' } },
    { leadId: 'lead-1', metadata: { conversationId: 'chat-1', sourceFingerprint: 'calllog:2:9876543210:1700000060000' } },
  ])('rejects a duplicate owned by another call/lead/chat before replacing or replaying', async (existing) => {
    const service = Object.create(InboxService.prototype) as InboxService;
    const query = { from: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue([{ id: 'chat-1', customerPhone: '9876543210' }]) };
    const storage = { uploadBuffer: jest.fn() };
    const replayExistingCallImport = jest.fn();
    Object.defineProperty(service, 'db', { value: { select: jest.fn().mockReturnValue(query) } });
    Object.assign(service, { storage, replayExistingCallImport,
      isTeamNumberRecording: jest.fn().mockResolvedValue(false),
      assertConversationAccess: jest.fn().mockResolvedValue(undefined),
      findExistingImportedCall: jest.fn().mockResolvedValue(existing),
    });
    await expect(service.importCallRecording('org-1', 'agent-1', 'chat-1', {
      fileName: 'call_9876543210.m4a', mimeType: 'audio/mp4',
      fileData: Buffer.alloc(8192).toString('base64'),
      phone: '9876543210', leadId: 'lead-1', matchMethod: 'manual_call_log',
      sourceFingerprint: 'calllog:2:9876543210:1700000000000',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.uploadBuffer).not.toHaveBeenCalled();
    expect(replayExistingCallImport).not.toHaveBeenCalled();
  });

  it('filename fallback skips another call instead of replacing its audio', async () => {
    const service = Object.create(InboxService.prototype) as any;
    const query = { from: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(), limit: jest.fn().mockResolvedValueOnce([
        { metadata: { sourceFingerprint: 'calllog:2:9876543210:1700000060000' } },
      ]).mockResolvedValue([]) };
    Object.defineProperty(service, 'db', { value: { select: jest.fn().mockReturnValue(query) } });
    expect(await service.findExistingImportedCall('org', 'user', {
      originalFileName: 'recording.m4a', sourceFingerprint: 'calllog:2:9876543210:1700000000000',
    })).toBeNull();
  });

  it('accepts a legacy retry without new call-log fields for the same chat', async () => {
    const service = Object.create(InboxService.prototype) as any;
    const query = { from: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue([{ id: 'chat-1', customerPhone: '9876543210' }]) };
    const storage = { uploadBuffer: jest.fn() };
    const existing = { leadId: 'lead-1', metadata: { conversationId: 'chat-1', audioBytes: 8192 } };
    const result = { ok: true, noteId: 'legacy-note' };
    Object.defineProperty(service, 'db', { value: { select: jest.fn().mockReturnValue(query) } });
    Object.assign(service, { storage, logger: { log: jest.fn() },
      replayExistingCallImport: jest.fn().mockReturnValue(result),
      isTeamNumberRecording: jest.fn().mockResolvedValue(false),
      assertConversationAccess: jest.fn().mockResolvedValue(undefined),
      findExistingImportedCall: jest.fn().mockResolvedValue(existing),
    });
    expect(await service.importCallRecording('org-1', 'agent-1', 'chat-1', {
      fileName: 'call_9876543210.m4a', mimeType: 'audio/mp4',
      fileData: Buffer.alloc(8192).toString('base64'), phone: '9876543210', leadId: 'lead-1',
    })).toEqual(result);
    expect(storage.uploadBuffer).not.toHaveBeenCalled();
  });

});
