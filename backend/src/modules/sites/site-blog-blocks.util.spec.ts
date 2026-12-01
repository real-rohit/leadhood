import {
  numberSources,
  fillProductCards,
  headingAnchors,
  postFaqs,
  productIds,
} from './site-blog-blocks.util.js';
import { cleanBody, linkRel, youtubeEmbed } from './site-blog.util.js';

const PID = '4d90a2ce-4694-4f65-9bfe-2ab0032ec43f';

describe('G10.3 blog blocks', () => {
  it('keeps the new blocks and drops what is not allowed', () => {
    const html = cleanBody(
      [
        '<aside data-callout="tip" style="color:red"><p>Seal it yearly.</p></aside>',
        '<aside data-callout="evil"><p>x</p></aside>',
        '<section data-faq=""><div data-faq-item=""><h3 data-faq-question="">Does it stain?</h3><div data-faq-answer=""><p>Not if sealed.</p></div></div></section>',
        '<table style="min-width:50px"><tbody><tr><td colspan="1" rowspan="1" style="x"><p>c</p></td></tr></tbody></table>',
        '<div data-youtube-video=""><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" allowfullscreen="true"></iframe></div>',
        '<div data-youtube-video=""><iframe src="https://evil.test/embed/dQw4w9WgXcQ"></iframe></div>',
        '<p data-wa-button=""><a href="#whatsapp">Ask on WhatsApp</a></p>',
        `<div data-product-id="${PID}" data-product-name="Granite"></div>`,
        '<div data-product-id="not-an-id"></div>',
        '<div data-gallery="3"><figure><img src="https://a.test/x.jpg" alt="a"></figure></div>',
      ].join(''),
    );
    expect(html).toContain(
      '<aside data-callout="tip"><p>Seal it yearly.</p></aside>',
    );
    expect(html).not.toContain('evil');
    expect(html).not.toContain('style=');
    expect(html).toContain('<h3 data-faq-question>Does it stain?</h3>');
    expect(html).toContain('<td colspan="1" rowspan="1">');
    expect(html).toContain(
      'src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"',
    );
    expect(html).toContain('loading="lazy" title="YouTube video"');
    expect(html.match(/<iframe/g)).toHaveLength(1);
    expect(html).toContain('<p data-wa-button><a href="#whatsapp">');
    expect(html).toContain(`data-product-id="${PID}"`);
    expect(html).not.toContain('not-an-id');
    expect(html).toContain('<div data-gallery="3">');
  });

  it('keeps nofollow/sponsored on outside links, none on links within the site', () => {
    const html = cleanBody(
      '<p><a href="https://x.test" target="_blank" rel="sponsored nofollow evil">x</a> <a href="/blog/a" target="_blank" rel="noopener noreferrer nofollow">a</a></p>',
    );
    expect(html).toContain(
      '<a href="https://x.test" target="_blank" rel="sponsored nofollow noopener noreferrer">',
    );
    expect(html).toContain('<a href="/blog/a">a</a>');
    expect(linkRel('ugc', false)).toBe('ugc');
    expect(youtubeEmbed('https://www.youtube.com/embed/abc123')).toBeTruthy();
    expect(youtubeEmbed('http://www.youtube.com/embed/abc123')).toBeNull();
    expect(youtubeEmbed('https://www.youtube.com/watch?v=abc123')).toBeNull();
  });

  it('anchors headings and lists them, without the FAQ questions', () => {
    const { html, toc } = headingAnchors(
      '<h2>Which is better?</h2><p>x</p><h3>Cost &amp; care</h3><h2>Which is better?</h2><h3 data-faq-question>Q?</h3>',
    );
    expect(toc).toEqual([
      { level: 2, text: 'Which is better?', id: 'which-is-better' },
      { level: 3, text: 'Cost & care', id: 'cost-care' },
      { level: 2, text: 'Which is better?', id: 'which-is-better-2' },
    ]);
    expect(html).toContain('<h2 id="which-is-better">');
    expect(html).toContain('<h3 data-faq-question id="q">Q?</h3>');
  });

  it('reads the FAQ for Google', () => {
    expect(
      postFaqs(
        '<section data-faq><div data-faq-item><h3 data-faq-question>Does it stain?</h3><div data-faq-answer><p>Not if sealed.</p><ul><li>Yearly</li></ul></div></div></section>',
      ),
    ).toEqual([{ q: 'Does it stain?', a: 'Not if sealed. Yearly' }]);
  });

  it('fills product cards from the CRM and drops removed products (escaped)', () => {
    const body = `<p>a</p><div data-product-id="${PID}" data-product-name="Old"></div><div data-product-id="${PID.replace('4d', '5d')}"></div>`;
    expect(productIds(body)).toHaveLength(2);
    const html = fillProductCards(
      body,
      new Map([
        [
          PID,
          {
            name: 'Granite <b>',
            price: 'INR 120 / sq ft',
            description: 'Black',
            imageUrl: 'https://cdn.test/g.jpg',
          },
        ],
      ]),
    );
    expect(html).toContain('<p data-product-title="">Granite &lt;b&gt;</p>');
    expect(html).toContain('INR 120 / sq ft');
    expect(html).toContain('href="#whatsapp"');
    expect(html.match(/data-product-card/g)).toHaveLength(1);
    expect(html).not.toContain('data-product-id');
  });

  it('numbers sources and lists them at the end (same address, same number)', () => {
    const html = cleanBody(
      '<p>Granite lasts<sup data-source="https://bis.gov.in/x" data-title="BIS standard"></sup> and resists heat<sup data-source="https://lab.test/heat"></sup>; again<sup data-source="https://bis.gov.in/x"></sup>.</p><p>Bad<sup data-source="javascript:alert(1)"></sup></p>',
    );
    expect(html).not.toContain('javascript');
    const out = numberSources(html);
    expect(out).toContain(
      '<sup data-source-ref=""><a href="#source-1">[1]</a></sup> and resists heat<sup data-source-ref=""><a href="#source-2">[2]</a></sup>; again<sup data-source-ref=""><a href="#source-1">[1]</a></sup>',
    );
    expect(out).toContain(
      '<section data-sources=""><h2>Sources</h2><ol><li id="source-1"><a href="https://bis.gov.in/x" target="_blank" rel="noopener noreferrer">BIS standard</a></li><li id="source-2"><a href="https://lab.test/heat" target="_blank" rel="noopener noreferrer">lab.test</a></li></ol></section>',
    );
    expect(numberSources('<p>none</p>')).toBe('<p>none</p>');
  });
});
