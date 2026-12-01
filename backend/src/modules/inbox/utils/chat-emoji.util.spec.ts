import {
  contentContainsChatEmoji,
  sanitizeOutboundChatContent,
  stripChatEmojis,
  stripChatEmojisFromOutboundContent,
} from './chat-emoji.util.js';

describe('chat-emoji.util', () => {
  it('detects smileys in the default follow-up nudge', () => {
    expect(
      contentContainsChatEmoji(
        'Hi! Just checking in — did you have any questions I can help with? 😊',
      ),
    ).toBe(true);
  });

  it('strips smileys so automated sends can proceed', () => {
    expect(
      stripChatEmojis(
        'Hi! Just checking in — did you have any questions I can help with? 😊',
      ),
    ).toBe('Hi! Just checking in — did you have any questions I can help with? ');
  });

  it('strips every emoji including leftover variation selectors', () => {
    const withVs = 'Hi 😊\uFE0F also ✨ and more 😊';
    const stripped = stripChatEmojis(withVs);
    expect(contentContainsChatEmoji(stripped)).toBe(false);
    expect(stripped).toContain('Hi');
    expect(stripped).toContain('also');
  });

  it('strips emojis inside follow-up JSON payloads and captions', () => {
    const payload = JSON.stringify({
      message: 'Checking in 😊',
      images: [{ url: 'https://x/a.jpg', caption: 'Breccia ✨' }],
    });
    const stripped = stripChatEmojisFromOutboundContent(payload);
    expect(contentContainsChatEmoji(stripped)).toBe(false);
    const parsed = JSON.parse(stripped);
    expect(parsed.message).toContain('Checking in');
    expect(parsed.images[0].caption).toBe('Breccia ');
  });

  it('strips the location pin so canned location text can still send', () => {
    const raw =
      '📍 Shared location — please confirm your preferred delivery address.';
    const stripped = sanitizeOutboundChatContent(raw);
    expect(contentContainsChatEmoji(stripped)).toBe(false);
    expect(stripped).toBe(
      'Shared location — please confirm your preferred delivery address.',
    );
  });
});
