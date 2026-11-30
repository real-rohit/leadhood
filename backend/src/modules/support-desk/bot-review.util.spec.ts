import { botReviewAllowed, botReviewReasons, chatLinks, customerLabel, customerMediaOf, onDemandDate, replyTextOf, reviewRefLine } from './bot-review.util.js';
import { resolveSupportDeskSettings } from './support-desk.util.js';
import { clipHistoryText, openRequestsText, supportSystemPrompt } from './support-agent.service.js';

describe('bot review feed', () => {
  it('picks complaints, new chats, photos and rates', () => {
    expect(botReviewReasons({ customerText: 'ye galat photo hai', replyText: 'ok', photoCount: 0, firstAiReply: false })).toEqual(['complaint']);
    expect(botReviewReasons({ customerText: 'hi', replyText: 'Namaste!', photoCount: 0, firstAiReply: true })).toEqual(['new_chat']);
    expect(botReviewReasons({ customerText: 'white marble', replyText: 'Spain White ₹125/sqft', photoCount: 2, firstAiReply: false })).toEqual(['photos', 'rate']);
    expect(botReviewReasons({ customerText: 'ok', replyText: 'Theek hai ji', photoCount: 0, firstAiReply: false })).toEqual([]);
  });

  it('throttles per chat and per hour, complaints get through', () => {
    expect(botReviewAllowed({ reasons: [], postedThisHour: 0, chatPostedRecently: false })).toBe(false);
    // The bot's first photos in a chat that already got its "new customer" card still get a card.
    expect(botReviewAllowed({ reasons: ['photos'], postedThisHour: 0, chatPostedRecently: true })).toBe(true);
    expect(botReviewAllowed({ reasons: ['photos'], postedThisHour: 0, chatPostedRecently: true, chatPhotosPostedRecently: true })).toBe(false);
    expect(botReviewAllowed({ reasons: ['rate'], postedThisHour: 0, chatPostedRecently: true })).toBe(false);
    expect(botReviewAllowed({ reasons: ['photos'], postedThisHour: 10, chatPostedRecently: true })).toBe(false);
    expect(botReviewAllowed({ reasons: ['complaint'], postedThisHour: 0, chatPostedRecently: true })).toBe(true);
    expect(botReviewAllowed({ reasons: ['rate'], postedThisHour: 10, chatPostedRecently: false })).toBe(false);
    expect(botReviewAllowed({ reasons: ['complaint'], postedThisHour: 15, chatPostedRecently: false })).toBe(true);
  });

  it('reads JSON reply content and masks the phone', () => {
    expect(replyTextOf('{"message":"Hello ji"}')).toBe('Hello ji');
    expect(replyTextOf('plain')).toBe('plain');
    expect(customerLabel('Ishaq Ahmed', '919812343210')).toBe('Ishaq Ahmed +919812343210');
    expect(customerLabel(null, '2695664714149750', 'instagram')).toBe('Instagram customer');
    expect(customerLabel('Ravi', '2695664714149750', 'instagram')).toBe('Ravi (Instagram)');
    expect(customerMediaOf({ mediaType: 'video', storageKey: 'inbound/a.mp4', mimeType: 'video/mp4' })).toEqual({ kind: 'video', storageKey: 'inbound/a.mp4', mimeType: 'video/mp4' });
    expect(customerMediaOf({ mediaType: 'video' })?.storageKey).toBeNull();
    expect(customerMediaOf({ mediaType: 'audio' })).toBeNull();
    expect(customerLabel(null, null)).toBe('Customer');
  });

  it('links the card to the chat in the Inbox and on WhatsApp', () => {
    expect(chatLinks({ appUrl: 'https://app.stonexpert.in/', conversationId: 'c1', phone: '919340397207' })).toEqual({
      chat: 'https://app.stonexpert.in/dashboard/inbox?conversation=c1',
      wa: 'https://wa.me/919340397207',
    });
    expect(chatLinks({ appUrl: 'https://ventaiq.ai', conversationId: 'c2', phone: '2695664714149750', channel: 'instagram' }).wa).toBeNull();
    expect(chatLinks({ appUrl: 'https://ventaiq.ai', conversationId: 'c3', phone: null }).wa).toBeNull();
  });

  it('names the chat organization so web and app switch to it first', () => {
    expect(chatLinks({ appUrl: 'https://app.ventaiq.ai', conversationId: 'c1', phone: null, organizationId: 'org-1' }).chat).toBe(
      'https://app.ventaiq.ai/dashboard/inbox?conversation=c1&org=org-1',
    );
  });

  it('tells the support AI which reply a correction is about', () => {
    const line = reviewRefLine({ tenantOrgId: 'o', conversationId: 'c1', messageId: 'm1', customer: 'A', customerText: 'white?', reply: 'Pyramid', photos: ['Pyramid'] });
    expect(line).toContain('conversationId c1');
    expect(line).toContain('AI messageId m1');
  });

  it('keeps botReviewGroupIds in the support desk settings', () => {
    const id = '12327f26-65b4-4bc7-85ac-a8b61e8c72ef';
    expect(resolveSupportDeskSettings({ botReviewGroupIds: [id, id, 'bad'] }).botReviewGroupIds).toEqual([id]);
    expect(resolveSupportDeskSettings({}).botReviewGroupIds).toEqual([]);
  });

  it('prompt: corrections become rule reviews; only owners approve', () => {
    const owner = supportSystemPrompt({ tenant: 'Stone eXpert', asker: 'Ankit (owner)', canChange: true, canApproveRules: true });
    expect(owner).toContain('never edit AI rules directly');
    expect(owner).toContain('decide_rule_change {reviewId, decision: apply}');
    expect(owner).toContain('scoped to the situation');
    expect(owner).toContain('Never create a rule proposal for it');
    const agent = supportSystemPrompt({ tenant: 'Stone eXpert', asker: 'X (agent)', canChange: true });
    expect(agent).toContain('Only an owner or admin');
    expect(agent).not.toContain('decide_rule_change {reviewId');
  });

  it('prompt: works like FixBot (investigate, rules, why, fix) and resolves clashes itself', () => {
    const p = supportSystemPrompt({ tenant: 'Stone eXpert', asker: 'Ankit (owner)', canChange: true, canApproveRules: true });
    expect(p).toContain('get_ai_decision_trace');
    expect(p).toContain('Why it did not work');
    expect(p).toContain('A clash is NOT a reason to stop or to ask');
    expect(p).toContain('never a menu of options');
    expect(p).toContain('never say you cannot');
  });
  it('prompt: explains why an existing rule was not followed and whether a rule should change', () => {
    const p = supportSystemPrompt({ tenant: 'Stone eXpert', asker: 'Ankit (owner)', canChange: true, canApproveRules: true });
    expect(p).toContain('find out exactly why it was not followed');
    expect(p).toContain('list_ai_mistakes');
    expect(p).toContain('Rule change needed?');
    expect(p).toContain('never a second rule that repeats the first');
  });
  it('on-demand cards: Indian day for today / yesterday / a date', () => {
    const now = new Date('2026-11-21T20:00:00Z'); // 22 Nov 01:30 IST
    expect(onDemandDate(undefined, now)).toBe('2026-11-22');
    expect(onDemandDate('Today', now)).toBe('2026-11-22');
    expect(onDemandDate('yesterday', now)).toBe('2026-11-21');
    expect(onDemandDate('2026-11-20', now)).toBe('2026-11-20');
    expect(onDemandDate('2026-11-23', now)).toBeNull();
    expect(onDemandDate('2026-09-01', now)).toBeNull();
    expect(onDemandDate('22/11/2026', now)).toBeNull();
  });

  it('prompt: owners can ask for review cards on demand', () => {
    expect(supportSystemPrompt({ tenant: 'Stone eXpert', asker: 'Ankit (owner)', canChange: true })).toContain('send_bot_review_cards');
  });

  it('history keeps the end of a long bot reply (its question) and lists open requests', () => {
    const long = `${'Problem details. '.repeat(80)}Haan bolein to main handoff band kar dunga.`;
    const clipped = clipHistoryText(long, 1600);
    expect(clipped.length).toBeLessThanOrEqual(1600);
    expect(clipped).toContain('Haan bolein to main handoff band kar dunga.');
    expect(clipHistoryText('short  text', 600)).toBe('short text');
    expect(openRequestsText([])).toBe('');
    const line = openRequestsText([{ id: '4fcd188f-a1c9-470c-8fdc-7e2724e74a19', title: 'Loop pause alert', status: 'awaiting_approval' }]);
    expect(line).toContain('ref 4fcd188f: Loop pause alert (awaiting approval)');
    expect(line).toContain('do not escalate these again');
    const p = supportSystemPrompt({ tenant: 'Leadhood', asker: 'Palak (owner)', canChange: true, canApproveRules: true });
    expect(p).toContain('answers YOUR last message');
    expect(p).toContain('never call escalate_to_engineering for them again');
  });
});
