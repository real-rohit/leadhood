import { McpExecutorService } from './mcp-executor.service.js';
import { listMcpToolsForActor } from './mcp-tools.list.js';
import type { McpActor } from './mcp-tool.util.js';

describe('MCP manual recording attachment', () => {
  const actor = { organizationId: 'org-1', userId: 'agent-1', role: 'agent', scopes: ['inbox.write'] } as McpActor;
  it('is exposed only with the Inbox write scope', () => {
    expect(listMcpToolsForActor(actor).some(t => t.name === 'attach_call_recording')).toBe(true);
    expect(listMcpToolsForActor({ ...actor, scopes: ['calls.read'] })
      .some(t => t.name === 'attach_call_recording')).toBe(false);
  });
  it('uses the acting agent and shared manual import guard, preserving call identity', async () => {
    const service = Object.create(McpExecutorService.prototype);
    const importCallRecording = jest.fn().mockResolvedValue({ mediaUrl: 'audio' });
    Object.assign(service, { inbox: { importCallRecording } });
    const args = { conversationId: 'chat-1', leadId: 'lead-1', fileName: 'test.m4a',
      mimeType: 'audio/mp4', fileData: 'YXVkaW8=', sourceFingerprint: 'calllog:2:9876543210:1700000000000',
      phone: '9876543210', startedAt: '2026-10-08T06:30:00Z', endedAt: '2026-10-08T06:32:00Z',
      durationSeconds: 120, callDirection: 'outgoing', matchMethod: 'redirect_phone_tail' };
    await service.dispatch(actor, 'attach_call_recording', args);
    expect(importCallRecording).toHaveBeenCalledWith('org-1', 'agent-1', 'chat-1',
      expect.objectContaining({ leadId: args.leadId, fileData: args.fileData,
        sourceFingerprint: args.sourceFingerprint, durationSeconds: 120,
        calledAt: args.startedAt, matchMethod: 'manual_call_log' }),
      { userId: 'agent-1', role: 'agent' });
  });
  it('does not write audio bytes into MCP audit arguments', () => {
    const service = Object.create(McpExecutorService.prototype);
    expect(service.safeArgs({ fileData: 'audio bytes', fileName: 'test.m4a' }))
      .toEqual({ fileName: 'test.m4a' });
  });
});
