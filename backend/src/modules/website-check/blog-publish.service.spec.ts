import http from 'node:http';
import {
  BlogPublishService,
  webhookSignature,
} from './blog-publish.service.js';

const post = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  slug: 'granite',
  title: 'Granite',
  state: 'draft',
  publishedAt: null,
  shared: [],
  ...over,
});

function setup(overrides: Record<string, unknown> = {}) {
  let current = post();
  const blog = {
    get: jest.fn(() => Promise.resolve(current)),
    publish: jest.fn((_o: string, _id: string, at: string | null) => {
      current = post({
        state: at ? 'scheduled' : 'published',
        publishedAt: at ?? new Date().toISOString(),
      });
      return Promise.resolve(current);
    }),
    unpublish: jest.fn(() => {
      current = post({ state: 'draft' });
      return Promise.resolve(current);
    }),
    publicPostUrl: jest.fn(() =>
      Promise.resolve('https://stone.ventaiq.test/blog/granite'),
    ),
    publishing: jest.fn(() =>
      Promise.resolve({
        mainAddress: 'website',
        websiteMode: 'draft',
        webhookUrl: null,
        webhookSecret: null,
      }),
    ),
    upsertSiteShare: jest.fn(() => Promise.resolve()),
    ...overrides,
  };
  const plan = {
    share: jest.fn(() => Promise.resolve({ socialPostId: 's9' })),
  };
  const exporter = {
    send: jest.fn(() =>
      Promise.resolve({
        id: '9',
        editUrl: 'https://wp.test/edit/9',
        published: false,
        scheduled: false,
        link: null,
        warnings: [],
      }),
    ),
  };
  const apply = {
    connection: jest.fn(() =>
      Promise.resolve({
        platform: 'wordpress',
        siteUrl: 'https://wp.test',
        status: 'connected',
      }),
    ),
    unpublishArticle: jest.fn(() => Promise.resolve(true)),
  };
  const service = new BlogPublishService(
    { db: {} } as any,
    blog as any,
    plan as any,
    exporter as any,
    apply as any,
  );
  return {
    service,
    blog,
    plan,
    exporter,
    apply,
    set: (p: Record<string, unknown>) => (current = post(p)),
  };
}

describe('G11.4 publish everywhere', () => {
  it('publishes on the Leadhood site, sends to the website (the business mode) and makes a social draft', async () => {
    const { service, exporter, plan } = setup();
    const out = await service.publishEverywhere(
      'org',
      'p1',
      { userId: 'u', role: 'owner' },
      { website: true, social: true },
    );
    expect(exporter.send).toHaveBeenCalledWith('org', 'p1', {
      mode: 'draft',
      at: null,
    });
    expect(plan.share).toHaveBeenCalledWith(
      'org',
      { userId: 'u', role: 'owner' },
      'p1',
      'https://stone.ventaiq.test/blog/granite',
    );
    expect(out.results).toEqual([
      {
        target: 'ventaiq',
        ok: true,
        state: 'live',
        link: 'https://stone.ventaiq.test/blog/granite',
      },
      {
        target: 'website',
        ok: true,
        state: 'draft',
        link: 'https://wp.test/edit/9',
        message: undefined,
      },
      {
        target: 'social',
        ok: true,
        state: 'draft',
        link: '/dashboard/social?post=s9&edit=1',
      },
    ]);
  });

  it('schedules everywhere for a later time; no social draft until it is live', async () => {
    const { service, exporter, plan } = setup();
    const at = new Date(Date.now() + 86_400_000).toISOString();
    const out = await service.publishEverywhere(
      'org',
      'p1',
      { userId: 'u', role: 'owner' },
      { at, website: true, websiteMode: 'publish', social: true },
    );
    expect(exporter.send).toHaveBeenCalledWith('org', 'p1', {
      mode: 'publish',
      at,
    });
    expect(plan.share).not.toHaveBeenCalled();
    expect(out.results[0]).toMatchObject({
      target: 'ventaiq',
      state: 'scheduled',
    });
    expect(out.results[2]).toMatchObject({ target: 'social', ok: false });
  });

  it('keeps going when the website fails, and says why', async () => {
    const { service, exporter } = setup();
    exporter.send.mockRejectedValueOnce(
      new Error('WordPress did not accept this user name'),
    );
    const out = await service.publishEverywhere(
      'org',
      'p1',
      { userId: 'u', role: 'owner' },
      { website: true },
    );
    expect(out.results).toEqual([
      expect.objectContaining({ target: 'ventaiq', ok: true }),
      {
        target: 'website',
        ok: false,
        message: 'WordPress did not accept this user name',
      },
    ]);
  });

  it('does not publish a live post again (its date stays); update and unpublish reach the website copy', async () => {
    const { service, blog, exporter, apply, set } = setup();
    const copy = {
      kind: 'wordpress',
      externalId: '9',
      editUrl: 'https://wp.test/edit/9',
      at: 'x',
      published: true,
      link: 'https://wp.test/granite',
    };
    set({
      state: 'published',
      publishedAt: '2026-10-01T00:00:00Z',
      shared: [copy],
    });
    await service.publishEverywhere(
      'org',
      'p1',
      { userId: 'u', role: 'owner' },
      {},
    );
    expect(blog.publish).not.toHaveBeenCalled();
    const updated = await service.updateEverywhere('org', 'p1');
    expect(exporter.send).toHaveBeenCalledWith('org', 'p1');
    expect(updated.results.map((r) => r.target)).toEqual([
      'ventaiq',
      'website',
    ]);
    const off = await service.unpublishEverywhere('org', 'p1', {
      website: true,
    });
    expect(apply.unpublishArticle).toHaveBeenCalledWith('org', '9');
    expect(off.results[1]).toEqual({
      target: 'website',
      ok: true,
      state: 'draft',
      link: 'https://wp.test/edit/9',
    });
  });

  it("signs the webhook with the business's secret", async () => {
    process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
    let got: { headers: http.IncomingHttpHeaders; body: string } | null = null;
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        got = { headers: req.headers, body };
        res.writeHead(204).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/hook`;
    const { service } = setup({
      publishing: jest.fn(() =>
        Promise.resolve({
          mainAddress: 'website',
          websiteMode: 'draft',
          webhookUrl: url,
          webhookSecret: 's3cret',
        }),
      ),
    });
    const out = await service.webhook('org', 'post.published', {
      id: 'p1',
      title: 'Granite',
      slug: 'granite',
      url: 'https://x/blog/granite',
    });
    server.close();
    expect(out).toEqual({ sent: true, status: 204 });
    expect(got!.headers['x-ventaiq-event']).toBe('post.published');
    expect(got!.headers['x-ventaiq-signature']).toBe(
      webhookSignature('s3cret', got!.body),
    );
    expect(JSON.parse(got!.body)).toMatchObject({
      event: 'post.published',
      post: { id: 'p1', url: 'https://x/blog/granite' },
    });
  });
});
