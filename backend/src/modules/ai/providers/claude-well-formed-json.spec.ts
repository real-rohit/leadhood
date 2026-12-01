import { wellFormedJson } from './claude.provider.js';

describe('wellFormedJson', () => {
  it('replaces half an emoji so the API can parse the body', () => {
    const cut = '👍 ok'.slice(0, 1); // high surrogate only
    const json = wellFormedJson({ messages: [{ content: `rate ${cut}` }] });
    expect(json).not.toMatch(/\\ud83d/i);
    expect(JSON.parse(json).messages[0].content).toBe('rate �');
  });
  it('keeps whole emoji and normal text as they are', () => {
    const body = { a: 'Kashmir white 👍 18mm', n: 3, nested: ['नमस्ते'] };
    expect(JSON.parse(wellFormedJson(body))).toEqual(body);
  });
  it('replaces a lone low surrogate too', () => {
    const lone = '👍'.slice(1);
    expect(JSON.parse(wellFormedJson({ t: `x${lone}y` })).t).toBe('x�y');
  });
});
