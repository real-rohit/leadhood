import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { DatabaseService } from '../../core/database/database.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { bt } from '../block-bot/group-bot-lang.js';
import { replyTextOf } from './bot-review.util.js';
import {
  THREAD_WIDTH,
  knewLines,
  threadImagePages,
  threadWindowStart,
  type ThreadImageInput,
  type ThreadMedia,
  type ThreadMsg,
  type ThreadWho,
} from './bot-review-thread.util.js';
import { htmlToJpeg } from './html-image.util.js';

type Row = {
  id: string;
  created_at: string;
  sender_type: string;
  content: string | null;
  metadata: Record<string, any> | null;
  staff_name: string | null;
};

const MAX_THUMBS = 4;
const MEDIA_KINDS = new Set(['image', 'video', 'audio', 'document', 'sticker']);

export type ThreadRequest = {
  organizationId: string;
  conversationId: string;
  customer: string;
  channel: string;
  /** The AI message the card shows; null when the AI sent nothing (a held reply). */
  reviewedMessageId: string | null;
  /** Time of the reviewed reply (or of the turn when nothing was sent). */
  reviewedAt: string;
  cap: number;
  knew?: string[] | null;
};

/** Who wrote a stored message, as the picture labels it. */
export function threadWhoOf(senderType: string, meta: Record<string, any> | null | undefined): ThreadWho {
  if (senderType === 'customer') return 'customer';
  const m = meta || {};
  if (m.sentBy === 'system_agent') return m.decisionTrace?.brainV3 === true || m.decisionTrace?.pipeline === 'brain_v3' ? 'new_ai' : 'old_ai';
  if (senderType === 'ai') return 'old_ai';
  if (typeof m.sentBy === 'string' && /^[0-9a-f-]{36}$/i.test(m.sentBy)) return 'staff';
  return 'other';
}

/**
 * The picture of one conversation for a bot review card (F3): only that chat of that workspace
 * (org-checked in every query), never internal notes, up to and including the reviewed reply.
 */
@Injectable()
export class BotReviewImageService {
  private readonly logger = new Logger(BotReviewImageService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  /** JPEG pictures (1 – 2), oldest part first; [] when it cannot be made (the card goes out without). */
  async render(o: ThreadRequest): Promise<Buffer[]> {
    try {
      const thread = await this.buildThread(o);
      if (!thread) return [];
      const { html } = threadImagePages(thread);
      const out: Buffer[] = [];
      for (const page of html) out.push(await htmlToJpeg(page, { width: THREAD_WIDTH, maxBytes: 1_000_000 }));
      return out;
    } catch (err: any) {
      this.logger.warn(`bot review chat picture failed: ${err?.message || err}`);
      return [];
    }
  }

  /** What goes on the picture (no rendering): only this chat of this workspace, no internal notes; null = not found. */
  async buildThread(o: ThreadRequest): Promise<ThreadImageInput | null> {
    const rows = (await this.db.db.execute(sql`
      SELECT m.id, m.created_at, m.sender_type, left(m.content, 4000) AS content, m.metadata,
             (SELECT u.name FROM users u JOIN organization_memberships om ON om.user_id = u.id AND om.organization_id = m.organization_id
               WHERE u.id::text = m.metadata->>'sentBy' LIMIT 1) AS staff_name
      FROM messages m
      WHERE m.organization_id = ${o.organizationId} AND m.conversation_id = ${o.conversationId}
        AND m.is_internal = false AND m.deleted_at IS NULL
        AND m.created_at <= ${o.reviewedAt}::timestamptz + interval '3 minutes'
      ORDER BY m.created_at DESC
      LIMIT 80`)) as unknown as Row[];
    const ordered = rows.reverse();
    // Cut after the reviewed turn: the first customer message after the reviewed reply ends it.
    const at = Date.parse(o.reviewedAt);
    let end = ordered.length;
    for (let i = 0; i < ordered.length; i++) {
      if (Date.parse(ordered[i].created_at) > at && ordered[i].sender_type === 'customer') {
        end = i;
        break;
      }
    }
    const kept = ordered.slice(0, end);
    // Not this workspace's chat (or no messages): no picture at all.
    if (!kept.length) return null;
    let reviewedFrom = o.reviewedMessageId ? kept.findIndex((r) => r.id === o.reviewedMessageId) : -1;
    const msgs: ThreadMsg[] = kept.map((r) => this.toMsg(r));
    if (reviewedFrom >= 0) {
      for (let i = reviewedFrom; i < msgs.length && msgs[i].who !== 'customer'; i++) {
        if (i === reviewedFrom || msgs[i].who === msgs[reviewedFrom].who) msgs[i].reviewed = true;
      }
    } else {
      // Nothing was sent: show the held reply as one marked bubble at the end.
      msgs.push({ id: 'held', at: o.reviewedAt, who: 'new_ai', text: bt('sd.review.v3.noReply'), reviewed: true });
      reviewedFrom = msgs.length - 1;
    }
    const start = threadWindowStart(msgs, { cap: o.cap });
    const shown = msgs.slice(start);
    await this.addThumbs(shown, kept.slice(start));
    const firstAt = kept[start]?.created_at ?? o.reviewedAt;
    const [inbound, tz, earlier] = await Promise.all([
      this.inboundNumber(o.organizationId, kept),
      loadOrgTimezone(this.db.db, o.organizationId).catch(() => 'Asia/Kolkata'),
      this.db.db.execute(sql`
        SELECT count(*)::int AS n FROM messages
        WHERE organization_id = ${o.organizationId} AND conversation_id = ${o.conversationId}
          AND is_internal = false AND deleted_at IS NULL AND created_at < ${new Date(firstAt).toISOString()}::timestamptz`) as unknown as Promise<Array<{ n: number }>>,
    ]);
    return {
      customer: o.customer,
      channel: o.channel,
      inboundNumber: inbound,
      messages: shown,
      earlierHidden: Number(earlier[0]?.n ?? start),
      knew: o.knew ?? undefined,
      timeZone: tz,
    };
  }

  /** The workspace's saved facts about the customer (old-pipeline cards). */
  async leadFacts(organizationId: string, conversationId: string): Promise<Record<string, unknown> | null> {
    const [r] = (await this.db.db.execute(sql`
      SELECT l.facts FROM conversations c JOIN leads l ON l.id = c.active_lead_id AND l.organization_id = c.organization_id
      WHERE c.id = ${conversationId} AND c.organization_id = ${organizationId}`)) as unknown as Array<{ facts: Record<string, unknown> | null }>;
    return r?.facts ?? null;
  }

  private toMsg(r: Row): ThreadMsg {
    const meta = r.metadata || {};
    const who = threadWhoOf(r.sender_type, meta);
    let text = who === 'customer' ? String(r.content ?? '').trim() : replyTextOf(r.content);
    let media: ThreadMedia | null = null;
    const type = String(meta.mediaType || '').toLowerCase();
    if (MEDIA_KINDS.has(type)) {
      media = { kind: type as ThreadMedia['kind'], label: typeof meta.fileName === 'string' && type === 'document' ? meta.fileName.slice(0, 60) : null };
      if (text && /^\[(image|video|audio|document|sticker)[^\]]*\]$/i.test(text)) text = '';
    } else if (who !== 'customer' && Array.isArray(meta.sentProductNames) && meta.sentProductNames.length) {
      media = { kind: 'image', label: meta.sentProductNames.map(String).slice(0, 4).join(', ') };
    }
    return { id: r.id, at: new Date(r.created_at).toISOString(), who, name: r.staff_name, text, media };
  }

  /** Small previews of the customer's own photos (max 4); others stay labelled chips. */
  private async addThumbs(msgs: ThreadMsg[], rows: Row[]) {
    let n = 0;
    for (let i = msgs.length - 1; i >= 0 && n < MAX_THUMBS; i--) {
      const m = msgs[i];
      const key = rows[i]?.metadata?.storageKey;
      if (m.who !== 'customer' || m.media?.kind !== 'image' || typeof key !== 'string' || !key) continue;
      try {
        const obj = await this.storage.readObject(key);
        const buf = obj?.buffer;
        if (!buf || buf.length > 15 * 1024 * 1024) continue;
        const small = await sharp(buf).rotate().resize({ width: 420, height: 240, fit: 'inside' }).jpeg({ quality: 70 }).toBuffer();
        m.media = { ...m.media, thumb: `data:image/jpeg;base64,${small.toString('base64')}` };
        n++;
      } catch {
        /* a chip is enough */
      }
    }
  }

  /** The workspace number the chat came in on (its newest customer message's instance). */
  private async inboundNumber(organizationId: string, rows: Row[]): Promise<string | null> {
    const inst = [...rows].reverse().find((r) => typeof r.metadata?.providerInstanceId === 'string')?.metadata?.providerInstanceId;
    if (!inst || String(inst).startsWith('playground_instance_')) return null;
    const [w] = (await this.db.db.execute(sql`
      SELECT phone_number FROM whatsapp_instances WHERE organization_id = ${organizationId} AND provider_instance_id = ${inst} LIMIT 1`)) as unknown as Array<{ phone_number: string | null }>;
    const d = String(w?.phone_number ?? '').replace(/\D/g, '');
    return d.length >= 8 ? `+${d}` : null;
  }
}

export { knewLines };
