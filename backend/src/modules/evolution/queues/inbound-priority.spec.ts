import {
  isIgnorableBullJobIdError,
  mediaIngestJobPriority,
  messageJobPriority,
  safeBullJobId,
  webhookJobPriority,
} from './inbound-priority.js';

describe('inbound-priority', () => {
  it('prioritizes message upserts over ack/connection events', () => {
    expect(webhookJobPriority('messages.upsert')).toBeLessThan(
      webhookJobPriority('messages.update'),
    );
    expect(webhookJobPriority('MESSAGES_UPSERT')).toBeLessThan(
      webhookJobPriority('CONNECTION_UPDATE'),
    );
  });

  it('prioritizes inbound images over agent phone echoes', () => {
    expect(messageJobPriority({ fromMe: false, type: 'image' })).toBeLessThan(
      messageJobPriority({ fromMe: true, type: 'text' }),
    );
    expect(messageJobPriority({ fromMe: false, type: 'text' })).toBeLessThan(
      messageJobPriority({ fromMe: true, type: 'text' }),
    );
  });

  it('prioritizes image ingest over other media', () => {
    expect(mediaIngestJobPriority('image')).toBeLessThan(
      mediaIngestJobPriority('video'),
    );
  });

  it('strips colons from BullMQ job ids', () => {
    expect(safeBullJobId('evo', 'a1b2-c3')).toBe('evo-a1b2-c3');
    expect(
      safeBullJobId('msg', 'org-1', 'true_123@s.whatsapp.net_ABC:1'),
    ).toBe('msg-org-1-true_123@s.whatsapp.net_ABC-1');
    expect(isIgnorableBullJobIdError(new Error('Custom Id cannot contain :'))).toBe(
      true,
    );
    expect(isIgnorableBullJobIdError(new Error('Job already exists'))).toBe(
      true,
    );
    expect(isIgnorableBullJobIdError(new Error('connection refused'))).toBe(
      false,
    );
  });
});
