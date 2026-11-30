import { MessageDeliveryStatusService } from './message-delivery-status.service.js';
import { mirrorMatchText } from './outbound-template-inbox-mirror.service.js';

function makeService(existing: any) {
  const updates: any[] = [];
  const db = {
    db: {
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [existing] }) }),
      }),
      update: () => ({
        set: (v: any) => {
          updates.push(v);
          return {
            where: () => ({
              returning: async () => [{ ...existing, ...v }],
            }),
          };
        },
      }),
    },
  };
  const svc = new MessageDeliveryStatusService(
    db as any,
    { emitConversationEvent: jest.fn() } as any,
    { hydrateMessageForClient: (m: any) => m } as any,
  );
  return { svc, updates };
}

describe('MessageDeliveryStatusService – photo sent after the text', () => {
  it('keeps the photo provider id when the message is already delivered', async () => {
    const existing = {
      id: 'm1',
      organizationId: 'o1',
      conversationId: 'c1',
      metadata: {
        providerMessageId: 'text-id',
        messageId: 'text-id',
        providerMessageIds: ['text-id'],
        deliveryStatus: 'delivered',
      },
    };
    const { svc, updates } = makeService(existing);
    await svc.updateByMessageId({
      messageId: 'm1',
      organizationId: 'o1',
      status: 'sent',
      providerMessageId: 'photo-id',
    });
    expect(updates).toHaveLength(1);
    expect(updates[0].metadata.providerMessageIds).toEqual(['text-id', 'photo-id']);
    expect(updates[0].metadata.providerMessageId).toBe('text-id');
    expect(updates[0].metadata.deliveryStatus).toBe('delivered');
  });

  it('does nothing when the id is already known', async () => {
    const existing = {
      id: 'm1',
      organizationId: 'o1',
      conversationId: 'c1',
      metadata: {
        providerMessageId: 'text-id',
        providerMessageIds: ['text-id', 'photo-id'],
        deliveryStatus: 'delivered',
      },
    };
    const { svc, updates } = makeService(existing);
    await svc.updateByMessageId({
      messageId: 'm1',
      organizationId: 'o1',
      status: 'sent',
      providerMessageId: 'photo-id',
    });
    expect(updates).toHaveLength(0);
  });
});

describe('mirrorMatchText', () => {
  it('matches a DoubleTick photo caption with our own message JSON', () => {
    const mirrored =
      'Spain White (Alaska Granite - Block 10/1039)\n\n────────────\n_powered by *ventaiq.ai*_';
    const ours = JSON.stringify({
      message: 'Chandrakant ji, flooring ke liye ...',
      images: [{ key: 'k', caption: 'Spain White (Alaska Granite - Block 10/1039)' }],
    });
    expect(mirrorMatchText(ours, true)).toContain(mirrorMatchText(mirrored));
  });

  it('never matches placeholders or very short text', () => {
    expect(mirrorMatchText('[Image]')).toBe('');
    expect(mirrorMatchText('ok')).toBe('');
  });
});
