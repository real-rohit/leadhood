import {
  deliveryStatusRank,
  extractEvolutionUpdateFields,
  extractProviderMessageId,
  mapDoubletickStatus,
  mapEvolutionAck,
  shouldApplyDeliveryStatus,
} from './message-delivery-status.util.js';

describe('message-delivery-status.util', () => {
  it('maps DoubleTick statuses', () => {
    expect(mapDoubletickStatus('SENT')).toBe('sent');
    expect(mapDoubletickStatus('delivered')).toBe('delivered');
    expect(mapDoubletickStatus('READ')).toBe('read');
    expect(mapDoubletickStatus('FAILED')).toBe('failed');
    expect(mapDoubletickStatus('unknown')).toBeNull();
  });

  it('maps Evolution ack levels', () => {
    expect(mapEvolutionAck(0)).toBe('failed');
    expect(mapEvolutionAck(1)).toBe('pending');
    expect(mapEvolutionAck(2)).toBe('sent');
    expect(mapEvolutionAck(3)).toBe('delivered');
    expect(mapEvolutionAck(4)).toBe('read');
    expect(mapEvolutionAck(5)).toBe('read');
  });

  it('only upgrades delivery status', () => {
    expect(shouldApplyDeliveryStatus('pending', 'sent')).toBe(true);
    expect(shouldApplyDeliveryStatus('delivered', 'sent')).toBe(false);
    expect(shouldApplyDeliveryStatus('read', 'delivered')).toBe(false);
    expect(shouldApplyDeliveryStatus('sent', 'failed')).toBe(false);
    expect(shouldApplyDeliveryStatus('pending', 'failed')).toBe(true);
    expect(shouldApplyDeliveryStatus('delivered', 'failed')).toBe(false);
    expect(deliveryStatusRank('read')).toBeGreaterThan(
      deliveryStatusRank('sent'),
    );
  });

  it('extracts provider message ids from common shapes', () => {
    expect(extractProviderMessageId({ key: { id: 'ev1' } })).toBe('ev1');
    expect(extractProviderMessageId({ messageId: 'dt1' })).toBe('dt1');
    expect(extractProviderMessageId({ message_id: 'ig1' })).toBe('ig1');
    expect(extractProviderMessageId({ messages: [{ messageId: 'dt2' }] })).toBe(
      'dt2',
    );
    expect(extractProviderMessageId({ skipped: true })).toBeNull();
  });

  it('reads the WhatsApp id from Evolution v2 MESSAGES_UPDATE (keyId, not Evolution messageId)', () => {
    const v2 = {
      event: 'messages.update',
      data: {
        messageId: 'cmhxyz0001evolutionrow',
        keyId: '3EB09C6309A2C95E4EFDAD',
        remoteJid: '919999999999@s.whatsapp.net',
        fromMe: true,
        status: 'DELIVERY_ACK',
        instanceId: 'fbedadbe-3ed8-4597-af40-be1688b1998f',
      },
    };
    const out = extractEvolutionUpdateFields(v2);
    expect(out.providerMessageId).toBe('3EB09C6309A2C95E4EFDAD');
    expect(mapEvolutionAck(out.ack)).toBe('delivered');
    expect(mapEvolutionAck(extractEvolutionUpdateFields({ data: { ...v2.data, status: 'READ' } }).ack)).toBe('read');
  });

  it('still reads v1 updates (key.id) and plain messageId shapes', () => {
    expect(
      extractEvolutionUpdateFields({ data: { key: { id: 'ABC' }, update: { status: 3 } } }),
    ).toMatchObject({ providerMessageId: 'ABC', ack: 3 });
    expect(extractEvolutionUpdateFields({ data: { messageId: 'M1', status: 2 } }).providerMessageId).toBe('M1');
  });
});
