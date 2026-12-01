import {
  Inject,
  Injectable,
  Logger,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { conversations } from '../../core/database/schema/conversations.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { InboxService } from '../inbox/inbox.service.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import {
  CHECK_BATCH_GAP_MS,
  CHECK_BATCH_SIZE,
  CHECK_MAX_PER_RUN,
  NOT_ON_WHATSAPP_LABEL,
  RECHECK_AFTER_SECONDS,
  checkableNumber,
  clampScanWindowMinutes,
  hasNotOnWhatsappLabel,
  looksLikeNotOnWhatsapp,
  presenceFromCheck,
  recheckKey,
  withNotOnWhatsappLabel,
  withoutNotOnWhatsappLabel,
  type WhatsappPresence,
} from './utils/not-on-whatsapp.util.js';
import { resolveFollowupPolicy } from './utils/resolve-followup-policy.util.js';

type Candidate = {
  conversationId: string;
  leadId: string | null;
  leadName: string | null;
  phone: string;
  lastError: string | null;
};

export type NotOnWhatsappScanResult = {
  organizationId: string;
  dryRun: boolean;
  windowMinutes: number;
  candidates: number;
  checked: number;
  tagged: number;
  onWhatsapp: number;
  unknown: number;
  /** Checked recently (answer remembered) — not asked again this run. */
  recentlyChecked: number;
  untagged: number;
  /** Why nothing was checked (no connected number…), when that happened. */
  skippedReason?: string;
  /** Up to 50 chats that got (or in a dry run would get) the tag. */
  sample: Array<{
    conversationId: string;
    leadId: string | null;
    leadName: string | null;
    phone: string;
    lastError: string | null;
  }>;
};

/**
 * Tags chats + leads `Not in WhatsApp` — only after WhatsApp itself confirms the number has no
 * account. A failed send only nominates the chat; see utils/not-on-whatsapp.util for the rules.
 */
@Injectable()
export class NotOnWhatsappTaggerService {
  private readonly logger = new Logger(NotOnWhatsappTaggerService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => InboxService))
    private readonly inbox: InboxService,
    @Optional() private readonly evolution?: EvolutionApiClient,
    @Optional() private readonly redis?: RedisService,
  ) {}

  /** Background run (every 15 min): only orgs that switched it on (followupPolicy.notOnWhatsappAutoTag). */
  async runAll(): Promise<void> {
    const orgs = await this.db.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations);
    for (const org of orgs) {
      const settings = (org.settings as Record<string, unknown>) || {};
      if (!resolveFollowupPolicy(settings).notOnWhatsappAutoTag) continue;
      try {
        const r = await this.scanOrg(org.id, { sinceMinutes: 120 });
        if (r.tagged || r.untagged) {
          this.logger.log(
            `Org ${org.id}: Not in WhatsApp tagged ${r.tagged}, removed ${r.untagged} (checked ${r.checked}).`,
          );
        }
      } catch (err: any) {
        this.logger.error(
          `Not-in-WhatsApp scan failed for org ${org.id}: ${err?.message || err}`,
        );
      }
    }
  }

  /**
   * One org. `sinceDays` (max 180) is for a backfill over old failures; `dryRun` runs the
   * WhatsApp check (read-only) but writes no tag.
   */
  async scanOrg(
    organizationId: string,
    opts: { sinceMinutes?: number; sinceDays?: number; dryRun?: boolean } = {},
  ): Promise<NotOnWhatsappScanResult> {
    const windowMinutes = clampScanWindowMinutes(opts);
    const dryRun = !!opts.dryRun;
    const result: NotOnWhatsappScanResult = {
      organizationId,
      dryRun,
      windowMinutes,
      candidates: 0,
      checked: 0,
      tagged: 0,
      onWhatsapp: 0,
      unknown: 0,
      recentlyChecked: 0,
      untagged: 0,
      sample: [],
    };
    if (this.running.has(organizationId)) {
      result.skippedReason = 'a scan is already running for this organization';
      return result;
    }
    this.running.add(organizationId);
    try {
      result.untagged = await this.removeTagWhereCustomerWrote(
        organizationId,
        windowMinutes,
        dryRun,
      );

      // The checking number first: without one, the (heavy) candidate query is not worth running.
      const checker = await this.pickCheckerInstance(organizationId);
      if (!checker.instanceName) {
        result.skippedReason = checker.reason;
        return result;
      }
      const instanceName = checker.instanceName;

      const found = await this.findCandidates(organizationId, windowMinutes);
      result.candidates = found.length;
      const candidates = await this.dropRecentlyChecked(organizationId, found);
      result.recentlyChecked = found.length - candidates.length;
      if (!candidates.length) return result;

      for (let i = 0; i < candidates.length; i += CHECK_BATCH_SIZE) {
        if (i > 0) await sleep(CHECK_BATCH_GAP_MS);
        const batch = candidates.slice(i, i + CHECK_BATCH_SIZE);
        let answers: Array<{ number: string; exists: boolean; jid?: string }>;
        try {
          answers = await this.evolution!.checkWhatsappNumbers(
            instanceName,
            batch.map((c) => c.phone),
          );
        } catch (err: any) {
          // A broken check is never a "no": stop here, the next run retries.
          this.logger.warn(
            `WhatsApp number check failed on ${instanceName}: ${err?.response?.status || ''} ${err?.message || err}`,
          );
          result.unknown += candidates.length - i;
          result.skippedReason =
            'WhatsApp number check failed — remaining chats left untagged';
          break;
        }
        result.checked += batch.length;
        for (const c of batch) {
          const presence: WhatsappPresence = presenceFromCheck(
            c.phone,
            answers,
          );
          if (presence !== 'not_on_whatsapp') {
            if (presence === 'on_whatsapp') result.onWhatsapp++;
            else result.unknown++;
            await this.rememberCheck(organizationId, c.phone, presence);
            continue;
          }
          if (
            !dryRun &&
            !(await this.addTag(organizationId, c.conversationId))
          ) {
            continue; // the chat changed meanwhile (customer wrote / already tagged)
          }
          result.tagged++;
          if (result.sample.length < 50) {
            result.sample.push({
              conversationId: c.conversationId,
              leadId: c.leadId,
              leadName: c.leadName,
              phone: c.phone,
              lastError: c.lastError,
            });
          }
        }
      }
      return result;
    } finally {
      this.running.delete(organizationId);
    }
  }

  /**
   * Chats with a failed outbound WhatsApp message (or failed broadcast) in the window, where the
   * customer has never written to us on WhatsApp and the tag is not there yet. Chats whose error
   * hints "not on WhatsApp" are checked first.
   */
  private async findCandidates(
    organizationId: string,
    windowMinutes: number,
  ): Promise<Candidate[]> {
    const since = new Date(Date.now() - windowMinutes * 60_000);
    const label = NOT_ON_WHATSAPP_LABEL.toLowerCase();
    const rows = (await this.db.db.execute(sql`
      WITH failed AS (
        SELECT m.conversation_id AS conv_id,
               max(m.updated_at) AS failed_at,
               (array_agg(m.metadata->>'deliveryError' ORDER BY m.updated_at DESC))[1] AS err
        FROM messages m
        WHERE m.organization_id = ${organizationId}
          AND m.deleted_at IS NULL
          AND m.created_at >= ${since.toISOString()}::timestamptz
          AND m.sender_type <> 'customer'
          AND m.is_internal = false
          AND m.metadata->>'deliveryStatus' = 'failed'
          AND coalesce(m.metadata->>'channel', 'whatsapp') = 'whatsapp'
        GROUP BY m.conversation_id
        UNION ALL
        SELECT br.conversation_id AS conv_id,
               max(br.updated_at) AS failed_at,
               (array_agg(br.error ORDER BY br.updated_at DESC))[1] AS err
        FROM broadcast_recipients br
        WHERE br.organization_id = ${organizationId}
          AND br.conversation_id IS NOT NULL
          AND br.status = 'failed'
          AND br.updated_at >= ${since.toISOString()}::timestamptz
        GROUP BY br.conversation_id
      ),
      per_conv AS (
        SELECT conv_id, max(failed_at) AS failed_at,
               (array_agg(err ORDER BY failed_at DESC))[1] AS err
        FROM failed GROUP BY conv_id
      )
      SELECT c.id AS "conversationId",
             l.id AS "leadId",
             l.name AS "leadName",
             -- The number the failed message went to (not a second number saved on the lead).
             c.customer_phone AS phone,
             pc.err AS "lastError",
             pc.failed_at AS "failedAt"
      FROM per_conv pc
      JOIN conversations c ON c.id = pc.conv_id
      LEFT JOIN leads l ON l.conversation_id = c.id AND l.is_open AND l.deleted_at IS NULL
      WHERE c.organization_id = ${organizationId}
        AND c.deleted_at IS NULL
        AND c.blocked_at IS NULL
        AND c.merged_into_conversation_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(coalesce(c.labels, '[]'::jsonb)) lbl
          WHERE lower(trim(lbl)) = ${label}
        )
        -- Written to us on WhatsApp → they are on WhatsApp.
        AND NOT EXISTS (
          SELECT 1 FROM messages cm
          WHERE cm.conversation_id = c.id AND cm.deleted_at IS NULL
            AND cm.sender_type = 'customer'
            AND coalesce(cm.metadata->>'channel', 'whatsapp') = 'whatsapp'
        )
        -- Instagram / Messenger chats have no phone to check.
        AND NOT EXISTS (
          SELECT 1 FROM messages sm
          WHERE sm.conversation_id = c.id
            AND sm.metadata->>'channel' IN ('instagram', 'messenger')
        )
      ORDER BY pc.failed_at DESC
      LIMIT ${CHECK_MAX_PER_RUN * 3}
    `)) as unknown as Array<{
      conversationId: string;
      leadId: string | null;
      leadName: string | null;
      phone: string | null;
      lastError: string | null;
    }>;

    const out: Candidate[] = [];
    const seenPhones = new Set<string>();
    for (const r of rows) {
      const phone = checkableNumber(r.phone);
      if (!phone || seenPhones.has(phone)) continue;
      seenPhones.add(phone);
      out.push({
        conversationId: r.conversationId,
        leadId: r.leadId,
        leadName: r.leadName,
        phone,
        lastError: r.lastError,
      });
    }
    // Error-text hints first; the WhatsApp check still decides every one.
    out.sort(
      (a, b) =>
        Number(looksLikeNotOnWhatsapp(b.lastError)) -
        Number(looksLikeNotOnWhatsapp(a.lastError)),
    );
    return out.slice(0, CHECK_MAX_PER_RUN);
  }

  /** The tag comes off when the customer writes to us on WhatsApp after all. */
  private async removeTagWhereCustomerWrote(
    organizationId: string,
    windowMinutes: number,
    dryRun: boolean,
  ): Promise<number> {
    const since = new Date(Date.now() - windowMinutes * 60_000);
    const label = NOT_ON_WHATSAPP_LABEL.toLowerCase();
    const rows = (await this.db.db.execute(sql`
      SELECT c.id AS "conversationId", c.labels AS labels
      FROM conversations c
      WHERE c.organization_id = ${organizationId}
        AND c.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(coalesce(c.labels, '[]'::jsonb)) lbl
          WHERE lower(trim(lbl)) = ${label}
        )
        AND EXISTS (
          SELECT 1 FROM messages cm
          WHERE cm.conversation_id = c.id AND cm.deleted_at IS NULL
            AND cm.sender_type = 'customer'
            AND coalesce(cm.metadata->>'channel', 'whatsapp') = 'whatsapp'
            AND cm.created_at >= ${since.toISOString()}::timestamptz
        )
      LIMIT 500
    `)) as unknown as Array<{ conversationId: string; labels: unknown }>;
    if (dryRun) return rows.length;
    let removed = 0;
    for (const r of rows) {
      const labels = await this.currentLabels(organizationId, r.conversationId);
      if (!labels || !hasNotOnWhatsappLabel(labels)) continue;
      await this.inbox.updateLabels(
        organizationId,
        r.conversationId,
        withoutNotOnWhatsappLabel(labels),
      );
      removed++;
    }
    return removed;
  }

  /**
   * Adds the tag on the chat's labels as they are NOW (re-read right before the write, so a tag an
   * agent set while the check ran is kept), and only if the customer still has not written to us
   * on WhatsApp. False when nothing was written.
   */
  private async addTag(
    organizationId: string,
    conversationId: string,
  ): Promise<boolean> {
    const rows = (await this.db.db.execute(sql`
      SELECT c.labels AS labels,
             EXISTS (
               SELECT 1 FROM messages cm
               WHERE cm.conversation_id = c.id AND cm.deleted_at IS NULL
                 AND cm.sender_type = 'customer'
                 AND coalesce(cm.metadata->>'channel', 'whatsapp') = 'whatsapp'
             ) AS "customerWrote"
      FROM conversations c
      WHERE c.id = ${conversationId} AND c.organization_id = ${organizationId}
        AND c.deleted_at IS NULL
    `)) as unknown as Array<{ labels: unknown; customerWrote: boolean }>;
    const row = rows[0];
    if (!row || row.customerWrote || hasNotOnWhatsappLabel(row.labels)) {
      return false;
    }
    await this.inbox.updateLabels(
      organizationId,
      conversationId,
      withNotOnWhatsappLabel(row.labels),
    );
    return true;
  }

  private async currentLabels(
    organizationId: string,
    conversationId: string,
  ): Promise<unknown[] | null> {
    const [row] = await this.db.db
      .select({ labels: conversations.labels })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, organizationId),
        ),
      )
      .limit(1);
    return row ? row.labels : null;
  }

  /** Candidates whose number got an answer recently (remembered in Redis) are skipped. */
  private async dropRecentlyChecked(
    organizationId: string,
    candidates: Candidate[],
  ): Promise<Candidate[]> {
    if (!this.redis || !candidates.length) return candidates;
    try {
      const seen = await this.redis
        .getClient()
        .mget(...candidates.map((c) => recheckKey(organizationId, c.phone)));
      return candidates.filter((_, i) => !seen[i]);
    } catch (err: any) {
      this.logger.warn(
        `Not-in-WhatsApp recheck lookup failed: ${err?.message || err}`,
      );
      return candidates;
    }
  }

  private async rememberCheck(
    organizationId: string,
    phone: string,
    presence: Exclude<WhatsappPresence, 'not_on_whatsapp'>,
  ): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.set(
        recheckKey(organizationId, phone),
        presence,
        RECHECK_AFTER_SECONDS[presence],
      );
    } catch {
      // Best effort: without the memory the number is just asked again next run.
    }
  }

  /**
   * The Evolution number that asks WhatsApp. The one chosen in followupPolicy
   * (notOnWhatsappCheckerInstanceId) — and only that one — when set; otherwise the org's default
   * number, then any number not owned by a member. A member's own (personal) number is never used
   * unless it was chosen, because the lookups are load on that number.
   */
  private async pickCheckerInstance(
    organizationId: string,
  ): Promise<{ instanceName: string | null; reason?: string }> {
    if (!this.evolution) {
      return {
        instanceName: null,
        reason: 'Evolution is not set up on this server — nothing tagged',
      };
    }
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const chosenId = resolveFollowupPolicy(
      (org?.settings as Record<string, unknown>) || {},
    ).notOnWhatsappCheckerInstanceId;

    const rows = await this.db.db
      .select({
        id: whatsappInstances.id,
        providerInstanceId: whatsappInstances.providerInstanceId,
        ownedByUserId: whatsappInstances.ownedByUserId,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.provider, 'evolution'),
          eq(whatsappInstances.status, 'CONNECTED'),
        ),
      )
      .orderBy(
        desc(whatsappInstances.isDefault),
        asc(whatsappInstances.createdAt),
      );

    const pool = chosenId
      ? rows.filter((r) => r.id === chosenId)
      : rows.filter((r) => !r.ownedByUserId);
    for (const r of pool) {
      if (!r.providerInstanceId) continue;
      const state = String(
        await this.evolution.getConnectionState(r.providerInstanceId),
      ).toLowerCase();
      if (state === 'open') return { instanceName: r.providerInstanceId };
    }
    return {
      instanceName: null,
      reason: chosenId
        ? 'the chosen checker number is not connected — nothing tagged'
        : rows.length
          ? 'every connected number belongs to a team member — pick one under "Check with this number" to use it; nothing tagged'
          : 'no connected WhatsApp (Evolution) number to check with — nothing tagged',
    };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
