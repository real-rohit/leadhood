import { toPlainChatText, toWhatsAppText } from './chat-formatting.util.js';

describe('chat formatting', () => {
  const ai =
    '**5000+ sq. ft** project in **Faridabad**. See [our app](https://play.google.com/x?id=1)\n### Options\n5 * 3 = 15';
  it('turns Markdown into WhatsApp formatting', () => {
    expect(toWhatsAppText(ai)).toBe(
      '*5000+ sq. ft* project in *Faridabad*. See our app: https://play.google.com/x?id=1\n*Options*\n5 * 3 = 15',
    );
    expect(toWhatsAppText('already *bold* here')).toBe('already *bold* here');
  });
  it('strips Markdown for Instagram / Messenger', () => {
    expect(toPlainChatText(ai)).toBe(
      '5000+ sq. ft project in Faridabad. See our app: https://play.google.com/x?id=1\nOptions\n5 * 3 = 15',
    );
  });
});
