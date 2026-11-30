import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { and, desc, eq, isNotNull, lt, or, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  marketingAttributions,
  websiteChecks,
  websiteConnections,
  websiteWidgets,
} from '../../core/database/schema/marketing_growth.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { LeadsService } from '../leads/leads.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { checkableUrl } from './safe-fetch.util.js';
import type { WebsiteReport } from './website-check.util.js';
import { WebsiteCheckService } from './website-check.service.js';
import { sameHost } from './website-platforms.js';
import {
  watchChanges,
  watchMessage,
  widgetScript,
  type WidgetLanguage,
} from './website-widget.util.js';

export interface WidgetSettingsInput {
  siteUrl?: string | null;
  buttonEnabled?: boolean;
  formEnabled?: boolean;
  position?: 'right' | 'left';
  buttonText?: string | null;
  language?: WidgetLanguage;
  watchEnabled?: boolean;
}

export interface WidgetEnquiryInput {
  name: string;
  phone: string;
  message?: string;
  page?: string;
  /** Honeypot: hidden in the form; bots fill it. */
  website?: string;
  /** How long the form was open: people take more than a moment. */
  elapsedMs?: number;
  preview?: boolean;
}

type Widget = typeof websiteWidgets.$inferSelect;

const ENQUIRIES_PER_VISITOR = 5; // per 10 minutes
const ENQUIRIES_PER_DAY = 100; // per website
const MIN_FORM_MS = 2500;
const WEEK_MS = 7 * 86_400_000;
const digits = (v: string) => (v || '').replace(/\D/g, '');

/**
 * G7.5: one script tag on the business's own website adds a tracked WhatsApp button and an
 * enquiry form, so enquiries from any website land in Leadhood and count in Performance; and
 * the website is re-checked every week, with a note to the owner when something got worse.
 */
@Injectable()
export class WebsiteWidgetService {
  private readonly logger = new Logger(WebsiteWidgetService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly links: MarketingLinksService,
    private readonly checks: WebsiteCheckService,
    private readonly notifications: NotificationsService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leads: LeadsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private apiBase() {
    return (
      (this.config.get<string>('API_PUBLIC_URL') || '').trim() ||
      (this.config.get<string>('BACKEND_URL') || '').trim() ||
      'http://localhost:4000'
    ).replace(/\/$/, '');
  }

  /** For the WhatsApp message of a new tracked link (only used the first time). */
  private async businessName(organizationId: string) {
    const [profile] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    if (profile?.name?.trim()) return profile.name.trim();
    const [org] = await this.db
      .select({ slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    return (org?.slug ?? '').replace(/[-_]+/g, ' ').trim() || null;
  }

  /** The business's website as Leadhood knows it: the latest check, else a connected site. */
  private async knownWebsite(organizationId: string): Promise<string | null> {
    const [check] = await this.db
      .select({ report: websiteChecks.report, url: websiteChecks.url })
      .from(websiteChecks)
      .where(
        and(
          eq(websiteChecks.organizationId, organizationId),
          eq(websiteChecks.status, 'done'),
        ),
      )
      .orderBy(desc(websiteChecks.createdAt))
      .limit(1);
    if (check)
      return (check.report as WebsiteReport | null)?.finalUrl ?? check.url;
    const [conn] = await this.db
      .select({ siteUrl: websiteConnections.siteUrl })
      .from(websiteConnections)
      .where(eq(websiteConnections.organizationId, organizationId));
    return conn?.siteUrl ?? null;
  }

  private async row(organizationId: string): Promise<Widget> {
    const [existing] = await this.db
      .select()
      .from(websiteWidgets)
      .where(eq(websiteWidgets.organizationId, organizationId));
    if (existing) return existing;
    await this.db
      .insert(websiteWidgets)
      .values({
        organizationId,
        publicKey: randomBytes(18).toString('base64url'),
        siteUrl: await this.knownWebsite(organizationId),
      })
      .onConflictDoNothing();
    const [created] = await this.db
      .select()
      .from(websiteWidgets)
      .where(eq(websiteWidgets.organizationId, organizationId));
    return created;
  }

  private async view(w: Widget) {
    const link = w.buttonEnabled
      ? await this.links.ownWebsiteLink(
          w.organizationId,
          await this.businessName(w.organizationId),
        )
      : null;
    const src = `${this.apiBase()}/api/embed/${w.publicKey}.js`;
    return {
      siteUrl: w.siteUrl,
      buttonEnabled: w.buttonEnabled,
      formEnabled: w.formEnabled,
      position: w.position,
      buttonText: w.buttonText,
      language: w.language,
      watchEnabled: w.watchEnabled,
      lastSeenAt: w.lastSeenAt,
      lastSeenPage: w.lastSeenPage,
      lastWatchAt: w.lastWatchAt,
      scriptSrc: src,
      scriptTag: `<script src="${src}" async></script>`,
      /** False when the business has no WhatsApp number yet: the button can't show. */
      whatsappReady: !w.buttonEnabled || Boolean(link),
    };
  }

  async settings(organizationId: string) {
    return this.view(await this.row(organizationId));
  }

  async update(organizationId: string, input: WidgetSettingsInput) {
    const w = await this.row(organizationId);
    let siteUrl = w.siteUrl;
    if (input.siteUrl !== undefined) {
      if (input.siteUrl === null || !input.siteUrl.trim()) siteUrl = null;
      else {
        const url = checkableUrl(input.siteUrl);
        if (!url)
          throw new BadRequestException(
            'Enter your website address, like www.yourbusiness.com',
          );
        siteUrl = url.toString().slice(0, 500);
      }
    }
    const [saved] = await this.db
      .update(websiteWidgets)
      .set({
        siteUrl,
        ...(input.buttonEnabled !== undefined
          ? { buttonEnabled: input.buttonEnabled }
          : {}),
        ...(input.formEnabled !== undefined
          ? { formEnabled: input.formEnabled }
          : {}),
        ...(input.position ? { position: input.position } : {}),
        ...(input.buttonText !== undefined
          ? { buttonText: input.buttonText?.trim().slice(0, 40) || null }
          : {}),
        ...(input.language ? { language: input.language } : {}),
        ...(input.watchEnabled !== undefined
          ? { watchEnabled: input.watchEnabled }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(websiteWidgets.id, w.id))
      .returning();
    return this.view(saved);
  }

  // ---------------------------------------------------------------- public script

  private async byKey(key: string) {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(key)) return null;
    const [w] = await this.db
      .select()
      .from(websiteWidgets)
      .where(eq(websiteWidgets.publicKey, key));
    return w ?? null;
  }

  /** The script for a key, or null for an unknown key. `referer` is the page that loaded it. */
  async script(key: string, referer: string | null, preview: boolean) {
    const w = await this.byKey(key);
    if (!w) return null;
    const link = w.buttonEnabled
      ? await this.links.ownWebsiteLink(
          w.organizationId,
          await this.businessName(w.organizationId),
        )
      : null;
    if (!preview && referer && w.siteUrl && sameHost(referer, w.siteUrl)) {
      // Installed: remember where (at most once an hour).
      const fresh = await this.redis
        .setIfNotExists(`widget:seen:${w.id}`, '1', 3600)
        .catch(() => false);
      if (fresh) {
        await this.db
          .update(websiteWidgets)
          .set({ lastSeenAt: new Date(), lastSeenPage: referer.slice(0, 1000) })
          .where(eq(websiteWidgets.id, w.id));
      }
    }
    return widgetScript({
      whatsapp: link?.url ?? null,
      endpoint: w.formEnabled
        ? `${this.apiBase()}/api/embed/${w.publicKey}/enquiry`
        : null,
      position: w.position,
      buttonText: w.buttonText,
      language: w.language,
      preview,
    });
  }

  private async rateLimited(key: string, limit: number, seconds: number) {
    try {
      const client = this.redis.getClient();
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, seconds);
      return n > limit;
    } catch {
      return false; // Redis down: don't lose real enquiries
    }
  }

  /** The form on the business's website → a lead, attributed to "your own website". */
  async enquiry(
    key: string,
    input: WidgetEnquiryInput,
    ip: string,
    origin: string | null,
  ) {
    const w = await this.byKey(key);
    if (!w || !w.formEnabled) throw new NotFoundException('Form not found');
    // Bots: the hidden field filled, or sent the moment the form opened. Pretend success.
    if (input.website?.trim() || (input.elapsedMs ?? 0) < MIN_FORM_MS) {
      return { ok: true };
    }
    // Only from the business's own website (or Leadhood's preview, which sends nothing).
    if (
      !input.preview &&
      !(origin && w.siteUrl && sameHost(origin, w.siteUrl))
    ) {
      throw new BadRequestException(
        'This form only works on the business’s own website',
      );
    }
    if (
      (await this.rateLimited(
        `widget:rl:${w.id}:${ip}`,
        ENQUIRIES_PER_VISITOR,
        600,
      )) ||
      (await this.rateLimited(
        `widget:rl:${w.id}:day`,
        ENQUIRIES_PER_DAY,
        86_400,
      ))
    ) {
      throw new BadRequestException(
        'Too many messages. Please try again later.',
      );
    }
    const name = (input.name || '').trim().slice(0, 120);
    const phone = digits(input.phone);
    if (!name) throw new BadRequestException('Please enter your name');
    if (phone.length < 7 || phone.length > 15) {
      throw new BadRequestException('Please enter a valid phone number');
    }
    if (input.preview) return { ok: true, preview: true };

    let leadId: string | null = null;
    try {
      const lead = (await this.leads.create(w.organizationId, null, {
        name,
        phone,
        source: 'own_website',
        customerData: {
          websiteMessage: (input.message || '').trim().slice(0, 2000),
          websitePage: (input.page || '').slice(0, 1000),
          websiteSubmittedAt: new Date().toISOString(),
        },
      })) as { id?: string } | null;
      leadId = lead?.id ?? null;
    } catch (err) {
      // The phone already belongs to an agent's lead: the enquiry still reached the team.
      if (!(err instanceof ConflictException)) throw err;
    }
    if (leadId) {
      const link = await this.links.ownWebsiteLink(
        w.organizationId,
        await this.businessName(w.organizationId),
      );
      if (link) {
        await this.db
          .insert(marketingAttributions)
          .values({
            organizationId: w.organizationId,
            leadId,
            linkId: link.id,
            code: link.code,
            channel: 'own_website',
            leadState: 'new_lead',
          })
          .onConflictDoNothing();
      }
    }
    return { ok: true };
  }

  // ---------------------------------------------------------------- weekly re-check

  /** The weekly job: re-check each watched website and tell the owner what got worse. */
  async watchDue(now = new Date()) {
    const due = await this.db
      .select()
      .from(websiteWidgets)
      .where(
        and(
          eq(websiteWidgets.watchEnabled, true),
          isNotNull(websiteWidgets.siteUrl),
          or(
            isNull(websiteWidgets.lastWatchAt),
            lt(
              websiteWidgets.lastWatchAt,
              new Date(now.getTime() - WEEK_MS + 3_600_000),
            ),
          ),
        ),
      );
    let checked = 0;
    let alerted = 0;
    for (const w of due) {
      try {
        const result = await this.watchOne(w, now);
        if (result === null) continue;
        checked += 1;
        if (result) alerted += 1;
      } catch (err) {
        this.logger.warn(
          `Weekly check failed for ${w.organizationId}: ${(err as Error).message}`,
        );
      }
    }
    return { checked, alerted, of: due.length };
  }

  /** True when the owner was told something; null when the check couldn't run now. */
  async watchOne(w: Widget, now = new Date()): Promise<boolean | null> {
    const [previous] = await this.db
      .select({ report: websiteChecks.report, url: websiteChecks.url })
      .from(websiteChecks)
      .where(
        and(
          eq(websiteChecks.organizationId, w.organizationId),
          eq(websiteChecks.status, 'done'),
          sql`${websiteChecks.report} IS NOT NULL`,
        ),
      )
      .orderBy(desc(websiteChecks.createdAt))
      .limit(1);
    const before =
      previous && sameHost(previous.url, w.siteUrl!)
        ? (previous.report as unknown as WebsiteReport)
        : null;
    const current = await this.checks.runWeekly(w.organizationId, w.siteUrl!);
    if (!current) return null;
    await this.db
      .update(websiteWidgets)
      .set({ lastWatchAt: now })
      .where(eq(websiteWidgets.id, w.id));

    const seenRecently =
      w.lastSeenAt !== null &&
      now.getTime() - w.lastSeenAt.getTime() < 2 * WEEK_MS;
    const changes = watchChanges(
      before,
      current.status === 'done'
        ? (current.report as unknown as WebsiteReport)
        : null,
      seenRecently || before?.widget === true,
    );
    if (!changes.length) return false;

    const owners = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, w.organizationId),
          sql`${organizationMemberships.role} IN ('owner', 'admin')`,
        ),
      );
    for (const { userId } of owners) {
      await this.notifications
        .createNotification(
          w.organizationId,
          userId,
          'Your website needs a look',
          watchMessage(changes).slice(0, 500),
          'workflow_alert',
          { event: 'website_watch', link: '/dashboard/website/check' },
        )
        .catch((err: Error) =>
          this.logger.warn(`Weekly check note not sent: ${err.message}`),
        );
    }
    return true;
  }
}
