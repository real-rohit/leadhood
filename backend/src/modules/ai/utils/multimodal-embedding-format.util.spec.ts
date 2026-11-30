import {
  EMBEDDING_FORMAT_VERSION,
  fetchGeminiMultimodalEmbeddingWithUsage,
  formatEmbeddingText,
} from './multimodal-embedding.util';

describe('embedding text formats (D0)', () => {
  it('formats a query with the retrieval query prefix', () => {
    expect(formatEmbeddingText('white marble', 'query')).toBe(
      'task: search result | query: white marble',
    );
  });

  it('formats a document with title and text, title none when empty', () => {
    expect(
      formatEmbeddingText('Statuario\nColour: White', 'document', 'Statuario'),
    ).toBe('title: Statuario | text: Statuario\nColour: White');
    expect(formatEmbeddingText('a fact', 'document')).toBe(
      'title: none | text: a fact',
    );
    expect(formatEmbeddingText('a fact', 'document', '   ')).toBe(
      'title: none | text: a fact',
    );
  });

  it('keeps a title from breaking the format', () => {
    expect(formatEmbeddingText('x', 'document', 'A | B\n C')).toBe(
      'title: A / B C | text: x',
    );
  });

  it('leaves already formatted text alone', () => {
    expect(
      formatEmbeddingText('task: classification | query: hi', 'document'),
    ).toBe('task: classification | query: hi');
    expect(formatEmbeddingText('title: X | text: y', 'query')).toBe(
      'title: X | text: y',
    );
  });

  it('has a format version for stored vectors', () => {
    expect(EMBEDDING_FORMAT_VERSION).toBe('f2');
  });

  describe('what is sent to Gemini', () => {
    const realFetch = global.fetch;
    let bodies: any[] = [];
    beforeEach(() => {
      bodies = [];
      global.fetch = jest.fn(async (url: any, init: any) => {
        if (String(url).startsWith('https://img.invalid')) {
          return new Response(Buffer.from([0xff, 0xd8, 0xff, 0x00]), {
            headers: { 'content-type': 'image/jpeg' },
          });
        }
        bodies.push(JSON.parse(init.body));
        return new Response(
          JSON.stringify({ embedding: { values: [0.1, 0.2] } }),
        );
      }) as any;
    });
    afterAll(() => {
      global.fetch = realFetch;
    });
    const sentText = () =>
      bodies[0].content.parts.find((p: any) => p.text)?.text;

    it('document input gets the document format', async () => {
      await fetchGeminiMultimodalEmbeddingWithUsage({
        apiKey: 'k',
        text: 'Statuario',
        inputType: 'document',
        title: 'Statuario',
      });
      expect(sentText()).toBe('title: Statuario | text: Statuario');
      expect(bodies[0].task_type).toBeUndefined();
      expect(bodies[0].taskType).toBeUndefined();
    });

    it('query input gets the query format', async () => {
      await fetchGeminiMultimodalEmbeddingWithUsage({
        apiKey: 'k',
        text: 'kala granite',
        inputType: 'query',
      });
      expect(sentText()).toBe('task: search result | query: kala granite');
    });

    it('no type keeps the old behaviour (query prefix)', async () => {
      await fetchGeminiMultimodalEmbeddingWithUsage({
        apiKey: 'k',
        text: 'kala granite',
      });
      expect(sentText()).toBe('task: search result | query: kala granite');
    });

    it('text with an image gets no prefix', async () => {
      await fetchGeminiMultimodalEmbeddingWithUsage({
        apiKey: 'k',
        text: 'a slab',
        image: 'https://img.invalid/a.jpg',
        inputType: 'document',
      });
      expect(sentText()).toBe('a slab');
      expect(bodies[0].content.parts.some((p: any) => p.inline_data)).toBe(
        true,
      );
    });
  });
});
