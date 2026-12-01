import { echoCompareText, isEchoOfCrmMessage } from './outbound-echo-match.util.js';
import { AI_FOOTER_WHATSAPP } from './ai-footer.util.js';

describe('isEchoOfCrmMessage', () => {
  it('matches plain text exactly', () => {
    expect(isEchoOfCrmMessage('Hello ji', 'Hello ji')).toBe(true);
  });

  it('matches the JSON message body', () => {
    expect(isEchoOfCrmMessage(JSON.stringify({ message: 'Parag, see this' }), 'Parag, see this')).toBe(true);
  });

  it('matches when the echo carries the AI footer', () => {
    const crm = JSON.stringify({ message: 'Parag, see this' });
    expect(isEchoOfCrmMessage(crm, `Parag, see this\n\n${AI_FOOTER_WHATSAPP}`)).toBe(true);
  });

  it('matches markdown sent as WhatsApp formatting', () => {
    expect(isEchoOfCrmMessage('Price: **INR 60** / sqft', 'Price: *INR 60* / sqft')).toBe(true);
  });

  it('matches with different spaces and line endings', () => {
    expect(isEchoOfCrmMessage('Size: 125"  x 75"\r\nFinish: Polished ', 'Size: 125" x 75"\nFinish: Polished')).toBe(true);
  });

  it('matches photo captions and empty photo echoes', () => {
    const crm = JSON.stringify({ message: 'Lot', images: [{ key: 'products/a.jpg', caption: 'Agora Beige (Block 486)' }] });
    expect(isEchoOfCrmMessage(crm, 'Agora Beige (Block 486)')).toBe(true);
    expect(isEchoOfCrmMessage(crm, '[Image]')).toBe(true);
    expect(isEchoOfCrmMessage(crm, '')).toBe(true);
  });

  it('matches documents by file name or caption', () => {
    const crm = JSON.stringify({ documents: [{ key: 'docs/pi.pdf', fileName: 'PI-12.pdf' }] });
    expect(isEchoOfCrmMessage(crm, 'PI-12.pdf')).toBe(true);
    expect(isEchoOfCrmMessage(crm, '[Document]')).toBe(true);
  });

  it('does not match a different message', () => {
    expect(isEchoOfCrmMessage('Hello ji', 'Hello ji, rate kya hai?')).toBe(false);
    expect(isEchoOfCrmMessage(JSON.stringify({ message: 'A' }), 'B')).toBe(false);
    expect(isEchoOfCrmMessage('Hello', '')).toBe(false);
  });

  it('evens out text for comparing', () => {
    expect(echoCompareText(' a  b \n c ')).toBe('a b\nc');
  });
});
