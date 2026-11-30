jest.mock('../../infrastructure/storage/storage.service.js', () => ({ StorageService: class StorageService {} }));
jest.mock('./mcp-auth.service.js', () => ({ McpAuthService: class McpAuthService {} }));
jest.mock('./mcp-oauth.service.js', () => ({ McpOauthService: class McpOauthService {} }));
jest.mock('./mcp-protocol.service.js', () => ({ McpProtocolService: class McpProtocolService {} }));
jest.mock('./mcp-buylead.executor.js', () => ({ McpBuyLeadExecutor: class McpBuyLeadExecutor {} }));
jest.mock('../vendors/capture-agent-chat.service.js', () => ({ CaptureAgentChatService: class CaptureAgentChatService {} }));

import { HttpException } from '@nestjs/common';
import { McpController } from './mcp.controller.js';

function setup(actor: Record<string, unknown> | null, chat: jest.Mock = jest.fn(async () => ({ kind: 'reply', text: 'Hello', usage: { today: 1, perDay: 300 } }))) {
  const sent: { code?: number; body?: unknown; headers: Record<string, string> } = { headers: {} };
  const reply = {
    code(c: number) {
      sent.code = c;
      return reply;
    },
    header(k: string, v: string) {
      sent.headers[k] = v;
      return reply;
    },
    send(b: unknown) {
      sent.body = b;
      return reply;
    },
  };
  const controller = new McpController(
    { authenticate: async () => actor } as never,
    {} as never,
    { publicUrls: () => ({ resourceMetadataUrl: 'https://app.example/.well-known/oauth-protected-resource' }) } as never,
    {} as never,
    {} as never,
    { chat } as never,
  );
  const call = (body: unknown) => controller.captureAgentChat({ hostname: 'app.example' } as never, reply as never, body, { authorization: 'Bearer t' });
  return { call, sent, chat };
}

const capture = { organizationId: 'org', userId: 'user', role: 'manager', clientType: 'capture', scopes: ['leads.write'] };

describe('POST /api/mcp/capture/agent/chat', () => {
  it('401 without a valid token', async () => {
    const { call, sent, chat } = setup(null);
    await call({ message: 'hi' });
    expect(sent.code).toBe(401);
    expect(chat).not.toHaveBeenCalled();
  });

  it('403 for any connection that is not the Capture extension', async () => {
    const { call, sent, chat } = setup({ ...capture, clientType: 'claude', scopes: ['*'] });
    await call({ message: 'hi' });
    expect(sent.code).toBe(403);
    expect(sent.body).toEqual({ error: { message: 'Only the Leadhood Capture extension can use this chat.' } });
    expect(chat).not.toHaveBeenCalled();
  });

  it('200 with the answer; the role and organization come from the sign-in, not the body', async () => {
    const { call, sent, chat } = setup(capture);
    const body = { message: 'hi', state: { role: 'owner' }, organizationId: 'other-org' };
    await call(body);
    expect(sent.code).toBe(200);
    expect(sent.body).toEqual({ kind: 'reply', text: 'Hello', usage: { today: 1, perDay: 300 } });
    expect(chat).toHaveBeenCalledWith({ organizationId: 'org', userId: 'user', role: 'manager' }, body);
  });

  it('429 carries the plain limit message; other failures never show their error text', async () => {
    const limited = setup(capture, jest.fn(async () => {
      throw new HttpException('Too many messages in a minute. Wait a moment, or use the buttons.', 429);
    }));
    await limited.call({ message: 'hi' });
    expect(limited.sent.code).toBe(429);
    expect(limited.sent.body).toEqual({ error: { message: 'Too many messages in a minute. Wait a moment, or use the buttons.' } });

    const broken = setup(capture, jest.fn(async () => {
      throw new Error('relation "capture_runs" does not exist');
    }));
    await broken.call({ message: 'hi' });
    expect(broken.sent.code).toBe(500);
    expect(JSON.stringify(broken.sent.body)).not.toContain('capture_runs');
  });
});
