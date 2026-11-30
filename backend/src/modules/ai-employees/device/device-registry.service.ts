import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  browserCommands,
  browserDevices,
  browserSessions,
  type BrowserDevice,
} from '../../../core/database/schema/browser_hands.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { DeviceAccessService } from './device-access.service.js';
import { DeviceCommandsService } from './device-commands.service.js';
import {
  jwkThumbprint,
  normalizePublicJwk,
  pairString,
  signatureReplayKey,
  tsWithinSkew,
  verifySignature,
} from './device-crypto.util.js';
import { DeviceNudgeService } from './device-nudge.service.js';
import { DevicePanelEmployeeService } from './device-panel-employee.service.js';
import {
  deviceAttended,
  deviceReachable,
  presenceState,
  type PresenceFacts,
  type PresenceState,
} from './device-presence.util.js';
import {
  MAX_DEVICES_PER_USER,
  PRESENCE_TTL_S,
  SIG_REPLAY_TTL_S,
  presenceKey,
  sigReplayKey,
  type DeviceRevokeReason,
} from './device.constants.js';

export interface PairInput {
  publicKey: unknown;
  name?: unknown;
  extVersion?: unknown;
  capabilities?: unknown;
  grantedOrigins?: unknown;
}

export interface DevicePresence {
  pid: string;
  at: number;
  panel: boolean;
  sessionId: string | null;
}

export interface DeviceView {
  id: string;
  userId: string;
  name: string;
  extVersion: string;
  capabilities: Record<string, boolean>;
  lastSeenAt: Date | null;
  lastPullAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
  revokeReason: string | null;
  state: PresenceState;
  sessionId: string | null;
}

const cleanName = (v: unknown) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'Chrome';

/**
 * Paired browsers (WS8 plan §4): pair, list, revoke, touch, Redis presence `device:on:<id>`
 * (75 s TTL), and the attended facts the channel's isOnline reads.
 */
@Injectable()
export class DeviceRegistryService {
  private readonly logger = new Logger(DeviceRegistryService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly access: DeviceAccessService,
    private readonly nudges: DeviceNudgeService,
    private readonly panelEmployee: DevicePanelEmployeeService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly commands?: DeviceCommandsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async get(deviceId: string): Promise<BrowserDevice | null> {
    if (!/^[0-9a-f-]{36}$/i.test(String(deviceId || ''))) return null;
    const [row] = await this.db.select().from(browserDevices).where(eq(browserDevices.id, deviceId)).limit(1);
    return row ?? null;
  }

  /**
   * Signature replay guard: true the first time a signature is seen (Redis SET NX, 5 min). Keyed on
   * the low-s form, so (r, n−s) of a seen signature counts as seen.
   */
  async claimSignature(sig: string): Promise<boolean> {
    if (!this.redis) return true;
    const key = signatureReplayKey(sig);
    if (!key) return false;
    try {
      return await this.redis.setIfNotExists(sigReplayKey(key), '1', SIG_REPLAY_TTL_S);
    } catch {
      // Redis down: fail closed (the extension retries with a new signature).
      return false;
    }
  }

  /**
   * Pairs a new device. The bearer key's member, the switches, the role rule and the version are
   * checked; `proof` is an ECDSA signature with the new key over `pair\n<thumbprint>\n<ts>`.
   */
  async pair(
    ctx: { organizationId: string; userId: string; role: string; apiKeyId?: string | null },
    input: PairInput,
    proof: { sig: string; ts: string },
  ): Promise<{ deviceId: string; name: string; replaced: string[] }> {
    const extVersion = String(input.extVersion ?? '').slice(0, 20);
    await this.access.assertPairable(ctx.organizationId, ctx.userId, { extVersion, role: ctx.role });
    const jwk = normalizePublicJwk(input.publicKey);
    if (!jwk) throw new BadRequestException({ error: 'bad_key', message: 'publicKey must be a P-256 public JWK.' });
    const thumbprint = jwkThumbprint(jwk);
    if (!tsWithinSkew(proof.ts) || !verifySignature(jwk, pairString(thumbprint, proof.ts), proof.sig))
      throw new UnauthorizedException({ error: 'device_auth' });
    if (!(await this.claimSignature(proof.sig))) throw new UnauthorizedException({ error: 'device_auth' });

    const [existing] = await this.db
      .select()
      .from(browserDevices)
      .where(eq(browserDevices.keyThumbprint, thumbprint))
      .limit(1);
    if (existing) {
      if (existing.userId === ctx.userId && existing.organizationId === ctx.organizationId && !existing.revokedAt)
        return { deviceId: existing.id, name: existing.name, replaced: [] };
      throw new ConflictException({ error: 'key_in_use', message: 'This key is already used. Connect again.' });
    }

    const live = await this.db
      .select({ id: browserDevices.id })
      .from(browserDevices)
      .where(
        and(
          eq(browserDevices.organizationId, ctx.organizationId),
          eq(browserDevices.userId, ctx.userId),
          isNull(browserDevices.revokedAt),
        ),
      )
      .orderBy(asc(browserDevices.createdAt));
    const replaced: string[] = [];
    for (const old of live.slice(0, Math.max(0, live.length - (MAX_DEVICES_PER_USER - 1)))) {
      await this.revoke(old.id, { byUserId: ctx.userId, reason: 'replaced', actorKind: 'human' });
      replaced.push(old.id);
    }
    const name = cleanName(input.name);
    const [row] = await this.db
      .insert(browserDevices)
      .values({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        apiKeyId: ctx.apiKeyId ?? null,
        name,
        publicKey: jwk as unknown as Record<string, string>,
        keyThumbprint: thumbprint,
        extVersion,
        capabilities: boolMap(input.capabilities),
        grantedOrigins: stringList(input.grantedOrigins, 200),
        lastSeenAt: new Date(),
      })
      .returning({ id: browserDevices.id });
    await this.panelEmployee.journalDevice({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      text: 'diary.device_paired',
      params: { name },
      actorKind: 'human',
      actorUserId: ctx.userId,
      deviceId: row.id,
    });
    return { deviceId: row.id, name, replaced };
  }

  async listFor(organizationId: string, userId?: string | null, includeRevoked = false): Promise<DeviceView[]> {
    const rows = await this.db
      .select()
      .from(browserDevices)
      .where(
        and(
          eq(browserDevices.organizationId, organizationId),
          ...(userId ? [eq(browserDevices.userId, userId)] : []),
          ...(includeRevoked ? [] : [isNull(browserDevices.revokedAt)]),
        ),
      )
      .orderBy(desc(browserDevices.createdAt))
      .limit(200);
    const out: DeviceView[] = [];
    for (const d of rows) {
      const facts = await this.facts(d);
      out.push({
        id: d.id,
        userId: d.userId,
        name: d.name,
        extVersion: d.extVersion,
        capabilities: (d.capabilities ?? {}) as Record<string, boolean>,
        lastSeenAt: d.lastSeenAt,
        lastPullAt: d.lastPullAt,
        createdAt: d.createdAt,
        revokedAt: d.revokedAt,
        revokeReason: d.revokeReason,
        state: presenceState(facts),
        sessionId: facts.sessionId ?? null,
      });
    }
    return out;
  }

  /**
   * Revokes a device: cancels its open commands, ends its live sessions, drops its presence and
   * nudges `stop {revoked:true}` (the extension deletes its key on that nudge or on the next 401).
   */
  async revoke(
    deviceId: string,
    by: { byUserId?: string | null; reason: DeviceRevokeReason; actorKind?: 'human' | 'system' | 'extension' },
  ): Promise<boolean> {
    const now = new Date();
    const [row] = await this.db
      .update(browserDevices)
      .set({ revokedAt: now, revokedBy: by.byUserId ?? null, revokeReason: by.reason, updatedAt: now })
      .where(and(eq(browserDevices.id, deviceId), isNull(browserDevices.revokedAt)))
      .returning();
    if (!row) return false;
    // Through the queue when it is there: a scheduled capture read of this device ends its run's page too.
    if (this.commands) await this.commands.cancelFor({ organizationId: row.organizationId, deviceId });
    else
      await this.db
        .update(browserCommands)
        .set({ status: 'cancelled', error: 'stopped', finishedAt: now })
        .where(and(eq(browserCommands.deviceId, deviceId), inArray(browserCommands.status, ['queued', 'leased'])));
    await this.db
      .update(browserSessions)
      .set({ endedAt: now, endReason: 'revoked' })
      .where(and(eq(browserSessions.deviceId, deviceId), isNull(browserSessions.endedAt)));
    await this.redis?.del(presenceKey(deviceId)).catch(() => 0);
    await this.nudges.nudge(deviceId, 'stop', { scope: 'device', revoked: true });
    await this.panelEmployee.journalDevice({
      organizationId: row.organizationId,
      userId: row.userId,
      text: 'diary.device_disconnected',
      params: { name: row.name, reason: by.reason },
      actorKind: by.actorKind === 'human' ? 'human' : 'system',
      actorUserId: by.byUserId ?? null,
      deviceId,
    });
    return true;
  }

  async revokeAllForUser(organizationId: string, userId: string, reason: DeviceRevokeReason, byUserId?: string | null) {
    const rows = await this.db
      .select({ id: browserDevices.id })
      .from(browserDevices)
      .where(
        and(
          eq(browserDevices.organizationId, organizationId),
          eq(browserDevices.userId, userId),
          isNull(browserDevices.revokedAt),
        ),
      );
    let n = 0;
    for (const r of rows) if (await this.revoke(r.id, { reason, byUserId, actorKind: 'system' })) n++;
    return n;
  }

  /** A signed pull: last_pull_at (+ version / origins / capabilities when sent). */
  async touchPull(
    deviceId: string,
    report: { extVersion?: unknown; grantedOrigins?: unknown; capabilities?: unknown } = {},
  ): Promise<void> {
    const now = new Date();
    await this.db
      .update(browserDevices)
      .set({
        lastPullAt: now,
        lastSeenAt: now,
        updatedAt: now,
        ...(typeof report.extVersion === 'string' && report.extVersion
          ? { extVersion: report.extVersion.slice(0, 20) }
          : {}),
        ...(Array.isArray(report.grantedOrigins) ? { grantedOrigins: stringList(report.grantedOrigins, 200) } : {}),
        ...(report.capabilities && typeof report.capabilities === 'object'
          ? { capabilities: boolMap(report.capabilities) }
          : {}),
      })
      .where(eq(browserDevices.id, deviceId));
  }

  async touchSeen(deviceId: string, extVersion?: string): Promise<void> {
    const now = new Date();
    await this.db
      .update(browserDevices)
      .set({ lastSeenAt: now, updatedAt: now, ...(extVersion ? { extVersion: extVersion.slice(0, 20) } : {}) })
      .where(eq(browserDevices.id, deviceId));
  }

  async setPresence(deviceId: string, p: Omit<DevicePresence, 'at'>): Promise<void> {
    await this.redis
      ?.set(presenceKey(deviceId), JSON.stringify({ ...p, at: Date.now() }), PRESENCE_TTL_S)
      .catch(() => undefined);
  }

  /** Drops presence only if it still belongs to this socket (a newer socket may have taken over). */
  async clearPresence(deviceId: string, pid: string): Promise<void> {
    const cur = await this.presence(deviceId);
    if (cur && cur.pid === pid) await this.redis?.del(presenceKey(deviceId)).catch(() => 0);
  }

  async presence(deviceId: string): Promise<DevicePresence | null> {
    try {
      const raw = await this.redis?.get(presenceKey(deviceId));
      return raw ? (JSON.parse(raw) as DevicePresence) : null;
    } catch {
      return null;
    }
  }

  /** The panel was seen for this session (pull with panelOpen, or the socket heartbeat). */
  async touchSession(deviceId: string, sessionId: string | null | undefined): Promise<void> {
    if (!sessionId || !/^[0-9a-f-]{36}$/i.test(sessionId)) return;
    await this.db
      .update(browserSessions)
      .set({ panelSeenAt: new Date() })
      .where(
        and(
          eq(browserSessions.id, sessionId),
          eq(browserSessions.deviceId, deviceId),
          isNull(browserSessions.endedAt),
        ),
      );
  }

  async liveSession(deviceId: string) {
    const [s] = await this.db
      .select()
      .from(browserSessions)
      .where(and(eq(browserSessions.deviceId, deviceId), isNull(browserSessions.endedAt)))
      .orderBy(desc(browserSessions.startedAt))
      .limit(1);
    return s ?? null;
  }

  async facts(device: BrowserDevice): Promise<PresenceFacts & { sessionId?: string | null }> {
    const [p, s] = await Promise.all([this.presence(device.id), this.liveSession(device.id)]);
    return {
      presenceAt: p?.at ?? null,
      lastPullAt: device.lastPullAt?.getTime() ?? null,
      revoked: !!device.revokedAt,
      session: s
        ? {
            panelSeenAt: s.panelSeenAt?.getTime() ?? null,
            lastClickAt: s.lastClickAt?.getTime() ?? null,
            endedAt: s.endedAt?.getTime() ?? null,
          }
        : null,
      sessionId: s?.id ?? null,
    };
  }

  /** The member's device the next command goes to: the live one seen last. */
  async liveDeviceFor(organizationId: string, userId: string): Promise<BrowserDevice | null> {
    const [row] = await this.db
      .select()
      .from(browserDevices)
      .where(
        and(
          eq(browserDevices.organizationId, organizationId),
          eq(browserDevices.userId, userId),
          isNull(browserDevices.revokedAt),
        ),
      )
      .orderBy(sql`greatest(coalesce(${browserDevices.lastPullAt}, 'epoch'), coalesce(${browserDevices.lastSeenAt}, 'epoch')) desc`)
      .limit(1);
    return row ?? null;
  }

  async reachable(device: BrowserDevice): Promise<boolean> {
    return deviceReachable(await this.facts(device));
  }

  async attended(device: BrowserDevice): Promise<boolean> {
    return deviceAttended(await this.facts(device));
  }
}

function boolMap(v: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 20))
      if (/^[a-zA-Z]{1,30}$/.test(k)) out[k] = x === true;
  return out;
}

function stringList(v: unknown, max: number): string[] {
  return (Array.isArray(v) ? v : [])
    .map((s) => String(s ?? '').trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, max);
}
