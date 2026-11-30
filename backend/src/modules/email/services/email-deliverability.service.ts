import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createVerify } from 'crypto';
import { and, desc, eq, gte, ilike, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailDomains,
  emailEvents,
  emailSendCounters,
  emailSuppressions,
} from '../../../core/database/schema/email.js';
import { normalizeEmailAddress } from '../utils/email-address.util.js';
import {
  mailServerConfig,
  sesConfig,
} from '../utils/mail-server-config.util.js';
import {
  isSnsHostUrl,
  parseSesEvent,
  ratePct,
  snsSignatureAlgorithm,
  snsStringToSign,
  suppressionReasonFor,
  type ParsedMailEvent,
  type SnsEnvelope,
} from '../utils/ses.util.js';
import { canManageOrgMail, type EmailActor } from './email-admin.service.js';

export type DeliveryStats = {
  days: number;
  sent: number;
  delivered: number;
  bounces: number;
  complaints: number;
  bounceRate: number | null;
  complaintRate: number | null;
};

const RATE_DAYS = 30;

/**
 * Bounces, complaints and limits for mail that leaves our server:
 * - email_events (our send record + SES/SNS notifications),
 * - the org's do-not-send list (email_suppressions), checked before every send,
 * - the per-org daily cap (email_send_counters).
 */
@Injectable()
export class EmailDeliverabilityService {
  private readonly logger = new Logger(EmailDeliverabilityService.name);
  private readonly certCache = new Map<string, string>();
  /** Specs replace this (no network). */
  fetchText: (url: string) => Promise<string> = async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
    return res.text();
  };

  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  // ---------- before a send ----------

  /** Which of these addresses the org must not mail (address → reason). */
  async suppressedAmong(
    organizationId: string,
    addresses: string[],
  ): Promise<Map<string, string>> {
    if (!addresses.length) return new Map();
    const rows = await this.db
      .select({
        address: emailSuppressions.address,
        reason: emailSuppressions.reason,
      })
      .from(emailSuppressions)
      .where(
        and(
          eq(emailSuppressions.organizationId, organizationId),
          inArray(emailSuppressions.address, addresses),
        ),
      );
    return new Map(rows.map((r) => [r.address, r.reason]));
  }

  /**
   * Reserve `count` mails of today's cap. false = over the cap (nothing reserved).
   * One atomic upsert, so parallel sends can't both slip past the limit.
   */
  async reserveDailyQuota(
    organizationId: string,
    count: number,
    cap = mailServerConfig().dailyCapPerOrg,
    now = new Date(),
  ): Promise<{ ok: boolean; sent: number; cap: number }> {
    if (!cap || count <= 0) return { ok: true, sent: 0, cap };
    const day = now.toISOString().slice(0, 10);
    const [row] = await this.db
      .insert(emailSendCounters)
      .values({ organizationId, day, sent: count })
      .onConflictDoUpdate({
        target: [emailSendCounters.organizationId, emailSendCounters.day],
        set: { sent: sql`${emailSendCounters.sent} + ${count}` },
      })
      .returning({ sent: emailSendCounters.sent });
    if (row.sent <= cap) return { ok: true, sent: row.sent, cap };
    await this.releaseDailyQuota(organizationId, count, now);
    return { ok: false, sent: row.sent - count, cap };
  }

  async releaseDailyQuota(
    organizationId: string,
    count: number,
    now = new Date(),
  ) {
    if (count <= 0) return;
    const day = now.toISOString().slice(0, 10);
    await this.db
      .update(emailSendCounters)
      .set({ sent: sql`GREATEST(${emailSendCounters.sent} - ${count}, 0)` })
      .where(
        and(
          eq(emailSendCounters.organizationId, organizationId),
          eq(emailSendCounters.day, day),
        ),
      );
  }

  /** Our own "sent" record per recipient (the denominator of the rates). */
  async recordSent(input: {
    organizationId: string | null;
    domain: string;
    recipients: string[];
    messageId: string;
    providerMessageId: string | null;
    provider: string;
  }) {
    if (!input.recipients.length) return;
    await this.db
      .insert(emailEvents)
      .values(
        input.recipients.map((recipient) => ({
          organizationId: input.organizationId,
          domain: input.domain,
          type: 'send',
          recipient,
          messageId: input.messageId,
          providerMessageId: input.providerMessageId,
          provider: input.provider,
        })),
      )
      .onConflictDoNothing();
  }

  // ---------- SES → SNS webhook ----------

  /**
   * One SNS POST. Verifies the signature (certificate from an SNS host only) and the topic
   * (EMAIL_SES_SNS_TOPIC_ARNS), confirms subscriptions, stores events and suppressions.
   */
  async handleSns(
    body: string,
  ): Promise<{ ok: true; events?: number; confirmed?: boolean }> {
    let msg: SnsEnvelope;
    try {
      msg = JSON.parse(body);
    } catch {
      throw new BadRequestException('Not an SNS message');
    }
    if (!msg || typeof msg !== 'object' || !msg.Type || !msg.Signature)
      throw new BadRequestException('Not an SNS message');
    const allowed = sesConfig().snsTopicArns;
    if (!allowed.length || !allowed.includes(msg.TopicArn)) {
      this.logger.warn(
        `SNS message from a topic we do not accept: ${msg.TopicArn}`,
      );
      throw new ForbiddenException('Topic not accepted');
    }
    if (!(await this.verifySnsSignature(msg)))
      throw new ForbiddenException('Bad SNS signature');

    if (msg.Type === 'SubscriptionConfirmation') {
      if (!isSnsHostUrl(msg.SubscribeURL))
        throw new BadRequestException('Bad SubscribeURL');
      await this.fetchText(msg.SubscribeURL!);
      this.logger.log(`SNS subscription confirmed for ${msg.TopicArn}`);
      return { ok: true, confirmed: true };
    }
    if (msg.Type !== 'Notification') return { ok: true };
    let payload: unknown;
    try {
      payload = JSON.parse(msg.Message);
    } catch {
      return { ok: true, events: 0 };
    }
    const events = parseSesEvent(payload);
    await this.storeEvents(events, payload as Record<string, unknown>);
    return { ok: true, events: events.length };
  }

  async verifySnsSignature(msg: SnsEnvelope): Promise<boolean> {
    const algorithm = snsSignatureAlgorithm(String(msg.SignatureVersion));
    if (!algorithm || !isSnsHostUrl(msg.SigningCertURL, true)) return false;
    let cert = this.certCache.get(msg.SigningCertURL);
    if (!cert) {
      cert = await this.fetchText(msg.SigningCertURL);
      if (!cert.includes('BEGIN CERTIFICATE')) return false;
      this.certCache.set(msg.SigningCertURL, cert);
    }
    try {
      return createVerify(algorithm)
        .update(snsStringToSign(msg), 'utf8')
        .verify(cert, msg.Signature, 'base64');
    } catch {
      return false;
    }
  }

  /** Events → email_events (idempotent) and, for hard bounces / complaints, the suppression list. */
  async storeEvents(
    events: ParsedMailEvent[],
    payload?: Record<string, unknown>,
  ) {
    for (const e of events) {
      const organizationId = e.organizationId || (await this.orgOfMail(e));
      const [row] = await this.db
        .insert(emailEvents)
        .values({
          organizationId,
          domain: e.fromDomain,
          type: e.type,
          recipient: e.recipient,
          messageId: e.messageId,
          providerMessageId: e.providerMessageId,
          provider: 'ses',
          bounceType: e.bounceType || null,
          bounceSubType: e.bounceSubType || null,
          detail: e.detail ? String(e.detail).slice(0, 2000) : null,
          payload: payload || null,
          occurredAt: e.occurredAt,
        })
        .onConflictDoNothing()
        .returning({ id: emailEvents.id });
      const reason = suppressionReasonFor(e.type);
      if (reason && organizationId) {
        await this.db
          .insert(emailSuppressions)
          .values({
            organizationId,
            address: e.recipient,
            reason,
            detail: e.detail ? String(e.detail).slice(0, 2000) : null,
            eventId: row?.id || null,
          })
          .onConflictDoNothing();
      }
    }
  }

  /** The org that sent it: our send record by SES id, else the From domain's org. */
  private async orgOfMail(e: ParsedMailEvent): Promise<string | null> {
    if (e.providerMessageId) {
      const [sent] = await this.db
        .select({ organizationId: emailEvents.organizationId })
        .from(emailEvents)
        .where(
          and(
            eq(emailEvents.providerMessageId, e.providerMessageId),
            eq(emailEvents.type, 'send'),
          ),
        )
        .limit(1);
      if (sent?.organizationId) return sent.organizationId;
    }
    if (e.fromDomain) {
      const [d] = await this.db
        .select({ organizationId: emailDomains.organizationId })
        .from(emailDomains)
        .where(eq(emailDomains.domain, e.fromDomain))
        .limit(1);
      if (d?.organizationId) return d.organizationId;
    }
    return null;
  }

  // ---------- owner views ----------

  /** Sent / bounce / complaint counts of the last 30 days, for the org and per From domain. */
  async stats(organizationId: string, now = new Date()) {
    const since = new Date(now.getTime() - RATE_DAYS * 86_400_000);
    const rows = await this.db
      .select({
        domain: emailEvents.domain,
        type: emailEvents.type,
        n: sql<number>`count(*)::int`,
      })
      .from(emailEvents)
      .where(
        and(
          eq(emailEvents.organizationId, organizationId),
          gte(emailEvents.occurredAt, since),
        ),
      )
      .groupBy(emailEvents.domain, emailEvents.type);
    const byDomain = new Map<string, Record<string, number>>();
    const total: Record<string, number> = {};
    for (const r of rows) {
      const d = r.domain || '';
      const m = byDomain.get(d) || {};
      m[r.type] = (m[r.type] || 0) + Number(r.n);
      byDomain.set(d, m);
      total[r.type] = (total[r.type] || 0) + Number(r.n);
    }
    const shape = (m: Record<string, number>): DeliveryStats => {
      const sent = m.send || 0;
      return {
        days: RATE_DAYS,
        sent,
        delivered: m.delivery || 0,
        bounces: m.bounce || 0,
        complaints: m.complaint || 0,
        bounceRate: ratePct(m.bounce || 0, sent),
        complaintRate: ratePct(m.complaint || 0, sent),
      };
    };
    return {
      total: shape(total),
      byDomain: Object.fromEntries(
        [...byDomain.entries()].map(([d, m]) => [d, shape(m)]),
      ),
    };
  }

  async listSuppressions(
    actor: EmailActor,
    opts: {
      organizationId?: string;
      search?: string;
      reason?: string;
      limit?: number;
      page?: number;
    } = {},
  ) {
    const orgId = this.ownerOrg(actor, opts.organizationId);
    const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    const page = Math.max(Number(opts.page) || 1, 1);
    const where = and(
      eq(emailSuppressions.organizationId, orgId),
      opts.search?.trim()
        ? ilike(
            emailSuppressions.address,
            `%${opts.search.trim().toLowerCase()}%`,
          )
        : undefined,
      opts.reason && ['bounce', 'complaint', 'manual'].includes(opts.reason)
        ? eq(emailSuppressions.reason, opts.reason)
        : undefined,
    );
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: emailSuppressions.id,
          address: emailSuppressions.address,
          reason: emailSuppressions.reason,
          detail: emailSuppressions.detail,
          createdAt: emailSuppressions.createdAt,
        })
        .from(emailSuppressions)
        .where(where)
        .orderBy(desc(emailSuppressions.createdAt))
        .limit(limit)
        .offset((page - 1) * limit),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(emailSuppressions)
        .where(where),
    ]);
    return {
      items,
      total: Number(total),
      page,
      limit,
      stats: (await this.stats(orgId)).total,
    };
  }

  /** Owner adds an address by hand (they asked not to be mailed). */
  async addSuppression(
    actor: EmailActor,
    input: { address: string; detail?: string | null; organizationId?: string },
  ) {
    const orgId = this.ownerOrg(actor, input.organizationId);
    const address = normalizeEmailAddress(input.address);
    if (!address) throw new BadRequestException('Enter a valid email address');
    await this.db
      .insert(emailSuppressions)
      .values({
        organizationId: orgId,
        address,
        reason: 'manual',
        detail: input.detail?.trim() || null,
      })
      .onConflictDoNothing();
    const [row] = await this.db
      .select()
      .from(emailSuppressions)
      .where(
        and(
          eq(emailSuppressions.organizationId, orgId),
          eq(emailSuppressions.address, address),
        ),
      )
      .limit(1);
    return row;
  }

  /** Owner removes an address: it gets mail again (a new hard bounce puts it back). */
  async removeSuppression(actor: EmailActor, id: string) {
    const [row] = await this.db
      .select()
      .from(emailSuppressions)
      .where(eq(emailSuppressions.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('Suppressed address not found');
    if (!canManageOrgMail(actor, row.organizationId))
      throw new ForbiddenException();
    await this.db.delete(emailSuppressions).where(eq(emailSuppressions.id, id));
    return { removed: true, address: row.address, reason: row.reason };
  }

  private ownerOrg(actor: EmailActor, organizationId?: string): string {
    const orgId =
      (actor.isSuperAdmin && organizationId) || actor.organizationId;
    if (!orgId || !canManageOrgMail(actor, orgId))
      throw new ForbiddenException(
        'Only the org owner can see the do-not-send list.',
      );
    return orgId;
  }
}
