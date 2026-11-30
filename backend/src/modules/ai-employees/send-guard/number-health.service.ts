import { Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import type { NumberFacts } from './send-guard-rules.util.js';

/** What an AI send pause on a number looks like in `whatsapp_instances.metadata.aiSendPause`. */
export interface AiSendPause {
  at: string;
  reason: NumberPauseReason;
}

export type NumberPauseReason = 'quality_drop' | 'flagged';

export interface NumberRow {
  id: string;
  name: string;
  phoneNumber: string | null;
  provider: string | null;
  providerInstanceId: string | null;
  status: string;
  purpose: string;
  isDefault: boolean;
  isDefaultAgentNotifier: boolean;
  metadata: Record<string, unknown> | null;
}

export type NumberHealth =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'disconnected'
        | 'status_only'
        | 'hidden'
        | 'paused'
        | NumberPauseReason;
    };

const BAD_QUALITY = new Set(['RED', 'LOW', 'FLAGGED']);
const DROPPED_QUALITY = new Set(['YELLOW', 'MEDIUM']);

/**
 * Health of one number for an AI send (plan §4 "health check before each send"). Pure.
 * - not CONNECTED (disconnected, QR, error) → unusable while it lasts;
 * - `purpose = status_only`, or hidden / archived in metadata → never used;
 * - an `aiSendPause` already set → paused until a person resumes it;
 * - quality RED / flagged, or a drop to YELLOW → a new pause (the caller saves it).
 */
export function numberHealth(n: NumberRow): NumberHealth {
  const meta = n.metadata ?? {};
  if (n.purpose === 'status_only') return { ok: false, reason: 'status_only' };
  if (meta.hidden === true || meta.archived === true || meta.deleted === true) {
    return { ok: false, reason: 'hidden' };
  }
  if (meta.aiSendPause && typeof meta.aiSendPause === 'object')
    return { ok: false, reason: 'paused' };
  const rawQuality = meta.qualityRating ?? meta.quality;
  const quality =
    typeof rawQuality === 'string' ? rawQuality.toUpperCase() : '';
  if (meta.flagged === true || BAD_QUALITY.has(quality))
    return { ok: false, reason: 'flagged' };
  if (DROPPED_QUALITY.has(quality))
    return { ok: false, reason: 'quality_drop' };
  if (n.status !== 'CONNECTED') return { ok: false, reason: 'disconnected' };
  return { ok: true };
}

const label = (n: NumberRow) => n.phoneNumber || n.name;

/**
 * Pick the number for an AI WhatsApp send: the one asked for, else the chat's last-used one, else
 * the default notifier, else the default number. A number that fails `numberHealth` is skipped;
 * a quality drop or flag also pauses AI sends (T3 / T4) on it. Pure apart from `onPause`.
 */
export function pickNumber(
  rows: NumberRow[],
  prefer: { requestedId?: string | null; lastUsedProviderId?: string | null },
  onPause?: (n: NumberRow, reason: NumberPauseReason) => void,
): NumberFacts {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const candidates: NumberRow[] = [];
  const add = (n: NumberRow | undefined) => {
    if (n && !candidates.includes(n)) candidates.push(n);
  };
  const requested = prefer.requestedId
    ? byId.get(prefer.requestedId)
    : undefined;
  if (prefer.requestedId && !requested) {
    return {
      instanceId: null,
      provider: null,
      rejectedLabel: 'WhatsApp',
      switched: false,
    };
  }
  add(requested);
  if (prefer.lastUsedProviderId)
    add(rows.find((r) => r.providerInstanceId === prefer.lastUsedProviderId));
  add(rows.find((r) => r.isDefaultAgentNotifier));
  add(rows.find((r) => r.isDefault));
  if (!candidates.length) add(rows[0]);

  let rejected: NumberRow | null = null;
  for (const n of candidates) {
    const h = numberHealth(n);
    if (h.ok) {
      return {
        instanceId: n.id,
        provider: n.provider,
        rejectedLabel: rejected ? label(rejected) : null,
        switched: !!rejected && rejected === candidates[0] && !!requested,
      };
    }
    if (h.reason === 'quality_drop' || h.reason === 'flagged')
      onPause?.(n, h.reason);
    rejected ??= n;
  }
  return {
    instanceId: null,
    provider: null,
    rejectedLabel: rejected ? label(rejected) : 'WhatsApp',
    switched: false,
  };
}

/** Loads the org's numbers and saves / clears the AI send pause. */
@Injectable()
export class NumberHealthService {
  private readonly logger = new Logger(NumberHealthService.name);

  constructor(private readonly database: DatabaseService) {}

  async numbers(organizationId: string): Promise<NumberRow[]> {
    const rows = await this.database.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        phoneNumber: whatsappInstances.phoneNumber,
        provider: whatsappInstances.provider,
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
        purpose: whatsappInstances.purpose,
        isDefault: whatsappInstances.isDefault,
        isDefaultAgentNotifier: whatsappInstances.isDefaultAgentNotifier,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId));
    return rows;
  }

  /** Pick a number and save any new pause found on the way. */
  async pick(
    organizationId: string,
    prefer: { requestedId?: string | null; lastUsedProviderId?: string | null },
  ): Promise<NumberFacts> {
    const rows = await this.numbers(organizationId);
    const pauses: Array<[NumberRow, NumberPauseReason]> = [];
    const picked = pickNumber(rows, prefer, (n, r) => pauses.push([n, r]));
    for (const [n, reason] of pauses)
      await this.pause(organizationId, n.id, reason);
    return picked;
  }

  /** Pause AI sends on a number. Idempotent: an existing pause keeps its first reason and time. */
  async pause(
    organizationId: string,
    instanceId: string,
    reason: NumberPauseReason,
  ): Promise<boolean> {
    try {
      const res = await this.database.db
        .update(whatsappInstances)
        .set({
          metadata: sql`jsonb_set(coalesce(${whatsappInstances.metadata}, '{}'::jsonb), '{aiSendPause}', jsonb_build_object('at', now(), 'reason', ${reason}::text), true)`,
        })
        .where(
          and(
            eq(whatsappInstances.organizationId, organizationId),
            eq(whatsappInstances.id, instanceId),
            sql`(${whatsappInstances.metadata} -> 'aiSendPause') IS NULL`,
          ),
        )
        .returning({ id: whatsappInstances.id });
      if (res.length)
        this.logger.warn(
          `AI sends paused on number ${instanceId} (${reason}), org ${organizationId}`,
        );
      return res.length > 0;
    } catch (err: any) {
      this.logger.warn(
        `pause number ${instanceId} failed: ${err?.message || err}`,
      );
      return false;
    }
  }

  /** A person resumes AI sends on a number (the Budget / numbers page, WS5). */
  async resume(organizationId: string, instanceId: string): Promise<boolean> {
    const res = await this.database.db
      .update(whatsappInstances)
      .set({
        metadata: sql`coalesce(${whatsappInstances.metadata}, '{}'::jsonb) - 'aiSendPause'`,
      })
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.id, instanceId),
        ),
      )
      .returning({ id: whatsappInstances.id });
    return res.length > 0;
  }
}
