import {
  cleanCommentReplyDraft,
  commentReplySystemPrompt,
  commentReplyUserPrompt,
  fallbackWhatsappOpener,
  whatsappOpenerUserPrompt,
} from './comment-ai-reply.util.js';
import { commentCaptureSettings } from './social-comments.service.js';

describe('comment AI reply prompts', () => {
  const business = { agentName: 'Palak', companyName: 'Stone Expert', industry: 'Marble' };

  it('speaks as the agent of the company and asks for WhatsApp only when no phone was given', () => {
    const system = commentReplySystemPrompt(business);
    expect(system).toContain('You are Palak from Stone Expert.');
    expect(system).toContain('asking for their WhatsApp number');
    expect(commentReplyUserPrompt({ channel: 'instagram', authorName: 'asha', commentText: 'price?', hasPhone: true }))
      .toContain('Phone number in the comment: yes');
  });

  it('skips emojis by default, but thanks them publicly (no DM) when every comment gets a reply', () => {
    expect(commentReplySystemPrompt(business)).toContain('reply=false for spam, praise only');
    const everyone = commentReplySystemPrompt(business, { replyToEveryone: true });
    expect(everyone).toContain('reply=true also for praise');
    expect(everyone).toContain('privateMessage is empty');
    expect(everyone).not.toContain('reply=false for spam, praise only');
  });

  it('drops the draft when the AI says no or both texts are empty, and strips quotes', () => {
    expect(cleanCommentReplyDraft({ reply: false, publicReply: 'x', privateMessage: 'y' })).toBeNull();
    expect(cleanCommentReplyDraft({ reply: true, publicReply: ' ', privateMessage: '' })).toBeNull();
    expect(cleanCommentReplyDraft({ reply: true, publicReply: '"Hi Asha, DM kiya hai"', privateMessage: 'Hello' }))
      .toEqual({ publicReply: 'Hi Asha, DM kiya hai', privateMessage: 'Hello' });
  });

  it('keeps the last chat lines for the WhatsApp opener and has a plain fallback', () => {
    const chat = Array.from({ length: 20 }, (_, i) => ({ fromCustomer: i % 2 === 0, text: `m${i}` }));
    const prompt = whatsappOpenerUserPrompt({ channel: 'messenger', customerName: 'Ravi', chat });
    expect(prompt).toContain('Facebook');
    expect(prompt).not.toContain('m7\n');
    expect(prompt).toContain('Us: m19');
    expect(
      fallbackWhatsappOpener({ customerName: 'Ravi Kumar', agentName: 'Palak', companyName: 'Stone Expert', channel: 'instagram' }),
    ).toBe('Hi Ravi, this is Palak from Stone Expert. Thanks for sharing your number on Instagram. We will continue here on WhatsApp. What are you looking for?');
  });
});

describe('commentCaptureSettings', () => {
  it('defaults to AI replies and the WhatsApp hand-off off', () => {
    const s = commentCaptureSettings(undefined);
    expect(s.autoReply).toMatchObject({ enabled: false, mode: 'ai' });
    expect(s.whatsappHandoff).toEqual({ enabled: false, instanceId: null, templateId: null });
  });

  it('keeps a saved template mode and number', () => {
    const s = commentCaptureSettings({
      autoReply: { enabled: true, mode: 'template', publicText: 'Hi' },
      whatsappHandoff: { enabled: true, instanceId: ' abc ' },
    });
    expect(s.autoReply.mode).toBe('template');
    expect(s.whatsappHandoff).toEqual({ enabled: true, instanceId: 'abc', templateId: null });
  });
});
