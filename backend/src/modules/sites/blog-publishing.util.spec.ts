import {
  blogPublishing,
  indexNowKey,
  liveWebsiteCopy,
  ventaiqCanonical,
  websiteRedirect,
} from './blog-publishing.util.js';

const copy = (over: Record<string, unknown>) => ({
  kind: 'wordpress' as const,
  externalId: '9',
  editUrl: null,
  at: '2026-11-01T00:00:00Z',
  ...over,
});

describe('G11.4 publishing settings and the main address', () => {
  it('reads settings with safe defaults', () => {
    expect(blogPublishing(null)).toEqual({
      mainAddress: 'website',
      redirectToWebsite: true,
      websiteMode: 'draft',
      webhookUrl: null,
      webhookSecret: null,
    });
    expect(
      blogPublishing({
        blogPublishing: {
          mainAddress: 'ventaiq',
          websiteMode: 'publish',
          webhookUrl: ' https://x.test/h ',
        },
      }),
    ).toMatchObject({
      mainAddress: 'ventaiq',
      websiteMode: 'publish',
      webhookUrl: 'https://x.test/h',
    });
  });

  it('points the Leadhood copy to the live website copy only when articles live on the website', () => {
    const live = copy({ published: true, link: 'https://stone.test/granite' });
    const draft = copy({ externalId: '10', published: false, link: null });
    const web = blogPublishing({});
    expect(liveWebsiteCopy([draft, live])).toEqual(live);
    expect(ventaiqCanonical(undefined, [live], web)).toBe(
      'https://stone.test/granite',
    );
    expect(ventaiqCanonical(undefined, [draft], web)).toBeUndefined();
    expect(ventaiqCanonical('https://own.test/x', [live], web)).toBe(
      'https://own.test/x',
    );
    expect(
      ventaiqCanonical(
        undefined,
        [live],
        blogPublishing({ blogPublishing: { mainAddress: 'ventaiq' } }),
      ),
    ).toBeUndefined();
  });

  it('sends readers to the live website copy, only when the website is the main address (G11.5)', () => {
    const live = copy({ published: true, link: 'https://stone.test/granite' });
    const web = blogPublishing({});
    expect(websiteRedirect(undefined, [live], web)).toBe(
      'https://stone.test/granite',
    );
    // An imported post names its website copy as its main address: still sent there.
    expect(websiteRedirect('https://stone.test/granite', [live], web)).toBe(
      'https://stone.test/granite',
    );
    // Another main address, a draft there, http only, switched off, or Leadhood first: no.
    expect(websiteRedirect('https://other.test/x', [live], web)).toBeNull();
    expect(
      websiteRedirect(undefined, [copy({ published: false, link: null })], web),
    ).toBeNull();
    expect(
      websiteRedirect(
        undefined,
        [copy({ published: true, link: 'http://stone.test/granite' })],
        web,
      ),
    ).toBeNull();
    expect(
      websiteRedirect(
        undefined,
        [live],
        blogPublishing({ blogPublishing: { redirectToWebsite: false } }),
      ),
    ).toBeNull();
    expect(
      websiteRedirect(
        undefined,
        [live],
        blogPublishing({ blogPublishing: { mainAddress: 'ventaiq' } }),
      ),
    ).toBeNull();
  });

  it('gives each site a fixed IndexNow key', () => {
    expect(indexNowKey('a')).toMatch(/^[0-9a-f]{32}$/);
    expect(indexNowKey('a')).toBe(indexNowKey('a'));
    expect(indexNowKey('a')).not.toBe(indexNowKey('b'));
  });
});

describe('G11.5 updating a post brought in from the website', () => {
  const { importedExport, postTextHash } = jest.requireActual<
    typeof import('./blog-publishing.util.js')
  >('./blog-publishing.util.js');
  const html = '<p>Granite care</p>';

  it('sends the text and the summary for posts written in Leadhood', () => {
    expect(importedExport(null, html)).toEqual({
      keepText: false,
      summaryAsDescription: true,
    });
    expect(importedExport({}, html)).toEqual({
      keepText: false,
      summaryAsDescription: true,
    });
  });

  it('keeps the site text until it changes here, and never sends the summary', () => {
    const share = { imported: true, importedText: postTextHash(html) };
    expect(importedExport(share, html)).toEqual({
      keepText: true,
      summaryAsDescription: false,
    });
    expect(importedExport(share, '<p>Granite care, edited</p>')).toEqual({
      keepText: false,
      summaryAsDescription: false,
    });
    expect(importedExport({ imported: true }, html).keepText).toBe(false);
  });
});
