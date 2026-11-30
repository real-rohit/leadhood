import {
  asStructuredObject,
  errorToolResult,
  imageToolResult,
  jsonToolResult,
} from './mcp-tool.util.js';

describe('asStructuredObject', () => {
  it('wraps root arrays as { items }', () => {
    expect(asStructuredObject([{ id: 1 }])).toEqual({ items: [{ id: 1 }] });
  });

  it('keeps objects as objects', () => {
    expect(asStructuredObject({ items: [1], total: 1 })).toEqual({
      items: [1],
      total: 1,
    });
  });

  it('wraps primitives and null', () => {
    expect(asStructuredObject(null)).toEqual({ ok: true, data: null });
    expect(asStructuredObject('ok')).toEqual({ value: 'ok' });
  });
});

describe('jsonToolResult', () => {
  it('always returns structuredContent as an object', () => {
    const fromArray = jsonToolResult([{ a: 1 }]);
    expect(fromArray.structuredContent).toEqual({ items: [{ a: 1 }] });
    expect(Array.isArray(fromArray.structuredContent)).toBe(false);
    const fromObj = jsonToolResult({ items: [], total: 0 });
    expect(fromObj.structuredContent).toEqual({ items: [], total: 0 });
    expect(errorToolResult('nope').structuredContent).toEqual({
      error: 'nope',
    });
  });
});

describe('imageToolResult', () => {
  it('sends the picture as an image block and keeps it out of the text', () => {
    const res = imageToolResult({
      message: { id: 'm1', caption: 'slip 12' },
      image: { mimeType: 'image/jpeg', base64: 'QUJD' },
    });
    expect(res.content).toHaveLength(2);
    expect(res.content[1]).toEqual({
      type: 'image',
      data: 'QUJD',
      mimeType: 'image/jpeg',
    });
    const text = res.content[0] as { type: 'text'; text: string };
    expect(text.text).toContain('slip 12');
    expect(text.text).not.toContain('QUJD');
    expect(JSON.stringify(res.structuredContent)).not.toContain('QUJD');
  });

  it('is a plain text result when there is no picture', () => {
    const res = imageToolResult({ message: { id: 'm1' } });
    expect(res.content).toHaveLength(1);
    expect(res.content[0].type).toBe('text');
  });
});
