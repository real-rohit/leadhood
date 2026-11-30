import {
  parseOutboundMessageContent,
  isUnsafeOutboundCustomerText,
} from './parse-outbound-content.util.js';

describe('parseOutboundMessageContent', () => {
  it('parses clean outbound JSON', () => {
    const raw = JSON.stringify({
      message: 'Hello',
      images: [{ url: 'https://x/a.jpg' }],
      documents: [],
    });
    const result = parseOutboundMessageContent(raw);
    expect(result.isJsonPayload).toBe(true);
    expect(result.parsedPayload?.message).toBe('Hello');
    expect(result.parsedPayload?.images).toHaveLength(1);
  });

  it('repairs invalid \\\' escapes and strips nested message JSON', () => {
    const raw =
      '{"message":"Hi there\\n{\\"message\\":\\"Hi there","images":[{"url":"https://x/a.jpg"}],"documents":[]}';
    const result = parseOutboundMessageContent(raw);
    expect(result.isJsonPayload).toBe(true);
    expect(result.parsedPayload?.message).toBe('Hi there');
    expect(result.parsedPayload?.message).not.toContain('{"message"');
    expect(result.parsedPayload?.images).toHaveLength(1);
  });

  it('returns plain for non-JSON', () => {
    const result = parseOutboundMessageContent('Just text');
    expect(result.isJsonPayload).toBe(false);
  });
});

describe('isUnsafeOutboundCustomerText', () => {
  it('blocks media placeholders and email-only bodies', () => {
    expect(isUnsafeOutboundCustomerText('[Image]')).toBe(true);
    expect(isUnsafeOutboundCustomerText('palak@gmail.com')).toBe(true);
    expect(isUnsafeOutboundCustomerText('  ')).toBe(true);
    expect(
      isUnsafeOutboundCustomerText(
        'Hello, sharing one granite option for you',
      ),
    ).toBe(false);
  });
});
