import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { WebsiteWidgetService } from './website-widget.service.js';

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('website button, form and weekly check (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const ownerId = randomUUID();
  const counters = new Map<string, number>();
  const seen = new Set<string>();
  const redis = {
    setIfNotExists: jest.fn((k: string) =>
      Promise.resolve(!seen.has(k) && Boolean(seen.add(k))),
    ),
    getClient: () => ({
      incr: (k: string) => {
        counters.set(k, (counters.get(k) ?? 0) + 1);
        return Promise.resolve(counters.get(k)!);
      },
      expire: () => Promise.resolve(1),
    }),
  };
  const config = {
    get: (k: string) =>
      k === 'API_PUBLIC_URL' ? 'https://api.test' : undefined,
  };
  const links = new MarketingLinksService(
    { db } as any,
    { setIfNotExists: jest.fn().mockResolvedValue(true) } as any,
    config as any,
  );
  const checks = { runWeekly: jest.fn() };
  const notifications = {
    createNotification: jest.fn().mockResolvedValue(undefined),
  };
  // The leads service is tested on its own; here it just creates the row.
  const leads = {
    create: jest.fn(
      async (
        org: string,
        _by: null,
        dto: {
          name: string;
          phone: string;
          source: string;
          customerData: object;
        },
      ) => {
        const [row] = await db
          .insert(schema.leads)
          .values({
            organizationId: org,
            name: dto.name,
            phone: dto.phone,
            source: dto.source,
            customerData: dto.customerData,
          })
          .returning({ id: schema.leads.id });
        return row;
      },
    ),
  };
  const widget = new WebsiteWidgetService(
    { db } as any,
    redis as any,
    config as any,
    links,
    checks as any,
    notifications as any,
    leads as any,
  );
  let key = '';
  const form = {
    name: 'Ravi',
    phone: '+91 98290 12345',
    message: 'Need 400 sq ft Statuario',
    page: 'https://stone.test/',
    elapsedMs: 9000,
  };

  beforeAll(async () => {
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${ownerId}, ${ownerId + '@t.io'}, 'x', 'Owner')`;
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'widget-' + orgId})`;
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES (${orgId}, 'Stone Expert')`;
    await client`INSERT INTO organization_memberships (organization_id, user_id, role) VALUES (${orgId}, ${ownerId}, 'owner')`;
    await client`INSERT INTO whatsapp_instances (organization_id, name, phone_number, provider_instance_id) VALUES (${orgId}, 'Main', '9876543210', ${'pi-' + orgId})`;
    await client`INSERT INTO website_checks (organization_id, url, status, score, report) VALUES (${orgId}, 'https://stone.test/', 'done', 80,
      ${JSON.stringify({
        finalUrl: 'https://stone.test/',
        score: 80,
        widget: true,
        pages: [
          {
            url: 'https://stone.test/',
            status: 200,
            title: 'Stone Expert',
            description: 'Marble',
          },
          {
            url: 'https://stone.test/about',
            status: 200,
            title: 'About',
            description: 'About us',
          },
        ],
      })}::jsonb)`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client`DELETE FROM users WHERE id = ${ownerId}`;
    await client.end();
  });

  it('sets itself up for the website Leadhood already checked, with a script tag to paste', async () => {
    const s = await widget.settings(orgId);
    expect(s).toMatchObject({
      siteUrl: 'https://stone.test/',
      buttonEnabled: true,
      formEnabled: true,
      watchEnabled: true,
      whatsappReady: true,
      lastSeenAt: null,
    });
    key = /embed\/([A-Za-z0-9_-]+)\.js/.exec(s.scriptTag)![1];
    expect(s.scriptTag).toBe(
      `<script src="https://api.test/api/embed/${key}.js" async></script>`,
    );
    await expect(
      widget.update(orgId, { siteUrl: 'not a website' }),
    ).rejects.toThrow(/Enter your website address/);
    expect(
      await widget.update(orgId, {
        position: 'left',
        buttonText: '  Ask us on WhatsApp ',
        language: 'hindi',
      }),
    ).toMatchObject({
      position: 'left',
      buttonText: 'Ask us on WhatsApp',
      language: 'hindi',
    });
  });

  it('serves the script for its key, through the tracked link, and notes where it is installed', async () => {
    expect(
      await widget.script('unknown-key-0000000000', null, false),
    ).toBeNull();
    const js = await widget.script(
      key,
      'https://www.stone.test/products',
      false,
    );
    expect(js).toContain('"whatsapp":"https://api.test/api/r/');
    expect(js).toContain(
      `"endpoint":"https://api.test/api/embed/${key}/enquiry"`,
    );
    expect(js).toContain('Ask us on WhatsApp');
    const [link] =
      await client`SELECT message FROM marketing_links WHERE organization_id = ${orgId} AND channel = 'own_website'`;
    expect(link.message).toBe(
      'Hi Stone Expert, I saw your website and would like to know more',
    );
    expect(await widget.settings(orgId)).toMatchObject({
      lastSeenPage: 'https://www.stone.test/products',
    });
    // Another website using the key (or the preview) is not "installed".
    await client`UPDATE website_widgets SET last_seen_at = NULL, last_seen_page = NULL WHERE organization_id = ${orgId}`;
    seen.clear();
    await widget.script(key, 'https://copycat.test/', false);
    await widget.script(key, 'https://stone.test/', true);
    expect(await widget.settings(orgId)).toMatchObject({ lastSeenAt: null });
  });

  it('turns an enquiry from the website into a lead from "own website", counted for it', async () => {
    const lead = await widget.enquiry(
      key,
      form,
      '1.1.1.1',
      'https://stone.test',
    );
    expect(lead).toEqual({ ok: true });
    const [row] =
      await client`SELECT id, source, phone, customer_data FROM leads WHERE organization_id = ${orgId}`;
    expect(row).toMatchObject({
      source: 'own_website',
      phone: '919829012345',
    });
    expect(row.customer_data).toMatchObject({
      websiteMessage: 'Need 400 sq ft Statuario',
      websitePage: 'https://stone.test/',
    });
    const [attr] =
      await client`SELECT channel, lead_state FROM marketing_attributions WHERE lead_id = ${row.id}`;
    expect(attr).toEqual({ channel: 'own_website', lead_state: 'new_lead' });
  });

  it('keeps out bots, other websites and floods; the preview sends nothing', async () => {
    leads.create.mockClear();
    // Hidden field filled, or sent the instant the form opened: looks fine, nothing created.
    expect(
      await widget.enquiry(
        key,
        { ...form, website: 'spam.test' },
        '2.2.2.2',
        'https://stone.test',
      ),
    ).toEqual({ ok: true });
    expect(
      await widget.enquiry(
        key,
        { ...form, elapsedMs: 300 },
        '2.2.2.2',
        'https://stone.test',
      ),
    ).toEqual({ ok: true });
    await expect(
      widget.enquiry(key, form, '2.2.2.2', 'https://copycat.test'),
    ).rejects.toThrow(/own website/);
    await expect(widget.enquiry(key, form, '2.2.2.2', null)).rejects.toThrow(
      /own website/,
    );
    await expect(
      widget.enquiry(
        key,
        { ...form, phone: '12' },
        '2.2.2.2',
        'https://stone.test',
      ),
    ).rejects.toThrow(/valid phone/);
    expect(
      await widget.enquiry(key, { ...form, preview: true }, '3.3.3.3', null),
    ).toEqual({ ok: true, preview: true });
    expect(leads.create).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++)
      await widget.enquiry(
        key,
        { ...form, phone: `98290000${10 + i}` },
        '4.4.4.4',
        'https://stone.test',
      );
    await widget.enquiry(
      key,
      { ...form, phone: '9829000020' },
      '4.4.4.4',
      'https://stone.test',
    );
    await expect(
      widget.enquiry(
        key,
        { ...form, phone: '9829000021' },
        '4.4.4.4',
        'https://stone.test',
      ),
    ).rejects.toThrow(/Too many/);
    await widget.update(orgId, { formEnabled: false });
    await expect(
      widget.enquiry(key, form, '5.5.5.5', 'https://stone.test'),
    ).rejects.toThrow(/not found/);
  });

  it('weekly: re-checks the website and tells the owner only what got worse', async () => {
    checks.runWeekly.mockImplementationOnce(async () => {
      const [row] =
        await client`INSERT INTO website_checks (organization_id, url, status, score, source, report) VALUES (${orgId}, 'https://stone.test/', 'done', 66, 'weekly',
        ${JSON.stringify({
          finalUrl: 'https://stone.test/',
          score: 66,
          widget: false,
          pages: [
            {
              url: 'https://stone.test/',
              status: 200,
              title: 'Stone Expert',
              description: 'Marble',
            },
            {
              url: 'https://stone.test/about',
              status: 200,
              title: '',
              description: 'About us',
            },
          ],
        })}::jsonb) RETURNING *`;
      return { ...row, report: row.report };
    });
    expect(await widget.watchDue()).toEqual({ checked: 1, alerted: 1, of: 1 });
    expect(checks.runWeekly).toHaveBeenCalledWith(orgId, 'https://stone.test/');
    expect(notifications.createNotification).toHaveBeenCalledWith(
      orgId,
      ownerId,
      'Your website needs a look',
      'The website score fell from 80 to 66. Pages lost their Google title: /about. The Leadhood WhatsApp button is no longer on your website.',
      'workflow_alert',
      { event: 'website_watch', link: '/dashboard/website/check' },
    );
    // Once a week: not due again straight away.
    expect(await widget.watchDue()).toEqual({ checked: 0, alerted: 0, of: 0 });
    // Switched off: never checked.
    await client`UPDATE website_widgets SET last_watch_at = now() - interval '8 days' WHERE organization_id = ${orgId}`;
    await widget.update(orgId, { watchEnabled: false });
    expect((await widget.watchDue()).of).toBe(0);
  });
});
