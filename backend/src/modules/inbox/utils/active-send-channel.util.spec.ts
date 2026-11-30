import {
  isFailedDelivery,
  pickActiveSendInstance,
  resolveChannelFromInstance,
} from './active-send-channel.util.js';

describe('active-send-channel', () => {
  const instanceMap = {
    wa_priyanka: { channel: 'whatsapp', name: 'Priyanka' },
    ig_page: { channel: 'instagram', name: 'Instagram' },
    fb_page: { channel: 'messenger', name: 'Messenger' },
  };

  it('treats missing deliveryStatus as not failed', () => {
    expect(isFailedDelivery({ providerInstanceId: 'wa_priyanka' })).toBe(false);
    expect(
      isFailedDelivery({
        providerInstanceId: 'ig_page',
        deliveryStatus: 'failed',
      }),
    ).toBe(true);
  });

  it('lets a WhatsApp send win over later failed Instagram dumps', () => {
    const picked = pickActiveSendInstance(
      [
        {
          createdAt: '2026-09-05T11:56:13Z',
          metadata: {
            channel: 'whatsapp',
            providerInstanceId: 'wa_priyanka',
          },
        },
        {
          createdAt: '2026-09-05T11:57:01Z',
          metadata: {
            channel: 'instagram',
            providerInstanceId: 'ig_page',
            deliveryStatus: 'failed',
          },
        },
      ],
      instanceMap,
    );
    expect(picked).toEqual({
      lastInstanceId: 'wa_priyanka',
      channel: 'whatsapp',
      channelName: 'Priyanka',
    });
  });

  it('keeps Instagram when that is the latest successful send', () => {
    const picked = pickActiveSendInstance(
      [
        {
          createdAt: '2026-08-23T10:01:15Z',
          metadata: { channel: 'instagram', providerInstanceId: 'ig_page' },
        },
      ],
      instanceMap,
    );
    expect(picked.channel).toBe('instagram');
    expect(picked.lastInstanceId).toBe('ig_page');
  });

  it('falls back to last instance when every send failed', () => {
    const picked = pickActiveSendInstance(
      [
        {
          createdAt: '2026-09-05T11:25:00Z',
          metadata: {
            channel: 'instagram',
            providerInstanceId: 'ig_page',
            deliveryStatus: 'failed',
          },
        },
      ],
      instanceMap,
    );
    expect(picked.channel).toBe('instagram');
    expect(picked.lastInstanceId).toBe('ig_page');
  });

  it('resolveChannelFromInstance uses the instance map', () => {
    expect(
      resolveChannelFromInstance(instanceMap, 'fb_page', {
        channel: 'instagram',
      }),
    ).toEqual({
      lastInstanceId: 'fb_page',
      channel: 'messenger',
      channelName: 'Messenger',
    });
  });
});
