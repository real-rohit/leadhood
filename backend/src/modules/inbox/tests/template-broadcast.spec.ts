import 'reflect-metadata';
import { InboxService } from '../inbox.service.js';

function setup(provider = 'doubletick', status = 'CONNECTED') {
  const service = Object.create(InboxService.prototype) as InboxService;
  const instance = {
    id: 'number',
    provider,
    status,
    providerInstanceId: 'provider-number',
  };
  const lead = { id: 'lead', conversationId: 'chat', phone: '919000000000' };
  const limit = jest.fn().mockResolvedValue([instance]);
  const where = jest
    .fn()
    .mockImplementation(() => ({
      limit,
      then: (resolve: any) => Promise.resolve([lead]).then(resolve),
    }));
  (service as any).databaseService = {
    db: { select: () => ({ from: () => ({ where }) }) },
  };
  // InboxService owns a Drizzle db getter; use its actual injected database field.
  Object.defineProperty(service, 'db', {
    value: { select: () => ({ from: () => ({ where }) }) },
  });
  const send = jest
    .fn()
    .mockResolvedValue({ metadata: { deliveryStatus: 'pending' } });
  service.sendMessage = send;
  return { service, send };
}
const input = {
  leadIds: ['lead'],
  content: 'Hello Dealer',
  templateName: 'stock_offer',
  whatsappInstanceId: 'number',
  templateLanguage: 'hi',
  templateBodyVars: ['Dealer'],
};
describe('DoubleTick template broadcast routing', () => {
  it('uses the selected provider and preserves template language/variables with actor scope', async () => {
    const { service, send } = setup();
    expect(await service.broadcast('org', 'user', 'manager', input)).toEqual({
      queued: 1,
      failed: [],
    });
    expect(send).toHaveBeenCalledWith(
      'org',
      'user',
      'chat',
      input.content,
      {
        broadcast: true,
        templateName: 'stock_offer',
        templateLanguage: 'hi',
        templateBodyVars: ['Dealer'],
      },
      'provider-number',
      { userId: 'user', role: 'manager' },
    );
  });
  it('refuses an Evolution or disconnected number before queueing anything', async () => {
    for (const s of [setup('evolution'), setup('doubletick', 'DISCONNECTED')]) {
      await expect(
        s.service.broadcast('org', 'user', 'manager', input),
      ).rejects.toThrow('connected DoubleTick');
      expect(s.send).not.toHaveBeenCalled();
    }
  });
  it('reports queue failure instead of claiming the lead was queued', async () => {
    const s = setup();
    s.send.mockResolvedValue({
      metadata: {
        deliveryStatus: 'failed',
        deliveryError: 'Queue unavailable',
      },
    });
    expect(await s.service.broadcast('org', 'user', 'manager', input)).toEqual({
      queued: 0,
      failed: [{ leadId: 'lead', reason: 'Queue unavailable' }],
    });
  });
});
