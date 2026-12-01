import {
  customerMessageKind,
  customerMessageText,
  customerReplyInlineDelivery,
} from './assistant-events';

describe('assistant events helpers', () => {
  it('customerMessageKind maps media types', () => {
    expect(customerMessageKind(null)).toBe('text');
    expect(customerMessageKind('')).toBe('text');
    expect(customerMessageKind('IMAGE')).toBe('photo');
    expect(customerMessageKind('ptt')).toBe('audio');
    expect(customerMessageKind('audio')).toBe('audio');
    expect(customerMessageKind('video')).toBe('video');
    expect(customerMessageKind('document')).toBe('document');
    expect(customerMessageKind('location')).toBe('other');
  });

  it('customerMessageText prefers the text, then the transcript, and caps the length', () => {
    expect(customerMessageText('  Rate kya hai?  ', 'x')).toBe('Rate kya hai?');
    expect(customerMessageText('', 'send photos')).toBe('[voice note] send photos');
    expect(customerMessageText(null, null)).toBeNull();
    expect(customerMessageText('a'.repeat(2500), null)).toHaveLength(2000);
  });

  it('agent on → bell, push, org event, ping and reminders all stay; the assistant nudge is the assignee toast', () => {
    expect(customerReplyInlineDelivery(true)).toEqual({ inAppToast: true, inAppNotification: true, whatsappPing: true, reminders: true, assistantNudgesAssignee: true });
  });

  it('agent off → the inline path is unchanged (toast + bell + ping + reminders)', () => {
    expect(customerReplyInlineDelivery(false)).toEqual({ inAppToast: true, inAppNotification: true, whatsappPing: true, reminders: true, assistantNudgesAssignee: false });
  });
});
