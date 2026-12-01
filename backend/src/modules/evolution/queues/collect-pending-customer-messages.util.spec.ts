import {
  collectCustomerMessagesAfter,
  collectPendingCustomerMessages,
} from './collect-pending-customer-messages.util.js';

describe('collectPendingCustomerMessages', () => {
  it('skips a system merge note sitting on top of the last customer message', () => {
    const burst = collectPendingCustomerMessages([
      {
        senderType: 'system',
        isInternal: true,
        content: 'Merged messenger conversation',
      },
      { senderType: 'customer', isInternal: false, content: 'HELLO' },
      { senderType: 'user', isInternal: false, content: 'Someone will call' },
    ]);
    expect(burst.map((m) => m.content)).toEqual(['HELLO']);
  });

  it('stops at a real agent reply', () => {
    const burst = collectPendingCustomerMessages([
      { senderType: 'customer', isInternal: false, content: 'Size?' },
      { senderType: 'user', isInternal: false, content: '4x8' },
      { senderType: 'customer', isInternal: false, content: 'ok' },
    ]);
    expect(burst.map((m) => m.content)).toEqual(['Size?']);
  });
});

describe('collectCustomerMessagesAfter', () => {
  const readUntil = new Date('2026-11-04T10:00:00Z');
  const at = (s: number) => new Date(readUntil.getTime() + s * 1000);
  const aiReply = { senderType: 'user', metadata: { sentBy: 'system_agent' }, content: 'stale reply', createdAt: at(30) };

  // Cap path: our stale reply (now()) sits on top of "4th message" (provider timestamp, earlier).
  it('reads customer messages under our own AI reply, oldest last as rows come newest first', () => {
    const rows = [
      aiReply,
      { senderType: 'customer', metadata: {}, content: '40ft container', createdAt: at(20) },
      { senderType: 'customer', metadata: {}, content: 'Black galaxy', createdAt: at(5) },
      { senderType: 'customer', metadata: {}, content: 'FOB price?', createdAt: readUntil },
    ];
    expect(collectPendingCustomerMessages(rows)).toEqual([]);
    expect(collectCustomerMessagesAfter(rows, readUntil).map((m) => m.content)).toEqual([
      '40ft container',
      'Black galaxy',
    ]);
  });

  it('is empty when a person or a template answered after them', () => {
    const human = { senderType: 'user', metadata: { sentBy: 'u1' }, content: 'call you', createdAt: at(40) };
    const template = { senderType: 'user', metadata: { sentBy: 'system', templateName: 't' }, content: 'tpl', createdAt: at(40) };
    const msg = { senderType: 'customer', metadata: {}, content: 'x', createdAt: at(20) };
    expect(collectCustomerMessagesAfter([human, aiReply, msg], readUntil)).toEqual([]);
    expect(collectCustomerMessagesAfter([template, aiReply, msg], readUntil)).toEqual([]);
  });

  it('leaves out auto-reply / closed-deal-held rows and internal notes', () => {
    const rows = [
      { senderType: 'customer', metadata: { isAutoReply: true }, content: 'Thanks for contacting us', createdAt: at(35) },
      { senderType: 'user', isInternal: true, metadata: {}, content: 'note', createdAt: at(33) },
      aiReply,
      { senderType: 'customer', metadata: { closedDealGuard: { action: 'hold' } }, content: 'gm', createdAt: at(25) },
      { senderType: 'customer', metadata: {}, content: 'real', createdAt: at(20) },
    ];
    expect(collectCustomerMessagesAfter(rows, readUntil).map((m) => m.content)).toEqual(['real']);
  });

  it('is empty when nothing is newer than what the turn read', () => {
    const rows = [aiReply, { senderType: 'customer', metadata: {}, content: 'old', createdAt: readUntil }];
    expect(collectCustomerMessagesAfter(rows, readUntil)).toEqual([]);
  });
});
