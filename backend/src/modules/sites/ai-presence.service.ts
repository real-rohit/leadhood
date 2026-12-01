import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import {
  aiPresenceListings,
  sites,
  type ListingCheck,
} from '../../core/database/schema/sites.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { safeFetch } from '../website-check/safe-fetch.util.js';
import {
  STANDARD_LISTINGS,
  linkFits,
  listingSiteFor,
  napOnPage,
  pageText,
  type Nap,
} from './ai-presence.util.js';
import { cityFromAddress } from './ai-visibility.util.js';
import { AiVisibilityService } from './ai-visibility.service.js';
import { SiteLocalService } from './site-local.service.js';

const CHECK_LOCK = (org: string) => `ai-presence:check:${org}`;
const MAX_CITED = 10;

type Status = 'todo' | 'listed' | 'skip';

/**
 * G12.6: the business on the sites AI answers read — the usual ones for India (Google Business
 * Profile, Bing Places, JustDial, IndiaMART…) and the sites AI cited for its own questions
 * (G12.4). The owner adds each profile link; Leadhood checks the page shows the same name, phone
 * and city. It suggests and checks; it never posts or signs up in the owner's name.
 */
@Injectable()
export class AiPresenceService {
  private readonly logger = new Logger(AiPresenceService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly visibility: AiVisibilityService,
    private readonly local: SiteLocalService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The business's name, phone numbers and city, as listings should show them. */
  async nap(organizationId: string): Promise<Nap> {
    const [profile] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const [site] = await this.db
      .select({ contact: sites.contact })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    const numbers = await this.db
      .select({ phone: whatsappInstances.phoneNumber })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId));
    const cities = await this.local.cities(organizationId);
    return {
      name: profile?.name ?? null,
      phones: [
        site?.contact?.phone,
        site?.contact?.whatsapp,
        ...numbers.map((n) => n.phone),
      ].filter((p): p is string => Boolean(p)),
      city: cityFromAddress(site?.contact?.address) ?? cities[0] ?? null,
    };
  }

  /** Every listing site with its state: the usual ones, then sites AI answers cited. */
  async overview(organizationId: string) {
    const rows = await this.db
      .select()
      .from(aiPresenceListings)
      .where(eq(aiPresenceListings.organizationId, organizationId));
    const saved = new Map(rows.map((r) => [r.site, r]));
    const answers = await this.visibility.overview(organizationId);
    // How often AI cited each listing site, and other cited sites to be on.
    const citedBy = new Map<string, number>();
    const others: { domain: string; answers: number }[] = [];
    for (const c of answers.citedSites) {
      const known = listingSiteFor(c.name);
      if (known)
        citedBy.set(known.key, (citedBy.get(known.key) ?? 0) + c.answers);
      else if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(c.name))
        others.push({ domain: c.name, answers: c.answers });
    }
    const view = (site: string) => {
      const r = saved.get(site);
      return {
        status: r?.status ?? 'todo',
        url: r?.url ?? null,
        check: r?.check ?? null,
      };
    };
    const items = [
      ...STANDARD_LISTINGS.map((s) => ({
        site: s.key,
        name: s.name,
        kind: 'standard' as const,
        addUrl: s.addUrl,
        aiCited: citedBy.get(s.key) ?? 0,
        ...view(s.key),
      })),
      ...others.slice(0, MAX_CITED).map((o) => ({
        site: o.domain,
        name: o.domain,
        kind: 'cited' as const,
        addUrl: `https://${o.domain}` as string | null,
        aiCited: o.answers,
        ...view(o.domain),
      })),
      // Cited sites saved earlier that AI no longer cites stay on the list.
      ...rows
        .filter(
          (r) =>
            !STANDARD_LISTINGS.some((s) => s.key === r.site) &&
            !others.slice(0, MAX_CITED).some((o) => o.domain === r.site),
        )
        .map((r) => ({
          site: r.site,
          name: r.site,
          kind: 'cited' as const,
          addUrl: `https://${r.site}` as string | null,
          aiCited: 0,
          ...view(r.site),
        })),
    ];
    const checked = items.filter((i) => i.check?.reachable);
    return {
      nap: await this.nap(organizationId),
      summary: {
        listed: items.filter((i) => i.status === 'listed').length,
        todo: items.filter((i) => i.status === 'todo').length,
        mismatches: checked.filter(
          (i) =>
            i.check!.name === false ||
            i.check!.phone === false ||
            i.check!.city === false,
        ).length,
      },
      items,
    };
  }

  /** Marks a site listed / to do / not needed, with the profile link; a new link is checked. */
  async set(
    organizationId: string,
    site: string,
    input: { url?: string | null; status?: Status },
  ) {
    const key = site.trim().toLowerCase().slice(0, 120);
    if (
      !STANDARD_LISTINGS.some((s) => s.key === key) &&
      !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(key)
    )
      throw new BadRequestException('Unknown listing site');
    const url = input.url === undefined ? undefined : input.url?.trim() || null;
    if (url && !linkFits(key, url))
      throw new BadRequestException(
        'This link is not on that site. Paste the address of your profile page there.',
      );
    const status: Status | undefined =
      input.status ?? (url ? 'listed' : undefined);
    const [row] = await this.db
      .insert(aiPresenceListings)
      .values({
        organizationId,
        site: key,
        url: url ?? null,
        status: status ?? 'todo',
      })
      .onConflictDoUpdate({
        target: [aiPresenceListings.organizationId, aiPresenceListings.site],
        set: {
          ...(url !== undefined ? { url, check: null } : {}),
          ...(status ? { status } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();
    if (row.url && row.status === 'listed' && !row.check)
      await this.checkOne(organizationId, row.id, row.url);
    return this.overview(organizationId);
  }

  private async checkOne(organizationId: string, id: string, url: string) {
    let check: ListingCheck;
    try {
      const res = await safeFetch(url, 15_000);
      const reachable = res.status < 400 && Boolean(res.body);
      const found = reachable
        ? napOnPage(pageText(res.body!), await this.nap(organizationId))
        : { name: null, phone: null, city: null };
      check = {
        checkedAt: new Date().toISOString(),
        reachable,
        httpStatus: res.status,
        ...found,
      };
    } catch {
      check = {
        checkedAt: new Date().toISOString(),
        reachable: false,
        httpStatus: 0,
        name: null,
        phone: null,
        city: null,
      };
    }
    await this.db
      .update(aiPresenceListings)
      .set({ check })
      .where(
        and(
          eq(aiPresenceListings.id, id),
          eq(aiPresenceListings.organizationId, organizationId),
        ),
      );
  }

  /** Checks every listed profile link again (once an hour at most). */
  async checkAll(organizationId: string) {
    const free = await this.redis.setIfNotExists(
      CHECK_LOCK(organizationId),
      new Date().toISOString(),
      3600,
    );
    if (!free)
      throw new BadRequestException(
        'Your listings were checked in the last hour. Try again later.',
      );
    const rows = await this.db
      .select()
      .from(aiPresenceListings)
      .where(
        and(
          eq(aiPresenceListings.organizationId, organizationId),
          eq(aiPresenceListings.status, 'listed'),
        ),
      );
    for (const r of rows.filter((x) => x.url).slice(0, 30)) {
      await this.checkOne(organizationId, r.id, r.url!).catch((err: Error) =>
        this.logger.warn(`Listing check failed: ${err.message}`),
      );
    }
    return this.overview(organizationId);
  }
}
