import {
  AI_FOOTER_PLAIN,
  AI_FOOTER_WHATSAPP,
  aiFooterFor,
  stripAiFooter,
  withAiFooter,
} from './ai-footer.util.js';

describe('ai footer', () => {
  it('uses WhatsApp formatting only on WhatsApp', () => {
    expect(aiFooterFor('whatsapp')).toBe(AI_FOOTER_WHATSAPP);
    expect(aiFooterFor(undefined)).toBe(AI_FOOTER_WHATSAPP);
    expect(aiFooterFor('instagram')).toBe(AI_FOOTER_PLAIN);
    expect(aiFooterFor('messenger')).toBe(AI_FOOTER_PLAIN);
    expect(aiFooterFor('email')).toBe(AI_FOOTER_PLAIN);
  });

  it('adds the footer under the text once', () => {
    const out = withAiFooter('Hello ji  \n', AI_FOOTER_WHATSAPP);
    expect(out).toBe(`Hello ji\n\n${AI_FOOTER_WHATSAPP}`);
    expect(withAiFooter(out, AI_FOOTER_WHATSAPP)).toBe(out);
  });

  it('leaves empty text and an empty footer alone', () => {
    expect(withAiFooter('', AI_FOOTER_WHATSAPP)).toBe('');
    expect(withAiFooter(undefined, AI_FOOTER_WHATSAPP)).toBe('');
    expect(withAiFooter('Hi', '')).toBe('Hi');
  });

  it('strips the footer back off', () => {
    expect(stripAiFooter(withAiFooter('Hi', AI_FOOTER_WHATSAPP))).toBe('Hi');
    expect(stripAiFooter(withAiFooter('Hi', AI_FOOTER_PLAIN))).toBe('Hi');
    expect(stripAiFooter('Hi')).toBe('Hi');
  });

  it('says ventaiq.ai and still strips the old ventaiq.si footer', () => {
    expect(AI_FOOTER_WHATSAPP).toContain('ventaiq.ai');
    expect(stripAiFooter('Hi\n\n────────────\n_powered by *ventaiq.si*_')).toBe('Hi');
    expect(stripAiFooter('Hi\n\n────────────\npowered by ventaiq.si')).toBe('Hi');
  });
});
