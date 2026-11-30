import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { forgetGroupSilence } from '../../block-bot/group-silence.js';
import { and, desc, eq, gte, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  whatsappGroupMessages,
  whatsappGroups,
} from '../../../core/database/schema/whatsapp_groups.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { isAgent } from '../../../core/auth/rbac/scope.util.js';
import type { RequestScope } from '../../../core/auth/rbac/scope.util.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import { WhatsappInstancesService } from './whatsapp-instances.service.js';
import {
  MessageNormalizer,
  type NormalizedGroupMessage,
  type NormalizedMessage,
} from '../normalization/message.normalizer.js';
import {
  evolutionGroupSubject,
  evolutionGroupWeAreAdmin,
  isWhatsAppGroupJid,
  participantIdentityJids,
  phoneDigits,
} from '../utils/whatsapp-group-admin.util.js';
import { MediaIngestService } from './media-ingest.service.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import {
  phoneKey,
  resolveGroupActionConfig,
  type GroupActionConfig,
} from '../utils/group-action.util.js';
import { memberWhatsappNumbers } from '../../../shared/utils/member-phones.util.js';
import { assertSupportGroupAllowed } from '../../support-desk/support-desk.util.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import {
  groupHandoffOrgIds,
  groupHasOwnAction,
} from '../utils/group-handoff.util.js';

/** Group message types whose file we download and keep (WhatsApp links expire / are encrypted). */
const HISTORY_REFRESH_MS = 2 * 60 * 1000;
const GROUP_MEDIA_TYPES = new Set<string>([
  'audio',
  'image',
  'video',
  'document',
]);

/** Longest side of a group photo handed to an outside AI (MCP), in pixels. */
const GROUP_IMAGE_MAX_SIDE = 1568;

@Injectable()
export class WhatsappGroupsService {
  private readonly logger = new Logger(WhatsappGroupsService.name);
  private readonly backfillInFlight = new Map<string, Promise<void>>();
  private readonly historyTriedAt = new Map<string, number>();
  private readonly mediaInFlight = new Map<string, Promise<void>>();
  private readonly mediaJobs = new Set<string>();
  private readonly notifierCache = new Map<
    string,
    { id: string | null; at: number }
  >();
  private readonly handoffCache = new Map<
    string,
    { ids: string[]; at: number }
  >();
  private readonly lidPhoneCache = new Map<
    string,
    { phone: string; at: number }
  >();

  constructor(
    private readonly db: DatabaseService,
    private readonly evolutionApi: EvolutionApiClient,
    private readonly instances: WhatsappInstancesService,
    private readonly realtime: RealtimeGateway,
    private readonly normalizer: MessageNormalizer,
    private readonly mediaIngest: MediaIngestService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Groups are synced and answered through ONE number: the org's default notifier (Settings →
   * WhatsApp). Messages other numbers see in the same groups are ignored, so each message is stored
   * once and the bot replies once. null = no default notifier set → every number (old behaviour).
   */
  async groupInstanceId(organizationId: string): Promise<string | null> {
    const hit = this.notifierCache.get(organizationId);
    if (hit && Date.now() - hit.at < 60_000) return hit.id;
    const [row] = await this.db.db
      .select({ id: whatsappInstances.id })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.isDefaultAgentNotifier, true),
        ),
      )
      .limit(1);
    const id = row?.id ?? null;
    this.notifierCache.set(organizationId, { id, at: Date.now() });
    return id;
  }

  /** Organizations this one leaves its shared groups to (settings.whatsappGroupHandoff). */
  async handoffOrgIds(organizationId: string): Promise<string[]> {
    const hit = this.handoffCache.get(organizationId);
    if (hit && Date.now() - hit.at < 60_000) return hit.ids;
    const [row] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const ids = groupHandoffOrgIds(row?.settings, organizationId);
    this.handoffCache.set(organizationId, { ids, at: Date.now() });
    return ids;
  }

  /** The given JIDs that a hand-off organization already has through its own number. */
  private async handedOffJids(
    organizationId: string,
    jids: string[],
  ): Promise<Set<string>> {
    const orgIds = await this.handoffOrgIds(organizationId);
    if (!orgIds.length || !jids.length) return new Set();
    const rows = await this.db.db
      .selectDistinct({ jid: whatsappGroups.groupJid })
      .from(whatsappGroups)
      .where(
        and(
          inArray(whatsappGroups.organizationId, orgIds),
          inArray(whatsappGroups.groupJid, jids),
        ),
      );
    return new Set(rows.map((r) => r.jid));
  }

  /** SQL filter: hide groups a hand-off organization has (unless they have a job here). */
  private async handoffFilter(organizationId: string) {
    const orgIds = await this.handoffOrgIds(organizationId);
    if (!orgIds.length) return null;
    return sql`(coalesce(${whatsappGroups.actionConfig}->>'type', 'none') NOT IN ('', 'none')
      OR NOT EXISTS (
        SELECT 1 FROM whatsapp_groups h
        WHERE h.group_jid = ${whatsappGroups.groupJid}
          AND h.organization_id IN (${sql.join(
            orgIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})
      ))`;
  }

  async ingestNormalized(
    organizationId: string,
    instance: {
      id: string;
      providerInstanceId: string;
      phoneNumber?: string | null;
      name?: string | null;
      provider?: string | null;
    },
    messages: NormalizedGroupMessage[],
  ) {
    if (
      String(instance.provider || 'evolution').toLowerCase() !== 'evolution'
    ) {
      return;
    }
    const groupInstance = await this.groupInstanceId(organizationId);
    if (groupInstance && instance.id !== groupInstance) return;
    for (const msg of messages) {
      try {
        await this.ingestOne(organizationId, instance, msg);
      } catch (err) {
        this.logger.warn(
          `Group ingest failed org=${organizationId} jid=${msg.groupJid}: ${err}`,
        );
      }
    }
  }

  private async ingestOne(
    organizationId: string,
    instance: {
      id: string;
      providerInstanceId: string;
      phoneNumber?: string | null;
      name?: string | null;
    },
    msg: NormalizedGroupMessage,
    opts: { history?: boolean } = {},
  ) {
    if (!isWhatsAppGroupJid(msg.groupJid)) return;

    let [group] = await this.db.db
      .select()
      .from(whatsappGroups)
      .where(
        and(
          eq(whatsappGroups.organizationId, organizationId),
          eq(whatsappGroups.providerInstanceId, instance.providerInstanceId),
          eq(whatsappGroups.groupJid, msg.groupJid),
        ),
      )
      .limit(1);

    // Shared with an organization this one hands groups to → that organization keeps it.
    if (
      !groupHasOwnAction(group?.actionConfig) &&
      (await this.handedOffJids(organizationId, [msg.groupJid])).has(
        msg.groupJid,
      )
    )
      return;

    if (!group) {
      const info = await this.evolutionApi.findGroupInfos(
        instance.providerInstanceId,
        msg.groupJid,
      );
      const weAreAdmin = evolutionGroupWeAreAdmin(info, instance.phoneNumber);
      const subject = evolutionGroupSubject(info, msg.groupJid);
      const participants = Array.isArray(info?.participants)
        ? info.participants
        : [];
      const [created] = await this.db.db
        .insert(whatsappGroups)
        .values({
          organizationId,
          whatsappInstanceId: instance.id,
          providerInstanceId: instance.providerInstanceId,
          groupJid: msg.groupJid,
          subject,
          description: info?.desc ? String(info.desc) : null,
          ownerJid: info?.owner ? String(info.owner) : null,
          weAreAdmin,
          participantCount: participants.length,
          metadata: { source: 'webhook' },
        })
        .onConflictDoNothing()
        .returning();
      if (created) {
        group = created;
      } else {
        [group] = await this.db.db
          .select()
          .from(whatsappGroups)
          .where(
            and(
              eq(whatsappGroups.organizationId, organizationId),
              eq(
                whatsappGroups.providerInstanceId,
                instance.providerInstanceId,
              ),
              eq(whatsappGroups.groupJid, msg.groupJid),
            ),
          )
          .limit(1);
      }
    }

    // The group number (default notifier) keeps every group, admin or not (owner 2026-11-13).
    // Without a group number every number syncs, so only its admin groups count.
    if (!group) return;
    if (!group.weAreAdmin && !(await this.groupInstanceId(organizationId)))
      return;

    const preview = (msg.content || `[${msg.type}]`).slice(0, 512);
    const metadata: Record<string, unknown> = {
      providerInstanceId: instance.providerInstanceId,
    };
    if (GROUP_MEDIA_TYPES.has(msg.type)) {
      metadata.mediaType = msg.type;
      if (msg.mimeType) metadata.mimeType = msg.mimeType;
      if (msg.fileName) metadata.fileName = msg.fileName;
      if (msg.rawPayload) metadata.mediaRetryPayload = msg.rawPayload;
    }
    const [inserted] = await this.db.db
      .insert(whatsappGroupMessages)
      .values({
        organizationId,
        groupId: group.id,
        providerMessageId: msg.id,
        senderJid: msg.participantJid || null,
        senderPhone: msg.participantPhone
          ? phoneDigits(msg.participantPhone)
          : null,
        // Our own messages carry WhatsApp's localized "You" ("Você", …) as the name — use the number's name.
        senderName: msg.fromMe
          ? instance.name || 'Our number'
          : msg.participantName || null,
        fromMe: msg.fromMe,
        content: msg.content || '',
        messageType: msg.type,
        mediaUrl: msg.mediaUrl || null,
        metadata,
        createdAt: msg.timestamp,
      })
      .onConflictDoNothing()
      .returning();

    if (!inserted) return;
    if (GROUP_MEDIA_TYPES.has(msg.type)) {
      // WhatsApp media links are encrypted and expire — keep our own copy so the CRM can show it.
      void this.finishGroupMedia(
        organizationId,
        group,
        instance,
        inserted,
        msg,
      );
    }
    if (opts.history) return;

    const newer = !group.lastMessageAt || msg.timestamp >= group.lastMessageAt;
    const [updated] = await this.db.db
      .update(whatsappGroups)
      .set({
        ...(newer
          ? { lastMessageAt: msg.timestamp, lastMessagePreview: preview }
          : {}),
        unreadCount: msg.fromMe ? group.unreadCount : group.unreadCount + 1,
        updatedAt: new Date(),
      })
      .where(eq(whatsappGroups.id, group.id))
      .returning();

    this.realtime.emitToOrganization(organizationId, 'whatsapp_group_updated', {
      group: this.toListItem(updated || group, instance.name || null),
    });
    this.realtime.emitToOrganization(organizationId, 'whatsapp_group_message', {
      groupId: group.id,
      message: this.toMessageDto(inserted),
    });
  }

  async syncFromEvolution(
    organizationId: string,
    scope?: RequestScope,
  ): Promise<{ synced: number; adminGroups: number }> {
    const allowed = await this.instances.getInstances(organizationId, {
      userId: scope?.userId,
      role: scope?.role,
    });
    const groupInstance = await this.groupInstanceId(organizationId);
    const evolution = allowed.filter(
      (i) =>
        String(i.provider || '').toLowerCase() === 'evolution' &&
        i.status === 'CONNECTED' &&
        !String(i.providerInstanceId || '').startsWith(
          'playground_instance_',
        ) &&
        (!groupInstance || i.id === groupInstance),
    );

    let synced = 0;
    let adminGroups = 0;
    const results = await Promise.allSettled(
      evolution.map(async (inst) => {
        const groups = await this.evolutionApi.fetchAllGroups(
          inst.providerInstanceId,
          true,
        );
        let instanceSynced = 0;
        let instanceAdmin = 0;
        const handedOff = await this.handedOffJids(
          organizationId,
          groups
            .map((g) => String(g.id || g.jid || g.groupJid || '').trim())
            .filter((jid) => isWhatsAppGroupJid(jid)),
        );
        for (const raw of groups) {
          const jid = String(raw.id || raw.jid || raw.groupJid || '').trim();
          if (!isWhatsAppGroupJid(jid)) continue;
          // Belongs to a hand-off organization: don't add it here (an old row stays hidden).
          if (handedOff.has(jid)) continue;
          const weAreAdmin = evolutionGroupWeAreAdmin(raw, inst.phoneNumber);
          const subject = evolutionGroupSubject(raw, jid);
          const participants = Array.isArray(raw.participants)
            ? raw.participants
            : [];
          await this.db.db
            .insert(whatsappGroups)
            .values({
              organizationId,
              whatsappInstanceId: inst.id,
              providerInstanceId: inst.providerInstanceId,
              groupJid: jid,
              subject,
              description: raw.desc ? String(raw.desc) : null,
              ownerJid: raw.owner ? String(raw.owner) : null,
              weAreAdmin,
              participantCount: participants.length,
              metadata: { source: 'sync' },
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [
                whatsappGroups.organizationId,
                whatsappGroups.providerInstanceId,
                whatsappGroups.groupJid,
              ],
              set: {
                subject,
                description: raw.desc ? String(raw.desc) : null,
                ownerJid: raw.owner ? String(raw.owner) : null,
                weAreAdmin,
                participantCount: participants.length,
                updatedAt: new Date(),
              },
            });
          instanceSynced += 1;
          if (weAreAdmin) instanceAdmin += 1;
        }
        this.logger.log(
          `Group sync ${inst.providerInstanceId}: ${instanceSynced} groups, ${instanceAdmin} admin`,
        );
        return { instanceSynced, instanceAdmin };
      }),
    );

    for (const r of results) {
      if (r.status === 'fulfilled') {
        synced += r.value.instanceSynced;
        adminGroups += r.value.instanceAdmin;
      } else {
        this.logger.warn(`Group sync instance failed: ${r.reason}`);
      }
    }
    return { synced, adminGroups };
  }

  async listGroups(
    organizationId: string,
    opts: { search?: string; limit?: number; offset?: number } = {},
    scope?: RequestScope,
  ) {
    const limit = Math.min(Math.max(opts.limit || 80, 1), 500);
    const offset = Math.max(opts.offset || 0, 0);
    const instanceIds = await this.allowedInstanceIds(organizationId, scope);

    const filters = [eq(whatsappGroups.organizationId, organizationId)];
    const groupInstance = await this.groupInstanceId(organizationId);
    // Group number set: all its groups. None set: only admin groups of the numbers.
    if (groupInstance)
      filters.push(eq(whatsappGroups.whatsappInstanceId, groupInstance));
    else filters.push(eq(whatsappGroups.weAreAdmin, true));
    const handoff = await this.handoffFilter(organizationId);
    if (handoff) filters.push(handoff);
    if (instanceIds) {
      if (instanceIds.length === 0) {
        return { items: [], total: 0, limit, offset, hasMore: false };
      }
      filters.push(inArray(whatsappGroups.whatsappInstanceId, instanceIds));
    }
    if (opts.search?.trim()) {
      const q = `%${opts.search.trim()}%`;
      filters.push(
        or(
          ilike(whatsappGroups.subject, q),
          ilike(whatsappGroups.lastMessagePreview, q),
        )!,
      );
    }

    const where = and(...filters);
    const [countRow] = await this.db.db
      .select({ n: sql<number>`count(*)::int` })
      .from(whatsappGroups)
      .where(where);
    const rows = await this.db.db
      .select({
        group: whatsappGroups,
        instanceName: whatsappInstances.name,
        instancePhone: whatsappInstances.phoneNumber,
      })
      .from(whatsappGroups)
      .leftJoin(
        whatsappInstances,
        eq(whatsappInstances.id, whatsappGroups.whatsappInstanceId),
      )
      .where(where)
      .orderBy(
        sql`${whatsappGroups.lastMessageAt} DESC NULLS LAST`,
        desc(whatsappGroups.updatedAt),
      )
      .limit(limit)
      .offset(offset);

    return {
      items: rows.map((r) =>
        this.toListItem(r.group, r.instanceName, r.instancePhone),
      ),
      total: countRow?.n || 0,
      limit,
      offset,
      hasMore: offset + rows.length < (countRow?.n || 0),
    };
  }

  async getGroup(
    organizationId: string,
    groupId: string,
    scope?: RequestScope,
  ) {
    const row = await this.requireGroup(organizationId, groupId, scope);
    return this.toListItem(row.group, row.instanceName, row.instancePhone);
  }

  async getMessages(
    organizationId: string,
    groupId: string,
    opts: {
      limit?: number;
      before?: string;
      from?: string;
      to?: string;
      search?: string;
      sender?: string;
      messageType?: string;
      compact?: boolean;
      onlyUnlinked?: boolean;
    } = {},
    scope?: RequestScope,
  ) {
    const row = await this.requireGroup(organizationId, groupId, scope);
    if (!opts.before && !opts.to) {
      await this.backfillHistoryIfNeeded(
        organizationId,
        row.group,
        row.instanceName,
      );
      void this.fetchMissingGroupMedia(organizationId, row.group);
    }
    const limit = Math.min(Math.max(opts.limit || 50, 1), 100);
    const filters = [eq(whatsappGroupMessages.groupId, groupId)];
    if (opts.before) {
      const beforeAt = new Date(opts.before);
      if (!Number.isNaN(beforeAt.getTime())) {
        // lt binds the Date as a timestamp (a raw sql`` param sent Date.toString(), which Postgres rejects).
        filters.push(lt(whatsappGroupMessages.createdAt, beforeAt));
      }
    }
    filters.push(...this.messageFilters(opts));
    const rows = await this.db.db
      .select()
      .from(whatsappGroupMessages)
      .where(and(...filters))
      .orderBy(desc(whatsappGroupMessages.createdAt))
      .limit(limit);
    const items = rows
      .reverse()
      .map((m) => (opts.compact ? this.toCompactMessage(m) : this.toMessageDto(m)));
    return { items, hasMore: rows.length === limit };
  }

  /** Date range, text, sender and type filters shared by message reads (no AI, plain SQL). */
  private messageFilters(opts: {
    from?: string;
    to?: string;
    search?: string;
    sender?: string;
    messageType?: string;
    onlyUnlinked?: boolean;
  }) {
    const filters = [];
    if (opts.onlyUnlinked)
      filters.push(
        sql`coalesce(jsonb_array_length(${whatsappGroupMessages.metadata}->'linkedSubmissionIds'), 0) = 0`,
      );
    const fromAt = opts.from ? new Date(opts.from) : null;
    if (fromAt && !Number.isNaN(fromAt.getTime()))
      filters.push(gte(whatsappGroupMessages.createdAt, fromAt));
    const toAt = opts.to ? new Date(opts.to) : null;
    if (toAt && !Number.isNaN(toAt.getTime()))
      filters.push(lt(whatsappGroupMessages.createdAt, toAt));
    const search = opts.search?.trim();
    if (search) {
      const like = `%${search.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      filters.push(
        or(
          ilike(whatsappGroupMessages.content, like),
          sql`${whatsappGroupMessages.metadata}->>'transcript' ILIKE ${like}`,
        )!,
      );
    }
    const sender = opts.sender?.trim();
    if (sender) {
      const like = `%${sender.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      filters.push(
        or(
          ilike(whatsappGroupMessages.senderName, like),
          ilike(whatsappGroupMessages.senderPhone, like),
        )!,
      );
    }
    if (opts.messageType?.trim())
      filters.push(eq(whatsappGroupMessages.messageType, opts.messageType.trim()));
    return filters;
  }

  /** Short message shape for AI readers: fewer keys, fewer tokens. */
  private toCompactMessage(row: typeof whatsappGroupMessages.$inferSelect) {
    const meta = (row.metadata || {}) as Record<string, unknown>;
    const transcript =
      typeof meta.transcript === 'string' && meta.transcript.trim()
        ? meta.transcript.trim()
        : null;
    const photoText =
      typeof meta.extractedText === 'string' && meta.extractedText.trim() ? meta.extractedText : undefined;
    const linked = Array.isArray(meta.linkedSubmissionIds) && meta.linkedSubmissionIds.length ? true : undefined;
    return {
      id: row.id,
      at: row.createdAt,
      by: row.fromMe ? 'Our number' : row.senderName || row.senderPhone,
      type: row.messageType,
      text: transcript || row.content || '',
      ...(photoText ? { photoText } : {}),
      ...(linked ? { linked } : {}),
    };
  }

  /** Messages by id (compact), only from groups the caller may see. */
  async getMessagesByIds(organizationId: string, groupId: string, ids: string[], scope?: RequestScope) {
    await this.requireGroup(organizationId, groupId, scope);
    if (!ids.length) return [];
    const rows = await this.db.db
      .select()
      .from(whatsappGroupMessages)
      .where(
        and(
          eq(whatsappGroupMessages.organizationId, organizationId),
          eq(whatsappGroupMessages.groupId, groupId),
          inArray(whatsappGroupMessages.id, ids.slice(0, 50)),
        ),
      )
      .orderBy(whatsappGroupMessages.createdAt);
    return rows.map((r) => this.toCompactMessage(r));
  }

  /** Up to 10 photos in one call: fewer round-trips for an AI reading a pile of slips. */
  async getMessageImages(organizationId: string, groupId: string, messageIds: string[], scope?: RequestScope) {
    const items: Array<Record<string, unknown>> = [];
    const images: Array<{ mimeType: string; base64: string }> = [];
    for (const id of messageIds.slice(0, 10)) {
      try {
        const one = await this.getMessageImage(organizationId, groupId, id, scope);
        items.push({ ...one.message, image: images.length + 1 });
        images.push(one.image);
      } catch (err) {
        items.push({ id, error: err instanceof Error ? err.message : 'Not readable' });
      }
    }
    return { items, images };
  }

  /** Marks messages as turned into an entry, so "only unlinked" skips them next time. */
  async linkMessagesToSubmission(organizationId: string, messageIds: string[], submissionId: string) {
    if (!messageIds.length) return;
    await this.db.db
      .update(whatsappGroupMessages)
      .set({
        metadata: sql`jsonb_set(coalesce(${whatsappGroupMessages.metadata}, '{}'::jsonb), '{linkedSubmissionIds}', coalesce(${whatsappGroupMessages.metadata}->'linkedSubmissionIds', '[]'::jsonb) || ${JSON.stringify([submissionId])}::jsonb)`,
      })
      .where(
        and(
          eq(whatsappGroupMessages.organizationId, organizationId),
          inArray(whatsappGroupMessages.id, messageIds),
        ),
      );
  }

  /** Saves text read from a photo, so later reads cost nothing. */
  async saveExtractedText(organizationId: string, messageId: string, text: string) {
    const clean = text.trim().slice(0, 8000);
    if (!clean) return;
    await this.db.db
      .update(whatsappGroupMessages)
      .set({
        metadata: sql`coalesce(${whatsappGroupMessages.metadata}, '{}'::jsonb) || ${JSON.stringify({ extractedText: clean })}::jsonb`,
      })
      .where(
        and(
          eq(whatsappGroupMessages.organizationId, organizationId),
          eq(whatsappGroupMessages.id, messageId),
        ),
      );
  }

  /**
   * One-call view of the groups for a day (or range): counts, senders and the last texts per group.
   * Plain SQL, no AI, so an outside AI can see "what happened today" without paging every group.
   */
  async getDigest(
    organizationId: string,
    opts: { from?: string; to?: string; groupIds?: string[]; perGroup?: number },
    scope?: RequestScope,
  ) {
    const start = opts.from ? new Date(opts.from) : new Date(Date.now() - 24 * 3600 * 1000);
    if (Number.isNaN(start.getTime())) throw new BadRequestException('Invalid date');
    const end = opts.to ? new Date(opts.to) : new Date();
    if (Number.isNaN(end.getTime())) throw new BadRequestException('Invalid date');
    const perGroup = Math.min(Math.max(opts.perGroup ?? 5, 0), 20);
    const groupIds: string[] = [];
    if (opts.groupIds?.length) {
      for (const id of opts.groupIds.slice(0, 50)) {
        await this.requireGroup(organizationId, id, scope);
        groupIds.push(id);
      }
    } else {
      const list = await this.listGroups(organizationId, { limit: 200 }, scope);
      for (const g of list.items) groupIds.push(g.id);
    }
    if (!groupIds.length) return { from: start, to: end, groups: [] };
    const range = and(
      eq(whatsappGroupMessages.organizationId, organizationId),
      inArray(whatsappGroupMessages.groupId, groupIds),
      gte(whatsappGroupMessages.createdAt, start),
      lt(whatsappGroupMessages.createdAt, end),
    );
    const counts = await this.db.db
      .select({
        groupId: whatsappGroupMessages.groupId,
        type: whatsappGroupMessages.messageType,
        n: sql<number>`count(*)::int`,
        senders: sql<number>`count(distinct coalesce(${whatsappGroupMessages.senderPhone}, ${whatsappGroupMessages.senderName}))::int`,
      })
      .from(whatsappGroupMessages)
      .where(range)
      .groupBy(whatsappGroupMessages.groupId, whatsappGroupMessages.messageType);
    const byGroup = new Map<string, { total: number; byType: Record<string, number>; senders: number }>();
    for (const c of counts) {
      const g = byGroup.get(c.groupId) ?? { total: 0, byType: {}, senders: 0 };
      g.total += c.n;
      g.byType[c.type || 'text'] = c.n;
      g.senders = Math.max(g.senders, c.senders);
      byGroup.set(c.groupId, g);
    }
    const active = [...byGroup.keys()];
    const names = active.length
      ? await this.db.db
          .select({ id: whatsappGroups.id, name: whatsappGroups.subject })
          .from(whatsappGroups)
          .where(inArray(whatsappGroups.id, active))
      : [];
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const groups = [];
    for (const id of active) {
      const latest = perGroup
        ? await this.db.db
            .select()
            .from(whatsappGroupMessages)
            .where(and(range, eq(whatsappGroupMessages.groupId, id)))
            .orderBy(desc(whatsappGroupMessages.createdAt))
            .limit(perGroup)
        : [];
      groups.push({
        groupId: id,
        name: nameOf.get(id) ?? null,
        ...byGroup.get(id)!,
        latest: latest.reverse().map((m) => this.toCompactMessage(m)),
      });
    }
    groups.sort((a, b) => b.total - a.total);
    return { from: start, to: end, quietGroups: groupIds.length - active.length, groups };
  }

  /**
   * One photo from a group as a picture the caller's own AI can look at (MCP): the media links in
   * getMessages need a login, so an outside AI could never open them. Resized to a readable JPEG.
   */
  async getMessageImage(
    organizationId: string,
    groupId: string,
    messageId: string,
    scope?: RequestScope,
  ) {
    await this.requireGroup(organizationId, groupId, scope);
    const [row] = await this.db.db
      .select()
      .from(whatsappGroupMessages)
      .where(
        and(
          eq(whatsappGroupMessages.id, messageId),
          eq(whatsappGroupMessages.groupId, groupId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('WhatsApp group message not found');
    const meta = row.metadata || {};
    const mime = typeof meta.mimeType === 'string' ? meta.mimeType : '';
    if (row.messageType !== 'image' && !mime.startsWith('image/')) {
      throw new BadRequestException('This message is not a photo');
    }
    const key = typeof meta.storageKey === 'string' ? meta.storageKey : '';
    const stored = key ? await this.storage.readObject(key) : null;
    const bytes =
      stored?.buffer ?? (stored?.path ? await readFile(stored.path) : null);
    if (!bytes?.length) {
      throw new BadRequestException(
        'The photo is not downloaded yet. Try again in a minute.',
      );
    }
    const jpeg = await sharp(bytes)
      .rotate()
      .resize({
        width: GROUP_IMAGE_MAX_SIDE,
        height: GROUP_IMAGE_MAX_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 80 })
      .toBuffer();
    const dto = this.toMessageDto(row);
    return {
      message: {
        id: dto.id,
        groupId: dto.groupId,
        caption: dto.content,
        senderName: dto.senderName,
        senderPhone: dto.senderPhone,
        fromMe: dto.fromMe,
        createdAt: dto.createdAt,
      },
      image: { mimeType: 'image/jpeg', base64: jpeg.toString('base64') },
    };
  }

  private backfillHistoryIfNeeded(
    organizationId: string,
    group: typeof whatsappGroups.$inferSelect,
    instanceName?: string | null,
  ) {
    // Once for the history, then again on open (at most every 2 min): a message whose webhook
    // never reached us still shows up, as long as Evolution has it.
    const meta = group.metadata || {};
    const lastTry = this.historyTriedAt.get(group.id) || 0;
    if (meta.historyBackfilledAt && Date.now() - lastTry < HISTORY_REFRESH_MS)
      return Promise.resolve();
    const pending = this.backfillInFlight.get(group.id);
    if (pending) return pending;
    this.historyTriedAt.set(group.id, Date.now());
    const run = this.backfillHistory(
      organizationId,
      group,
      instanceName,
    ).finally(() => {
      this.backfillInFlight.delete(group.id);
    });
    this.backfillInFlight.set(group.id, run);
    return run;
  }

  private async backfillHistory(
    organizationId: string,
    group: typeof whatsappGroups.$inferSelect,
    instanceName?: string | null,
  ) {
    const records = await this.evolutionApi.findMessages(
      group.providerInstanceId,
      group.groupJid,
      80,
    );
    if (records == null) return;

    const normalized = this.normalizer.normalizeGroups({
      event: 'messages.upsert',
      instance: group.providerInstanceId,
      data: { message: records },
    });
    for (const msg of normalized) {
      try {
        await this.ingestOne(
          organizationId,
          {
            id: group.whatsappInstanceId,
            providerInstanceId: group.providerInstanceId,
          },
          msg,
          { history: true },
        );
      } catch (err) {
        this.logger.warn(
          `Group history ingest failed org=${organizationId} jid=${msg.groupJid}: ${err}`,
        );
      }
    }

    const [latest] = await this.db.db
      .select()
      .from(whatsappGroupMessages)
      .where(eq(whatsappGroupMessages.groupId, group.id))
      .orderBy(desc(whatsappGroupMessages.createdAt))
      .limit(1);

    const nextMeta = {
      ...(group.metadata || {}),
      historyBackfilledAt: new Date().toISOString(),
      historyCount: normalized.length,
    };
    const preview = latest
      ? (latest.content || `[${latest.messageType}]`).slice(0, 512)
      : group.lastMessagePreview;
    const [updated] = await this.db.db
      .update(whatsappGroups)
      .set({
        metadata: nextMeta,
        ...(latest
          ? {
              lastMessageAt: latest.createdAt,
              lastMessagePreview: preview,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(whatsappGroups.id, group.id))
      .returning();

    if (updated) {
      this.realtime.emitToOrganization(
        organizationId,
        'whatsapp_group_updated',
        {
          group: this.toListItem(updated, instanceName),
        },
      );
    }
    this.logger.log(
      `Group history ${group.groupJid}: stored ${normalized.length} from Evolution`,
    );
  }

  async markRead(
    organizationId: string,
    groupId: string,
    scope?: RequestScope,
  ) {
    const row = await this.requireGroup(organizationId, groupId, scope);
    const [updated] = await this.db.db
      .update(whatsappGroups)
      .set({ unreadCount: 0, updatedAt: new Date() })
      .where(eq(whatsappGroups.id, row.group.id))
      .returning();
    return this.toListItem(
      updated || row.group,
      row.instanceName,
      row.instancePhone,
    );
  }

  private async allowedInstanceIds(
    organizationId: string,
    scope?: RequestScope,
  ): Promise<string[] | null> {
    if (!scope?.userId || !isAgent(scope.role)) return null;
    const allowed = await this.instances.getInstances(organizationId, {
      userId: scope.userId,
      role: scope.role,
    });
    return allowed.map((i) => i.id);
  }

  private async requireGroup(
    organizationId: string,
    groupId: string,
    scope?: RequestScope,
  ) {
    const instanceIds = await this.allowedInstanceIds(organizationId, scope);
    const filters = [
      eq(whatsappGroups.id, groupId),
      eq(whatsappGroups.organizationId, organizationId),
    ];
    const groupInstance = await this.groupInstanceId(organizationId);
    // Group number set: all its groups. None set: only admin groups of the numbers.
    if (groupInstance)
      filters.push(eq(whatsappGroups.whatsappInstanceId, groupInstance));
    else filters.push(eq(whatsappGroups.weAreAdmin, true));
    if (instanceIds) {
      if (instanceIds.length === 0) {
        throw new NotFoundException('WhatsApp group not found');
      }
      filters.push(inArray(whatsappGroups.whatsappInstanceId, instanceIds));
    }
    const [row] = await this.db.db
      .select({
        group: whatsappGroups,
        instanceName: whatsappInstances.name,
        instancePhone: whatsappInstances.phoneNumber,
      })
      .from(whatsappGroups)
      .leftJoin(
        whatsappInstances,
        eq(whatsappInstances.id, whatsappGroups.whatsappInstanceId),
      )
      .where(and(...filters))
      .limit(1);
    if (!row) throw new NotFoundException('WhatsApp group not found');
    return row;
  }

  private toListItem(
    group: typeof whatsappGroups.$inferSelect,
    instanceName?: string | null,
    instancePhone?: string | null,
  ) {
    return {
      id: group.id,
      subject: group.subject,
      description: group.description,
      groupJid: group.groupJid,
      weAreAdmin: group.weAreAdmin,
      participantCount: group.participantCount,
      lastMessageAt: group.lastMessageAt,
      lastMessagePreview: group.lastMessagePreview,
      unreadCount: group.unreadCount,
      instanceName: instanceName || null,
      instancePhone: instancePhone || null,
      providerInstanceId: group.providerInstanceId,
      aiConnected: resolveGroupActionConfig(group.actionConfig).type !== 'none',
      actionConfig: resolveGroupActionConfig(group.actionConfig),
      updatedAt: group.updatedAt,
    };
  }

  /**
   * Members of a group, for the action allowlist: participants from WhatsApp, named from what they
   * posted in the group or from the CRM team list.
   */
  async getParticipants(
    organizationId: string,
    groupId: string,
    scope?: RequestScope,
  ) {
    const row = await this.requireGroup(organizationId, groupId, scope);
    const info = await this.evolutionApi.findGroupInfos(
      row.group.providerInstanceId,
      row.group.groupJid,
    );
    const raw = Array.isArray(info?.participants) ? info.participants : [];
    const names = (await this.db.db.execute(sql`
      SELECT DISTINCT ON (sender_jid) sender_jid, sender_phone, sender_name
      FROM whatsapp_group_messages
      WHERE group_id = ${groupId} AND NOT from_me AND sender_name IS NOT NULL AND sender_name <> ''
      ORDER BY sender_jid, created_at DESC`)) as unknown as Array<{
      sender_jid: string;
      sender_phone: string | null;
      sender_name: string;
    }>;
    const team = (await this.db.db.execute(sql`
      SELECT u.name, u.profile FROM organization_memberships m
      JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${organizationId}`)) as unknown as Array<{
      name: string;
      profile: unknown;
    }>;
    const byKey = new Map<string, string>();
    for (const t of team)
      for (const n of memberWhatsappNumbers(t.profile))
        if (phoneKey(n)) byKey.set(phoneKey(n), t.name);
    for (const n of names) {
      const k = phoneKey(n.sender_phone || n.sender_jid);
      if (k && !byKey.has(k)) byKey.set(k, n.sender_name);
      if (n.sender_jid && !byKey.has(n.sender_jid.toLowerCase()))
        byKey.set(n.sender_jid.toLowerCase(), n.sender_name);
    }
    const items = raw
      .map((p) => {
        const jid = String(p?.id || p?.jid || '').toLowerCase();
        const phoneRaw = String(
          p?.phoneNumber ||
            p?.pn ||
            (jid.endsWith('@s.whatsapp.net') ? jid : '') ||
            '',
        );
        const phone = phoneKey(phoneRaw);
        return {
          jid,
          phone: phone || null,
          name: (phone && byKey.get(phone)) || byKey.get(jid) || null,
          isAdmin: p?.admin === 'admin' || p?.admin === 'superadmin',
        };
      })
      .filter((p) => p.jid);
    return {
      items,
      actionConfig: resolveGroupActionConfig(row.group.actionConfig),
    };
  }

  async assertActionManager(
    organizationId: string,
    groupId: string,
    scope: RequestScope,
  ) {
    if (!['owner', 'admin', 'super_admin', 'manager'].includes(scope.role))
      throw new ForbiddenException(
        'Only managers can manage group AI drafts and vocabulary',
      );
    await this.requireGroup(organizationId, groupId, scope);
  }

  /** Set what the AI does with this group's messages (owners / admins / managers). */
  async updateActionConfig(
    organizationId: string,
    groupId: string,
    input: Partial<GroupActionConfig>,
    scope?: RequestScope,
  ) {
    if (scope?.role && isAgent(scope.role)) {
      throw new ForbiddenException('Only managers can change group actions');
    }
    if (input.aliases !== undefined) {
      if (!scope)
        throw new ForbiddenException(
          'An authenticated manager must approve vocabulary',
        );
      await this.assertActionManager(organizationId, groupId, scope);
    }
    const row = await this.requireGroup(organizationId, groupId, scope);
    // Only the keys sent change: a validated DTO carries every declared key, unset ones as undefined.
    const changes: Record<string, unknown> = Object.fromEntries(
      Object.entries(input).filter(([, v]) => v !== undefined),
    );
    const current = resolveGroupActionConfig(row.group.actionConfig);
    if (changes.itemUpdates && typeof changes.itemUpdates === 'object') {
      // A partial itemUpdates keeps its other saved fields.
      const sent = Object.fromEntries(
        Object.entries(changes.itemUpdates as Record<string, unknown>).filter(
          ([, v]) => v !== undefined,
        ),
      );
      if (Array.isArray(sent.templateIds) && sent.templateIds.length) {
        const ids = sent.templateIds as string[];
        const found = (await this.db.db.execute(sql`
          SELECT id FROM process_templates
          WHERE organization_id = ${organizationId} AND deleted_at IS NULL
            AND id IN (${sql.join(
              ids.map((x) => sql`${x}::uuid`),
              sql`, `,
            )})`)) as unknown as Array<{ id: string }>;
        const missing = ids.filter((x) => !found.some((f) => f.id === x));
        if (missing.length)
          throw new BadRequestException(
            `Chain not found: ${missing.join(', ')}`,
          );
      }
      changes.itemUpdates = { ...current.itemUpdates, ...sent };
    }
    if (changes.botReview && typeof changes.botReview === 'object') {
      // F3: a partial botReview keeps its other saved fields.
      const sent = Object.fromEntries(Object.entries(changes.botReview as Record<string, unknown>).filter(([, v]) => v !== undefined));
      changes.botReview = { ...(current.botReview ?? {}), ...sent };
    }
    const next = resolveGroupActionConfig({
      ...current,
      ...changes,
    });
    // F3: bot review posts customer chats into the group: owners and admins only.
    if ((next.type === 'bot_review' || current.type === 'bot_review') && (changes.type !== undefined || changes.botReview !== undefined)) {
      const role = String(scope?.role || '').toLowerCase();
      if (scope && !['owner', 'admin'].includes(role)) {
        throw new ForbiddenException('Only the owner or an admin can set up bot review in a group.');
      }
    }
    if (next.extraFormIds.length) {
      // Extra forms must be live forms of this organisation (a typo would silently read nothing).
      const names = await this.formNames(organizationId, next.extraFormIds);
      if (names.length !== next.extraFormIds.length)
        throw new BadRequestException('Form not found');
    }
    if (next.alsoTellUserIds.length && changes.alsoTellUserIds !== undefined) {
      // Only people of this organisation can be told about its tasks.
      const found = (await this.db.db.execute(sql`
        SELECT user_id FROM organization_memberships
        WHERE organization_id = ${organizationId}
          AND user_id IN (${sql.join(
            next.alsoTellUserIds.map((x) => sql`${x}::uuid`),
            sql`, `,
          )})`)) as unknown as Array<{ user_id: string }>;
      const ok = new Set(found.map((f) => String(f.user_id).toLowerCase()));
      if (next.alsoTellUserIds.some((x) => !ok.has(x)))
        throw new BadRequestException('Team member not found');
    }
    if (changes.type === 'provide_support' && next.type !== 'provide_support') {
      throw new BadRequestException('Choose the workspace this group supports.');
    }
    if (next.type === 'provide_support' && next.supportOrgId !== current.supportOrgId) {
      await assertSupportGroupAllowed(this.db, organizationId, next.supportOrgId!);
    }
    const [updated] = await this.db.db
      .update(whatsappGroups)
      .set({
        actionConfig: next,
        updatedAt: new Date(),
      })
      .where(eq(whatsappGroups.id, row.group.id))
      .returning();
    forgetGroupSilence(row.group.providerInstanceId, row.group.groupJid);
    return this.toListItem(
      updated || row.group,
      row.instanceName,
      row.instancePhone,
    );
  }

  /** Group actions: the AI's recent drafts in this group (asked / confirmed / saved / failed). */
  async listActionRuns(
    organizationId: string,
    groupId: string,
    scope?: RequestScope,
    limit = 30,
  ) {
    await this.requireGroup(organizationId, groupId, scope);
    const rows = (await this.db.db.execute(sql`
      SELECT id, sender_name, sender_phone, action_type, form_id, status, fields, result, error, created_at, updated_at
      FROM group_action_runs
      WHERE organization_id = ${organizationId} AND group_id = ${groupId}
      ORDER BY created_at DESC LIMIT ${Math.min(Math.max(limit, 1), 100)}`)) as unknown as Array<
      Record<string, unknown>
    >;
    return { items: rows };
  }

  /** Action config for a group seen by `instanceId` (used by the group bot). */
  async findActionGroup(
    organizationId: string,
    instanceId: string,
    groupJid: string,
  ) {
    const [g] = await this.db.db
      .select()
      .from(whatsappGroups)
      .where(
        and(
          eq(whatsappGroups.organizationId, organizationId),
          eq(whatsappGroups.whatsappInstanceId, instanceId),
          eq(whatsappGroups.groupJid, groupJid),
        ),
      )
      .limit(1);
    return g
      ? { group: g, config: resolveGroupActionConfig(g.actionConfig) }
      : null;
  }

  /**
   * Phone digits of a "…@lid" group sender ('' when unknown): from the sender's earlier posts in the
   * group log, else from the group's member list on WhatsApp. Cached, so a busy group asks once.
   */
  /** Names of the organisation's live forms, in the order of the ids given (unknown ids left out). */
  async formNames(organizationId: string, formIds: string[]): Promise<string[]> {
    const ids = formIds.filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    if (!ids.length) return [];
    const rows = (await this.db.db.execute(sql`
      SELECT id::text AS id, name FROM ops_forms
      WHERE organization_id = ${organizationId} AND deleted_at IS NULL
        AND id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})`)) as unknown as Array<{ id: string; name: string }>;
    return ids
      .map((id) => rows.find((r) => r.id.toLowerCase() === id.toLowerCase())?.name)
      .filter((n): n is string => !!n);
  }

  async lidSenderPhone(
    group: typeof whatsappGroups.$inferSelect,
    senderJid: string,
  ): Promise<string> {
    const jid = String(senderJid || '')
      .trim()
      .toLowerCase();
    if (!jid.endsWith('@lid')) return '';
    const key = `${group.id}:${jid}`;
    const hit = this.lidPhoneCache.get(key);
    if (hit && Date.now() - hit.at < (hit.phone ? 86_400_000 : 300_000))
      return hit.phone;
    let phone = '';
    try {
      const rows = (await this.db.db.execute(sql`
        SELECT sender_phone FROM whatsapp_group_messages
        WHERE organization_id = ${group.organizationId} AND lower(sender_jid) = ${jid}
          AND coalesce(sender_phone, '') <> ''
        ORDER BY created_at DESC LIMIT 1`)) as unknown as Array<{
        sender_phone: string;
      }>;
      phone = phoneDigits(rows[0]?.sender_phone);
      if (!phone) {
        const info = await this.evolutionApi.findGroupInfos(
          group.providerInstanceId,
          group.groupJid,
        );
        const parts = Array.isArray(info?.participants)
          ? (info.participants as unknown[])
          : [];
        const match = parts.find((p) =>
          participantIdentityJids(p).some((id) => id.toLowerCase() === jid),
        );
        const pn = participantIdentityJids(match).find((id) => {
          const low = id.toLowerCase();
          return !low.endsWith('@lid') && !low.endsWith('@g.us');
        });
        phone = match && pn ? phoneDigits(pn.split('@')[0].split(':')[0]) : '';
      }
    } catch (err) {
      this.logger.warn(`LID sender lookup failed group=${group.id}: ${err}`);
    }
    this.lidPhoneCache.set(key, { phone, at: Date.now() });
    return phone;
  }

  private toMessageDto(row: typeof whatsappGroupMessages.$inferSelect) {
    const raw = row.metadata || {};
    const hydrated = this.storage.hydrateMessageForClient({
      content: row.content,
      metadata: row.metadata || {},
    });
    const meta = hydrated.metadata || {};
    const transcript =
      typeof meta.transcript === 'string' && meta.transcript.trim()
        ? meta.transcript.trim()
        : null;
    const mediaUrl =
      (typeof meta.mediaUrl === 'string' && meta.mediaUrl) ||
      row.mediaUrl ||
      null;
    return {
      id: row.id,
      groupId: row.groupId,
      content: transcript || row.content,
      messageType: row.messageType,
      fromMe: row.fromMe,
      // Older rows stored WhatsApp's localized "You" ("Você") for our own messages.
      senderName:
        row.fromMe &&
        (!row.senderName || /^(você|you|tú|vous)$/i.test(row.senderName))
          ? 'Our number'
          : row.senderName,
      senderPhone: row.senderPhone,
      mediaUrl,
      storageKey: typeof raw.storageKey === 'string' ? raw.storageKey : null,
      fileName: typeof raw.fileName === 'string' ? raw.fileName : null,
      mimeType: typeof raw.mimeType === 'string' ? raw.mimeType : null,
      transcript,
      transcriptionError:
        typeof meta.transcriptionError === 'string'
          ? meta.transcriptionError
          : null,
      createdAt: row.createdAt,
    };
  }

  private toNormalizedMedia(
    instance: { providerInstanceId: string },
    msg: NormalizedGroupMessage,
  ): NormalizedMessage {
    return {
      id: msg.id,
      providerInstanceId: instance.providerInstanceId,
      customerPhone: msg.groupJid,
      customerName: msg.participantName,
      type: msg.type,
      content: msg.content || `[${msg.type}]`,
      mediaUrl: msg.mediaUrl,
      mimeType: msg.mimeType,
      fileName: msg.fileName,
      timestamp: msg.timestamp,
      fromMe: msg.fromMe,
      rawPayload: msg.rawPayload,
      channel: 'whatsapp',
      mediaSource: 'evolution',
    };
  }

  /** Download a group photo / video / document / voice note into our storage (voice notes: + transcript). */
  private async finishGroupMedia(
    organizationId: string,
    group: typeof whatsappGroups.$inferSelect,
    instance: { providerInstanceId: string },
    row: typeof whatsappGroupMessages.$inferSelect,
    msg: NormalizedGroupMessage,
  ) {
    if (this.mediaJobs.has(row.id)) return;
    this.mediaJobs.add(row.id);
    try {
      const media = await this.mediaIngest.ingestInboundMedia({
        organizationId,
        conversationId: group.id,
        normalizedMsg: this.toNormalizedMedia(instance, msg),
      });
      if (!media) return;

      const transcript =
        typeof media.transcript === 'string' && media.transcript.trim()
          ? media.transcript.trim()
          : undefined;
      const nextMeta: Record<string, unknown> = {
        ...(row.metadata || {}),
        ...media,
        providerInstanceId: instance.providerInstanceId,
      };
      const [updated] = await this.db.db
        .update(whatsappGroupMessages)
        .set({
          content: transcript || row.content || `[${row.messageType}]`,
          mediaUrl: null,
          metadata: nextMeta,
        })
        .where(eq(whatsappGroupMessages.id, row.id))
        .returning();
      if (!updated) return;

      this.realtime.emitToOrganization(
        organizationId,
        'whatsapp_group_message',
        {
          groupId: group.id,
          message: this.toMessageDto(updated),
        },
      );

      if (transcript) {
        const [latest] = await this.db.db
          .select({ id: whatsappGroupMessages.id })
          .from(whatsappGroupMessages)
          .where(eq(whatsappGroupMessages.groupId, group.id))
          .orderBy(desc(whatsappGroupMessages.createdAt))
          .limit(1);
        if (latest?.id === updated.id) {
          const [g] = await this.db.db
            .update(whatsappGroups)
            .set({
              lastMessagePreview: transcript.slice(0, 512),
              updatedAt: new Date(),
            })
            .where(eq(whatsappGroups.id, group.id))
            .returning();
          if (g) {
            this.realtime.emitToOrganization(
              organizationId,
              'whatsapp_group_updated',
              { group: this.toListItem(g) },
            );
          }
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Group media download failed org=${organizationId} msg=${row.id}: ${message}`,
      );
      try {
        await this.db.db
          .update(whatsappGroupMessages)
          .set({
            metadata: {
              ...(row.metadata || {}),
              transcriptionError: message.slice(0, 500),
            },
          })
          .where(eq(whatsappGroupMessages.id, row.id));
      } catch {
        /* ignore persist error */
      }
    } finally {
      this.mediaJobs.delete(row.id);
    }
  }

  private fetchMissingGroupMedia(
    organizationId: string,
    group: typeof whatsappGroups.$inferSelect,
  ) {
    const pending = this.mediaInFlight.get(group.id);
    if (pending) return pending;
    const run = this.fetchMissingGroupMediaInner(organizationId, group).finally(
      () => {
        this.mediaInFlight.delete(group.id);
      },
    );
    this.mediaInFlight.set(group.id, run);
    return run;
  }

  private async fetchMissingGroupMediaInner(
    organizationId: string,
    group: typeof whatsappGroups.$inferSelect,
  ) {
    const pending = await this.db.db
      .select()
      .from(whatsappGroupMessages)
      .where(
        and(
          eq(whatsappGroupMessages.groupId, group.id),
          inArray(whatsappGroupMessages.messageType, [...GROUP_MEDIA_TYPES]),
          sql`(${whatsappGroupMessages.messageType} <> 'audio' OR COALESCE(${whatsappGroupMessages.metadata}->>'transcript','') = '')`,
          sql`COALESCE(${whatsappGroupMessages.metadata}->>'storageKey','') = ''`,
          sql`COALESCE(${whatsappGroupMessages.metadata}->>'transcriptionError','') = ''`,
        ),
      )
      .orderBy(desc(whatsappGroupMessages.createdAt))
      .limit(30);
    if (!pending.length) return;

    const byProviderId = new Map<string, NormalizedGroupMessage>();
    const needsFetch = pending.some((row) => {
      const meta = row.metadata || {};
      return !meta.mediaRetryPayload;
    });
    if (needsFetch) {
      const records = await this.evolutionApi.findMessages(
        group.providerInstanceId,
        group.groupJid,
        80,
      );
      if (records?.length) {
        const normalized = this.normalizer.normalizeGroups({
          event: 'messages.upsert',
          instance: group.providerInstanceId,
          data: { message: records },
        });
        for (const msg of normalized) {
          if (GROUP_MEDIA_TYPES.has(msg.type)) byProviderId.set(msg.id, msg);
        }
      }
    }

    const instance = { providerInstanceId: group.providerInstanceId };
    for (const row of pending) {
      const meta = row.metadata || {};
      const fromPayload = meta.mediaRetryPayload
        ? ({
            id: row.providerMessageId,
            providerInstanceId: group.providerInstanceId,
            groupJid: group.groupJid,
            participantJid: row.senderJid || undefined,
            participantPhone: row.senderPhone || undefined,
            participantName: row.senderName || undefined,
            type: row.messageType as NormalizedGroupMessage['type'],
            content: row.content || `[${row.messageType}]`,
            mediaUrl: row.mediaUrl || undefined,
            mimeType:
              typeof meta.mimeType === 'string' ? meta.mimeType : undefined,
            fileName:
              typeof meta.fileName === 'string' ? meta.fileName : undefined,
            timestamp: row.createdAt,
            fromMe: row.fromMe,
            rawPayload: meta.mediaRetryPayload,
          } satisfies NormalizedGroupMessage)
        : byProviderId.get(row.providerMessageId);
      if (!fromPayload?.rawPayload) continue;
      await this.finishGroupMedia(
        organizationId,
        group,
        instance,
        row,
        fromPayload,
      );
    }
  }
}
