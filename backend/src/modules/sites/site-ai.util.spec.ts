import { aiEngineOf, llmsTxt, mdLine } from './site-ai.util.js';

describe('G12 AI answers helpers', () => {
  it('names the AI answer engine a visit came from, by referrer or utm_source', () => {
    expect(aiEngineOf('https://chatgpt.com/')).toBe('chatgpt');
    expect(aiEngineOf('https://www.perplexity.ai/search?q=granite')).toBe(
      'perplexity',
    );
    expect(aiEngineOf('https://gemini.google.com/app')).toBe('gemini');
    expect(aiEngineOf('https://copilot.microsoft.com/')).toBe('copilot');
    expect(aiEngineOf('https://claude.ai/chat/1')).toBe('claude');
    expect(aiEngineOf('https://www.meta.ai/')).toBe('meta_ai');
    expect(aiEngineOf('https://chat.deepseek.com/')).toBe('deepseek');
    // ChatGPT adds utm_source=chatgpt.com to the links it shows.
    expect(aiEngineOf(null, 'chatgpt.com')).toBe('chatgpt');
    expect(aiEngineOf('https://www.google.com/', 'perplexity')).toBe(
      'perplexity',
    );
    // Not AI: Google search, Facebook, nothing, rubbish.
    expect(aiEngineOf('https://www.google.com/')).toBeNull();
    expect(aiEngineOf('https://l.facebook.com/')).toBeNull();
    expect(aiEngineOf(undefined)).toBeNull();
    expect(aiEngineOf('not a url')).toBeNull();
    // A look-alike host is not the engine.
    expect(aiEngineOf('https://chatgpt.com.evil.test/')).toBeNull();
  });

  it('writes llms.txt: name, summary, facts and link lists, in one-line Markdown', () => {
    const text = llmsTxt({
      name: 'Stone Expert',
      summary: 'Marble and granite\nsuppliers in Jaipur.',
      origin: 'https://stone.test',
      facts: [
        { label: 'Address', value: 'Jaipur, Rajasthan' },
        { label: 'Email', value: '' },
      ],
      pages: [
        {
          title: 'Home',
          url: 'https://stone.test/',
          description: 'Our stones',
        },
      ],
      products: [
        {
          name: 'Makrana [white] marble',
          price: 'INR 250 / sq ft',
          description: '<b>Pure</b> white',
        },
      ],
      posts: [
        {
          title: 'Granite thickness',
          url: 'https://stone.test/blog/granite',
          excerpt: null,
        },
      ],
      areas: [],
    });
    expect(text).toBe(
      [
        '# Stone Expert',
        '',
        '> Marble and granite suppliers in Jaipur.',
        '',
        '- Address: Jaipur, Rajasthan',
        '',
        '## Pages',
        '',
        '- [Home](https://stone.test/): Our stones',
        '',
        '## Products',
        '',
        '- Makrana white marble (INR 250 / sq ft): Pure white',
        '',
        '## Articles',
        '',
        '- [Granite thickness](https://stone.test/blog/granite)',
        '',
      ].join('\n'),
    );
  });

  it('keeps each line short', () => {
    expect(mdLine('a '.repeat(300), 20).length).toBeLessThanOrEqual(20);
    expect(mdLine('a '.repeat(300), 20).endsWith('…')).toBe(true);
  });
});
