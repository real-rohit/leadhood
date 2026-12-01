/**
 * Auto-ask: a vendor product saved with no rate gets a private WhatsApp message to the vendor asking
 * for it. The vendor's reply is read by the vendor chat AI (collect mode, record_vendor_offering),
 * which fills the rate. Group posts are never answered here: this goes to the vendor, not the group.
 *
 * Safety: org switch autoAskRates (default on) · only products saved from RATE_ASK_SINCE · 9:00-20:00
 * in the org time zone · at most 3 asks per vendor, 3 days apart · 25 vendors per org per day · skips an
 * active chat · stops by itself once every product has a rate. Workers only.
 */
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, forwardRef } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { messages } from '../../core/database/schema/conversations.js';
import { vendorOfferings } from '../../core/database/schema/vendors.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { InboxService } from '../inbox/inbox.service.js';
import { VendorsService } from './vendors.service.js';
import { vendorWorkersDisabled } from './vendor-suite.types.js';
import {
  RATE_ASK_DAILY_CAP,
  RATE_ASK_GAP_DAYS,
  RATE_ASK_MAX_PER_VENDOR,
  RATE_ASK_MAX_PRODUCTS,
  RATE_ASK_QUIET_CHAT_MIN,
  RATE_ASK_SINCE,
  buildRateAskMessage,
  withinRateAskHours,
} from './vendor-rate-ask.util.js';

const TICK_MS = 15 * 60_000;
const FIRST_DELAY_MS = 5 * 60_000;

interface Candidate {
  vendor_id: string;
  organization_id: string;
  company: string | null;
  contact_name: string | null;
  lead_name: string | null;
  conversation_id: string;
}

@Injectable()
export class VendorRateAskService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VendorRateAskService.name);
  private first: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly dbService: DatabaseService,
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors: VendorsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  onModuleInit(): void {
    if (vendorWorkersDisabled()) return;
    this.first = setTimeout(() => void this.tick(), FIRST_DELAY_MS);
    this.first.unref?.();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  /** One pass: ask every due vendor. Returns how many vendors were messaged. */
  async tick(): Promise<number> {
    if (vendorWorkersDisabled() || this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      const candidates = (await this.db.execute(sql`
        SELECT vp.id AS vendor_id, vp.organization_id, vp.company, vp.contact_name, l.name AS lead_name,
               l.conversation_id
        FROM vendor_profiles vp
        JOIN leads l ON l.id = vp.lead_id AND l.deleted_at IS NULL
        WHERE vp.status = 'active' AND vp.merged_into_id IS NULL AND vp.vendor_kind = 'goods'
          AND (vp.verdict IS NULL OR vp.verdict = 'goods_vendor')
          AND l.conversation_id IS NOT NULL
          AND vp.rate_ask_count < ${RATE_ASK_MAX_PER_VENDOR}
          AND (vp.rate_ask_at IS NULL OR vp.rate_ask_at < now() - make_interval(days => ${RATE_ASK_GAP_DAYS}))
          AND EXISTS (
            SELECT 1 FROM vendor_offerings o
            WHERE o.vendor_id = vp.id AND o.rate IS NULL AND o.status <> 'rejected'
              AND o.created_at >= ${RATE_ASK_SINCE}::timestamptz
          )
        ORDER BY vp.rate_ask_at NULLS FIRST, vp.created_at
        LIMIT 100
      `)) as unknown as Candidate[];
      const orgOn = new Map<string, boolean>();
      const orgHours = new Map<string, boolean>();
      const orgToday = new Map<string, number>();
      for (const c of candidates) {
        const org = c.organization_id;
        try {
          if (!orgOn.has(org)) orgOn.set(org, (await this.vendors.getSuiteSettings(org)).autoAskRates);
          if (!orgOn.get(org)) continue;
          if (!orgHours.has(org)) orgHours.set(org, withinRateAskHours(new Date(), await loadOrgTimezone(this.db as any, org)));
          if (!orgHours.get(org)) continue;
          if (!orgToday.has(org)) orgToday.set(org, await this.askedToday(org));
          if ((orgToday.get(org) ?? 0) >= RATE_ASK_DAILY_CAP) continue;
          if (await this.askOne(c)) {
            sent++;
            orgToday.set(org, (orgToday.get(org) ?? 0) + 1);
          }
        } catch (err) {
          this.logger.warn(`vendor rate ask failed for vendor ${c.vendor_id}: ${String((err as Error)?.message || err)}`);
        }
      }
      if (sent) this.logger.log(`vendor rate ask: ${sent} vendor(s) asked for missing rates`);
    } catch (err) {
      this.logger.warn(`vendor rate ask tick failed: ${String((err as Error)?.message || err)}`);
    } finally {
      this.running = false;
    }
    return sent;
  }

  private async askedToday(org: string): Promise<number> {
    const rows = (await this.db.execute(sql`
      SELECT count(*)::int AS n FROM vendor_profiles
      WHERE organization_id = ${org} AND rate_ask_at >= now() - interval '24 hours'
    `)) as unknown as Array<{ n: number | string }>;
    return Number(rows[0]?.n) || 0;
  }

  /** True when the vendor was messaged. */
  private async askOne(c: Candidate): Promise<boolean> {
    // An active chat (the vendor or we wrote recently) is left alone until the next pass.
    const [last] = await this.db
      .select({ at: messages.createdAt })
      .from(messages)
      .where(and(eq(messages.conversationId, c.conversation_id), eq(messages.isInternal, false)))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    if (last?.at && Date.now() - new Date(last.at).getTime() < RATE_ASK_QUIET_CHAT_MIN * 60_000) return false;

    const products = await this.db
      .select({
        name: vendorOfferings.rawName,
        grade: vendorOfferings.grade,
        sizes: vendorOfferings.sizes,
        thickness: vendorOfferings.thickness,
      })
      .from(vendorOfferings)
      .where(
        and(
          eq(vendorOfferings.vendorId, c.vendor_id),
          isNull(vendorOfferings.rate),
          ne(vendorOfferings.status, 'rejected'),
          sql`${vendorOfferings.createdAt} >= ${RATE_ASK_SINCE}::timestamptz`,
        ),
      )
      .orderBy(asc(vendorOfferings.createdAt))
      .limit(RATE_ASK_MAX_PRODUCTS);
    if (!products.length) return false;

    // Claim first (atomic: a second worker or a re-run cannot ask the same vendor twice).
    const claimed = (await this.db.execute(sql`
      UPDATE vendor_profiles SET rate_ask_at = now(), rate_ask_count = rate_ask_count + 1
      WHERE id = ${c.vendor_id} AND rate_ask_count < ${RATE_ASK_MAX_PER_VENDOR}
        AND (rate_ask_at IS NULL OR rate_ask_at < now() - make_interval(days => ${RATE_ASK_GAP_DAYS}))
      RETURNING id
    `)) as unknown as unknown[];
    if (!claimed.length) return false;

    const body = buildRateAskMessage(c.contact_name || c.company || c.lead_name, products);
    try {
      const inbox = this.moduleRef.get(InboxService, { strict: false });
      await inbox.sendMessage(c.organization_id, 'system', c.conversation_id, body, {
        vendorRateAsk: true,
        vendorId: c.vendor_id,
      });
      return true;
    } catch (err) {
      // Not sent (e.g. the chat cannot be messaged): the try does not count; retry after the gap.
      await this.db.execute(sql`
        UPDATE vendor_profiles SET rate_ask_count = greatest(rate_ask_count - 1, 0) WHERE id = ${c.vendor_id}
      `);
      this.logger.warn(`vendor rate ask not sent (vendor ${c.vendor_id}): ${String((err as Error)?.message || err)}`);
      return false;
    }
  }
}
