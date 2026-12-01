import { RealtimeGateway, type CustomSocket } from './realtime.gateway';
import { OPEN_TTL_SEC } from '../../modules/assistant/assistant-open.service';

/** `conversation:focus` (spec §3.9): the gateway writes the one Redis key rule 2 reads. */
describe('RealtimeGateway conversation:focus', () => {
  const redis = { set: jest.fn(async () => 'OK' as const), del: jest.fn(async () => 1) };
  const gateway = new RealtimeGateway({} as never, {} as never, {} as never, {} as never, redis as never);
  const socket = () =>
    ({ id: 's1', data: { user: { id: 'u1', organizationId: 'org', email: '', name: '', role: 'agent' } } }) as unknown as CustomSocket;

  beforeEach(() => {
    redis.set.mockClear();
    redis.del.mockClear();
  });

  it('a chat on screen writes assistant:open:<org>:<user> with the 90 s TTL', async () => {
    const s = socket();
    await gateway.handleConversationFocus({ conversationId: '11111111-1111-4111-8111-111111111111' }, s);
    expect(redis.set).toHaveBeenCalledWith('assistant:open:org:u1', '11111111-1111-4111-8111-111111111111', OPEN_TTL_SEC);
    expect(s.data.focusConversationId).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('null (chat left / tab hidden) deletes the key; garbage ids count as null', async () => {
    const s = socket();
    await gateway.handleConversationFocus({ conversationId: null }, s);
    expect(redis.del).toHaveBeenCalledWith('assistant:open:org:u1');
    await gateway.handleConversationFocus({ conversationId: 'not-a-uuid; DROP' }, s);
    expect(redis.set).not.toHaveBeenCalled();
    expect(redis.del).toHaveBeenCalledTimes(2);
  });

  it('an unauthenticated or action-card socket writes nothing', async () => {
    await gateway.handleConversationFocus({ conversationId: '11111111-1111-4111-8111-111111111111' }, { data: {} } as unknown as CustomSocket);
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('disconnect clears the key only for a socket that had a chat open', async () => {
    const s = socket();
    (gateway as unknown as { removePresence: () => Promise<void> }).removePresence = jest.fn(async () => undefined);
    await gateway.handleDisconnect(s);
    expect(redis.del).not.toHaveBeenCalled();
    s.data.focusConversationId = '11111111-1111-4111-8111-111111111111';
    await gateway.handleDisconnect(s);
    expect(redis.del).toHaveBeenCalledWith('assistant:open:org:u1');
  });
});
