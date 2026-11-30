import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  auditLogs,
  devDeviceCodes,
  devSshKeys,
  devTokens,
  developers,
  mcpApiKeys,
  organizationMemberships,
  platformSettings,
  refreshTokens,
  userPasskeys,
  users,
} from '../../core/database/schema/index.js';
import { isPlatformOwner } from '../bot-command-center/platform-owner.guard.js';
import { SALES_FUNNEL_SETTINGS_KEY } from '../../shared/auth/super-admin-gate/gate-settings.util.js';
import {
  DEFAULT_COOLIFY_URL,
  DEFAULT_PROD_HOST,
  DEVICE_CODE_TTL_MS,
  DEV_TOKEN_PREFIX,
  DEV_TOKEN_TTL_MS,
  authorizedKeysLine,
  checkHostSignature,
  cleanClientInfo,
  hostBodySignature,
  newDevToken,
  newDeviceCode,
  newUserCode,
  normalizeUserCode,
  parseSshPublicKey,
  sha256Hex,
} from './dev-access.util.js';

/** The platform owner (CTO). `elevated` = Super Admin rights from the PIN / OTP gate: never enough here. */
export type DevAdminActor = { userId: string; elevated?: boolean };

/** Coolify statuses the CTO can set (Coolify's API cannot invite or remove members). */
export const COOLIFY_STATUSES = ['none', 'requested', 'invited', 'active', 'remove_pending', 'removed'] as const;
export type CoolifyStatus = (typeof COOLIFY_STATUSES)[number];

const MAX_SSH_KEYS_PER_DEV = 5;
const COOLIFY_CACHE_MS = 60_000;

/**
 * Developer access to Leadhood prod: who is a developer (the CTO marks members of the Leadhood
 * workspace), the device-code approval for `scripts/dev/dev-setup.sh` (passkey required), the
 * short-lived dev token it gets, the SSH public keys it uploads, the signed list the prod host
 * syncs into /root/.ssh/authorized_keys every minute, and one-click removal.
 */
@Injectable()
export class DevAccessService {
  private readonly logger = new Logger(DevAccessService.name);
  private coolifyCache: { at: number; emails: Set<string> | null; error: string | null } | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- settings

  /** The Leadhood workspace (System Console → Sales funnel). Developers are its members. */
  async ventaiqOrgId(): Promise<string | null> {
    const [row] = await this.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, SALES_FUNNEL_SETTINGS_KEY))
      .limit(1);
    const id = (row?.value as any)?.organizationId;
    return typeof id === 'string' && id ? id : null;
  }

  private urls() {
    const api = (this.config.get<string>('API_PUBLIC_URL') || this.config.get<string>('BACKEND_URL') || 'http://localhost:4000').replace(/\/$/, '');
    const frontend = (this.config.get<string>('FRONTEND_URL') || 'http://localhost:3000').replace(/\/$/, '');
    return {
      api,
      frontend,
      mcpUrl: `${api}/api/mcp`,
      prodHost: this.config.get<string>('DEV_PROD_SSH_HOST') || DEFAULT_PROD_HOST,
      coolifyUrl: (this.config.get<string>('COOLIFY_URL') || DEFAULT_COOLIFY_URL).replace(/\/$/, ''),
    };
  }

  private async audit(actorUserId: string, action: string, targetUserId: string, metadata: Record<string, unknown> = {}) {
    const org = await this.ventaiqOrgId();
    if (!org) {
      this.logger.warn(`dev access audit skipped (no Leadhood workspace set): ${action} ${targetUserId}`);
      return;
    }
    await this.db.insert(auditLogs).values({
      organizationId: org,
      userId: actorUserId,
      action: `dev_access.${action}`,
      resource: targetUserId,
      metadata,
    });
  }

  /** Active developer = marked, not removed, an active account, a member of the Leadhood workspace (not blocked). */
  async isActiveDeveloper(userId: string): Promise<boolean> {
    const org = await this.ventaiqOrgId();
    if (!org) return false;
    const rows = await this.db
      .select({ userId: developers.userId })
      .from(developers)
      .innerJoin(users, eq(users.id, developers.userId))
      .innerJoin(
        organizationMemberships,
        and(eq(organizationMemberships.userId, developers.userId), eq(organizationMemberships.organizationId, org)),
      )
      .where(
        and(
          eq(developers.userId, userId),
          isNull(developers.removedAt),
          isNull(users.deletedAt),
          eq(users.status, 'active'),
          isNull(organizationMemberships.blockedAt),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  // ---------------------------------------------------------------- device code (setup script)

  /** Script step 1: a device code (secret, for polling) and a user code + link for the browser. */
  async startDevice(clientInfo: unknown) {
    const deviceCode = newDeviceCode();
    const { frontend } = this.urls();
    for (let attempt = 0; attempt < 5; attempt++) {
      const userCode = newUserCode();
      const [row] = await this.db
        .insert(devDeviceCodes)
        .values({
          deviceCodeHash: sha256Hex(deviceCode),
          userCode,
          clientInfo: cleanClientInfo(clientInfo),
          expiresAt: new Date(Date.now() + DEVICE_CODE_TTL_MS),
        })
        .onConflictDoNothing()
        .returning({ id: devDeviceCodes.id });
      if (!row) continue;
      const verificationUrl = `${frontend}/dashboard/developer-device`;
      return {
        deviceCode,
        userCode,
        verificationUrl,
        verificationUrlComplete: `${verificationUrl}?code=${userCode}`,
        interval: 3,
        expiresIn: Math.floor(DEVICE_CODE_TTL_MS / 1000),
      };
    }
    throw new ServiceUnavailableException('Could not make a code. Try again.');
  }

  /** Script step 3: pending until a developer approves; then the dev token, once. */
  async pollDevice(deviceCode: unknown) {
    const code = String(deviceCode ?? '');
    if (!code || code.length > 100) throw new BadRequestException('deviceCode is required');
    const [row] = await this.db
      .select()
      .from(devDeviceCodes)
      .where(eq(devDeviceCodes.deviceCodeHash, sha256Hex(code)))
      .limit(1);
    if (!row) return { status: 'invalid' as const };
    if (row.status === 'pending') {
      return row.expiresAt.getTime() < Date.now() ? { status: 'expired' as const } : { status: 'pending' as const };
    }
    if (row.status !== 'approved' || !row.userId) return { status: row.status as 'denied' | 'used' | 'revoked' | 'no_passkey' };
    // Hand the token out once: only the poll that flips approved → used gets it.
    const [claimed] = await this.db
      .update(devDeviceCodes)
      .set({ status: 'used' })
      .where(and(eq(devDeviceCodes.id, row.id), eq(devDeviceCodes.status, 'approved')))
      .returning({ id: devDeviceCodes.id });
    if (!claimed) return { status: 'used' as const };
    if (!(await this.isActiveDeveloper(row.userId))) return { status: 'revoked' as const };
    const token = newDevToken();
    const expiresAt = new Date(Date.now() + DEV_TOKEN_TTL_MS);
    await this.db.insert(devTokens).values({ userId: row.userId, tokenHash: sha256Hex(token), deviceCodeId: row.id, expiresAt });
    const [u] = await this.db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, row.userId)).limit(1);
    return { status: 'approved' as const, token, expiresAt: expiresAt.toISOString(), user: u ?? null };
  }

  private async pendingByUserCode(userCode: unknown) {
    const code = normalizeUserCode(userCode);
    if (!code) throw new BadRequestException('Enter the 8-letter code the setup script printed.');
    const [row] = await this.db.select().from(devDeviceCodes).where(eq(devDeviceCodes.userCode, code)).limit(1);
    if (!row) throw new NotFoundException('No setup request with this code. Run the setup script again.');
    return row;
  }

  /** What the approve page shows before the developer presses Approve. */
  async describeDevice(userId: string, userCode: unknown) {
    const row = await this.pendingByUserCode(userCode);
    const expired = row.expiresAt.getTime() < Date.now();
    const [passkeys] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(userPasskeys)
      .where(eq(userPasskeys.userId, userId));
    const isDeveloper = await this.isActiveDeveloper(userId);
    const hasPasskey = Number(passkeys?.n ?? 0) > 0;
    let status = row.status;
    // A developer with no passkey cannot approve: end the code so the script stops and says why.
    if (row.status === 'pending' && !expired && isDeveloper && !hasPasskey) {
      await this.db
        .update(devDeviceCodes)
        .set({ status: 'no_passkey', userId })
        .where(and(eq(devDeviceCodes.id, row.id), eq(devDeviceCodes.status, 'pending')));
      status = 'no_passkey';
    }
    return {
      userCode: row.userCode,
      status: status === 'pending' && expired ? 'expired' : status,
      clientInfo: row.clientInfo,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      isDeveloper,
      hasPasskey,
    };
  }

  /** Called after the passkey check passed (DevAccessController verifies it first). */
  async approveDevice(userId: string, userCode: unknown, passkeyId: string) {
    if (!(await this.isActiveDeveloper(userId))) {
      throw new ForbiddenException('Only Leadhood developers can approve the setup. Ask the CTO to mark you as a developer.');
    }
    const row = await this.pendingByUserCode(userCode);
    if (row.status !== 'pending' || row.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('This code is no longer waiting. Run the setup script again.');
    }
    const [done] = await this.db
      .update(devDeviceCodes)
      .set({ status: 'approved', userId, approvedAt: new Date() })
      .where(and(eq(devDeviceCodes.id, row.id), eq(devDeviceCodes.status, 'pending')))
      .returning({ id: devDeviceCodes.id });
    if (!done) throw new BadRequestException('This code is no longer waiting. Run the setup script again.');
    await this.audit(userId, 'device_approved', userId, { userCode: row.userCode, client: row.clientInfo, passkeyId });
    return { ok: true };
  }

  async denyDevice(userId: string, userCode: unknown) {
    const row = await this.pendingByUserCode(userCode);
    await this.db
      .update(devDeviceCodes)
      .set({ status: 'denied', userId })
      .where(and(eq(devDeviceCodes.id, row.id), eq(devDeviceCodes.status, 'pending')));
    return { ok: true };
  }

  // ---------------------------------------------------------------- dev token (script calls)

  /** "Bearer vdt_…" → the developer, or 401. Also checks they are still a developer. */
  async authDevToken(authorization: unknown): Promise<{ userId: string; tokenId: string }> {
    const m = /^Bearer\s+(\S+)$/i.exec(String(authorization ?? ''));
    const token = m?.[1] ?? '';
    if (!token.startsWith(DEV_TOKEN_PREFIX)) throw new UnauthorizedException('Developer token missing. Run the setup script again.');
    const [row] = await this.db
      .select({ id: devTokens.id, userId: devTokens.userId })
      .from(devTokens)
      .where(and(eq(devTokens.tokenHash, sha256Hex(token)), isNull(devTokens.revokedAt), gt(devTokens.expiresAt, new Date())))
      .limit(1);
    if (!row) throw new UnauthorizedException('Developer token expired or removed. Run the setup script again.');
    if (!(await this.isActiveDeveloper(row.userId))) throw new UnauthorizedException('Your developer access was removed.');
    await this.db.update(devTokens).set({ lastUsedAt: new Date() }).where(eq(devTokens.id, row.id));
    return { userId: row.userId, tokenId: row.id };
  }

  /** What the setup script needs: hosts, links and the developer's current state. */
  async me(userId: string) {
    const urls = this.urls();
    const [u] = await this.db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
    const [dev] = await this.db.select().from(developers).where(eq(developers.userId, userId)).limit(1);
    const keys = await this.liveKeysOf([userId]);
    return {
      user: u ?? null,
      prodHost: urls.prodHost,
      sshUser: 'root',
      mcpUrl: urls.mcpUrl,
      coolify: { url: urls.coolifyUrl, status: dev?.coolifyStatus ?? 'none' },
      sshKeys: keys.map((k) => ({ id: k.id, fingerprint: k.fingerprint, createdAt: k.createdAt, lastSeenByHostAt: k.lastSeenByHostAt })),
    };
  }

  private liveKeysOf(userIds: string[]) {
    if (!userIds.length) return Promise.resolve([] as (typeof devSshKeys.$inferSelect)[]);
    return this.db
      .select()
      .from(devSshKeys)
      .where(and(inArray(devSshKeys.userId, userIds), isNull(devSshKeys.removedAt)));
  }

  /** The script uploads the PUBLIC key only. Same key again = no change. */
  async addSshKey(userId: string, publicKey: unknown) {
    let parsed;
    try {
      parsed = parseSshPublicKey(publicKey);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const live = await this.liveKeysOf([userId]);
    const same = live.find((k) => k.fingerprint === parsed.fingerprint);
    if (same) return { ok: true, id: same.id, fingerprint: same.fingerprint, added: false };
    const takenByOther = await this.db
      .select({ id: devSshKeys.id })
      .from(devSshKeys)
      .where(and(eq(devSshKeys.fingerprint, parsed.fingerprint), isNull(devSshKeys.removedAt)))
      .limit(1);
    if (takenByOther.length) throw new BadRequestException('This key is already saved for another developer. Make a new key.');
    if (live.length >= MAX_SSH_KEYS_PER_DEV) {
      throw new BadRequestException(`You already have ${MAX_SSH_KEYS_PER_DEV} SSH keys. Ask the CTO to remove an old one.`);
    }
    const [row] = await this.db
      .insert(devSshKeys)
      .values({ userId, publicKey: parsed.line, fingerprint: parsed.fingerprint, comment: parsed.comment })
      .returning({ id: devSshKeys.id });
    await this.audit(userId, 'ssh_key_added', userId, { fingerprint: parsed.fingerprint, type: parsed.type });
    return { ok: true, id: row.id, fingerprint: parsed.fingerprint, added: true };
  }

  /** The script's Coolify step: tells the CTO the developer needs a Coolify account. */
  async requestCoolify(userId: string) {
    const [dev] = await this.db.select().from(developers).where(eq(developers.userId, userId)).limit(1);
    const urls = this.urls();
    if (dev && ['none', 'removed'].includes(dev.coolifyStatus)) {
      await this.db
        .update(developers)
        .set({ coolifyStatus: 'requested', coolifyUpdatedAt: new Date() })
        .where(eq(developers.userId, userId));
      await this.audit(userId, 'coolify_requested', userId);
    }
    const [after] = await this.db.select({ s: developers.coolifyStatus }).from(developers).where(eq(developers.userId, userId)).limit(1);
    return {
      status: after?.s ?? 'none',
      url: urls.coolifyUrl,
      note: 'Coolify has no API to invite members. The CTO invites your email in Coolify (Team → Members); you then get an email to set your Coolify password.',
    };
  }

  // ---------------------------------------------------------------- prod host key sync

  /**
   * The signed list the prod host writes into its managed authorized_keys block. Every live key of
   * every active developer. An empty list is a real answer (everyone removed).
   */
  async hostKeys(headers: { ts?: unknown; host?: unknown; signature?: unknown }) {
    const secret = this.config.get<string>('DEV_ACCESS_HOST_SECRET');
    const refused = checkHostSignature(secret, headers.ts, headers.host, headers.signature);
    if (refused === 'not_configured') throw new ServiceUnavailableException('Developer key sync is not set up on the server.');
    if (refused) throw new UnauthorizedException(`Key sync refused: ${refused}`);
    const org = await this.ventaiqOrgId();
    const rows = org
      ? await this.db
          .select({ id: devSshKeys.id, publicKey: devSshKeys.publicKey, fingerprint: devSshKeys.fingerprint, email: users.email })
          .from(devSshKeys)
          .innerJoin(developers, eq(developers.userId, devSshKeys.userId))
          .innerJoin(users, eq(users.id, devSshKeys.userId))
          .innerJoin(
            organizationMemberships,
            and(eq(organizationMemberships.userId, devSshKeys.userId), eq(organizationMemberships.organizationId, org)),
          )
          .where(
            and(
              isNull(devSshKeys.removedAt),
              isNull(developers.removedAt),
              isNull(users.deletedAt),
              eq(users.status, 'active'),
              isNull(organizationMemberships.blockedAt),
            ),
          )
          .orderBy(devSshKeys.createdAt)
      : [];
    if (rows.length) {
      await this.db
        .update(devSshKeys)
        .set({ lastSeenByHostAt: new Date() })
        .where(inArray(devSshKeys.id, rows.map((r) => r.id)));
    }
    const body = JSON.stringify({
      generatedAt: new Date().toISOString(),
      host: String(headers.host),
      keys: rows.map((r) => ({ fingerprint: r.fingerprint, line: authorizedKeysLine(r.publicKey, r.email) })),
    });
    return { body, signature: hostBodySignature(secret as string, body) };
  }

  // ---------------------------------------------------------------- System Console → Developers (platform owner)

  /** Only the platform owner (CTO): checked on every call, not just by the controller guard. */
  private async assertOwner(actor: DevAdminActor) {
    if (actor.elevated || !(await isPlatformOwner(this.database.db, actor.userId))) {
      throw new ForbiddenException('Only the platform owner (CTO) can manage developer access.');
    }
  }

  /** Live Coolify team members' emails (read-only API), when COOLIFY_API_TOKEN is set. */
  private async coolifyMembers(): Promise<{ emails: Set<string> | null; error: string | null }> {
    const token = this.config.get<string>('COOLIFY_API_TOKEN');
    if (!token) return { emails: null, error: null };
    const c = this.coolifyCache;
    if (c && Date.now() - c.at < COOLIFY_CACHE_MS) return c;
    let result: { emails: Set<string> | null; error: string | null };
    try {
      const res = await fetch(`${this.urls().coolifyUrl}/api/v1/team/members`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`Coolify answered ${res.status}`);
      const list = (await res.json()) as Array<{ email?: string }>;
      result = { emails: new Set(list.map((m) => String(m.email || '').toLowerCase()).filter(Boolean)), error: null };
    } catch (e) {
      result = { emails: null, error: (e as Error).message };
    }
    this.coolifyCache = { at: Date.now(), ...result };
    return result;
  }

  /** Members of the Leadhood workspace (and anyone still marked) with all their access. */
  async list(actor: DevAdminActor) {
    await this.assertOwner(actor);
    const org = await this.ventaiqOrgId();
    const urls = this.urls();
    const members = org
      ? await this.db
          .select({
            userId: users.id,
            name: users.name,
            email: users.email,
            role: organizationMemberships.role,
            blockedAt: organizationMemberships.blockedAt,
          })
          .from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(and(eq(organizationMemberships.organizationId, org), isNull(users.deletedAt)))
      : [];
    const devRows = await this.db.select().from(developers);
    const ids = [...new Set([...members.map((m) => m.userId), ...devRows.map((d) => d.userId)])];
    const extra = ids.filter((id) => !members.some((m) => m.userId === id));
    const extraUsers = extra.length
      ? await this.db.select({ userId: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, extra))
      : [];
    const [passkeys, keys, tokens, mcpKeys, coolify] = await Promise.all([
      ids.length
        ? this.db
            .select({ id: userPasskeys.id, userId: userPasskeys.userId, name: userPasskeys.name, rpId: userPasskeys.rpId, createdAt: userPasskeys.createdAt, lastUsedAt: userPasskeys.lastUsedAt })
            .from(userPasskeys)
            .where(inArray(userPasskeys.userId, ids))
        : [],
      this.liveKeysOf(ids),
      ids.length
        ? this.db
            .select({ userId: devTokens.userId, n: sql<number>`count(*)::int`, last: sql<string | null>`max(${devTokens.createdAt})` })
            .from(devTokens)
            .where(and(inArray(devTokens.userId, ids), isNull(devTokens.revokedAt), gt(devTokens.expiresAt, new Date())))
            .groupBy(devTokens.userId)
        : [],
      ids.length && org
        ? this.db
            .select({ userId: mcpApiKeys.createdByUserId, n: sql<number>`count(*)::int` })
            .from(mcpApiKeys)
            .where(and(eq(mcpApiKeys.organizationId, org), inArray(mcpApiKeys.createdByUserId, ids), isNull(mcpApiKeys.revokedAt)))
            .groupBy(mcpApiKeys.createdByUserId)
        : [],
      this.coolifyMembers(),
    ]);
    const people = [...members.map((m) => ({ ...m, member: true })), ...extraUsers.map((u) => ({ ...u, role: null, blockedAt: null, member: false }))];
    return {
      ventaiqOrganizationId: org,
      prodHost: urls.prodHost,
      coolifyUrl: urls.coolifyUrl,
      coolifyMembersUrl: `${urls.coolifyUrl}/team/members`,
      coolifyApi: { configured: !!this.config.get<string>('COOLIFY_API_TOKEN'), error: coolify.error, canInvite: false },
      hostSyncConfigured: (this.config.get<string>('DEV_ACCESS_HOST_SECRET') || '').length >= 32,
      developers: people
        .map((p) => {
          const dev = devRows.find((d) => d.userId === p.userId) ?? null;
          const isDeveloper = !!dev && !dev.removedAt;
          return {
            userId: p.userId,
            name: p.name,
            email: p.email,
            role: p.role,
            member: p.member,
            blocked: !!p.blockedAt,
            isDeveloper,
            markedAt: dev?.markedAt ?? null,
            removedAt: dev?.removedAt ?? null,
            passkeys: passkeys.filter((x) => x.userId === p.userId).map(({ userId: _u, ...x }) => x),
            sshKeys: keys
              .filter((k) => k.userId === p.userId)
              .map((k) => ({ id: k.id, fingerprint: k.fingerprint, comment: k.comment, createdAt: k.createdAt, lastSeenByHostAt: k.lastSeenByHostAt })),
            activeDevTokens: Number(tokens.find((t) => t.userId === p.userId)?.n ?? 0),
            lastDevTokenAt: tokens.find((t) => t.userId === p.userId)?.last ?? null,
            mcpConnections: Number(mcpKeys.find((k) => k.userId === p.userId)?.n ?? 0),
            coolify: {
              status: (dev?.coolifyStatus ?? 'none') as CoolifyStatus,
              updatedAt: dev?.coolifyUpdatedAt ?? null,
              /** true/false from Coolify's read-only team list; null when not checked. */
              inCoolifyTeam: coolify.emails ? coolify.emails.has(String(p.email || '').toLowerCase()) : null,
            },
          };
        })
        .sort((a, b) => Number(b.isDeveloper) - Number(a.isDeveloper) || String(a.name).localeCompare(String(b.name))),
    };
  }

  private async assertUser(userId: unknown) {
    const id = String(userId ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('userId is required');
    const [u] = await this.db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, id)).limit(1);
    if (!u) throw new NotFoundException('User not found');
    return u;
  }

  /** Mark a member of the Leadhood workspace as a developer (or mark again after a removal). */
  async markDeveloper(actor: DevAdminActor, userId: unknown) {
    await this.assertOwner(actor);
    const u = await this.assertUser(userId);
    const org = await this.ventaiqOrgId();
    if (!org) throw new BadRequestException('Set the Leadhood workspace first (System Console → Sales funnel).');
    const [m] = await this.db
      .select({ id: organizationMemberships.id })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, org), eq(organizationMemberships.userId, u.id)))
      .limit(1);
    if (!m) throw new BadRequestException('Only members of the Leadhood workspace can be developers. Invite them to the team first.');
    await this.db
      .insert(developers)
      .values({ userId: u.id, markedBy: actor.userId })
      .onConflictDoUpdate({ target: developers.userId, set: { markedBy: actor.userId, markedAt: new Date(), removedAt: null, removedBy: null } });
    await this.audit(actor.userId, 'developer_marked', u.id, { email: u.email });
    return { ok: true };
  }

  async removeSshKey(actor: DevAdminActor, keyId: unknown) {
    await this.assertOwner(actor);
    const id = String(keyId ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('keyId is required');
    const [row] = await this.db
      .update(devSshKeys)
      .set({ removedAt: new Date(), removedBy: actor.userId })
      .where(and(eq(devSshKeys.id, id), isNull(devSshKeys.removedAt)))
      .returning({ userId: devSshKeys.userId, fingerprint: devSshKeys.fingerprint });
    if (!row) throw new NotFoundException('SSH key not found (maybe already removed)');
    await this.audit(actor.userId, 'ssh_key_removed', row.userId, { fingerprint: row.fingerprint });
    return { ok: true, note: 'The prod host drops this key on its next sync (within about a minute).' };
  }

  /** Coolify checklist: the CTO did the step in Coolify, then records it here. */
  async setCoolifyStatus(actor: DevAdminActor, userId: unknown, status: unknown) {
    await this.assertOwner(actor);
    const u = await this.assertUser(userId);
    if (!COOLIFY_STATUSES.includes(status as CoolifyStatus)) {
      throw new BadRequestException(`status must be one of: ${COOLIFY_STATUSES.join(', ')}`);
    }
    const [row] = await this.db
      .update(developers)
      .set({ coolifyStatus: status as CoolifyStatus, coolifyUpdatedAt: new Date() })
      .where(eq(developers.userId, u.id))
      .returning({ userId: developers.userId });
    if (!row) throw new BadRequestException('Mark this person as a developer first.');
    await this.audit(actor.userId, 'coolify_status', u.id, { status });
    return { ok: true, status };
  }

  /**
   * One click when a developer leaves: not a developer any more, every SSH key removed (the host
   * drops them within a minute), dev tokens and waiting setup codes revoked, their MCP
   * connections in the Leadhood workspace revoked, and their Coolify account put on the
   * "remove in Coolify" checklist. Their passkeys and Leadhood login stay (remove them from the
   * team for that).
   */
  async removeAll(actor: DevAdminActor, userId: unknown) {
    await this.assertOwner(actor);
    const u = await this.assertUser(userId);
    const now = new Date();
    const org = await this.ventaiqOrgId();
    const result = await this.db.transaction(async (tx) => {
      const [dev] = await tx.select().from(developers).where(eq(developers.userId, u.id)).limit(1);
      if (dev) {
        const coolifyStatus: CoolifyStatus = ['requested', 'invited', 'active'].includes(dev.coolifyStatus)
          ? 'remove_pending'
          : dev.coolifyStatus === 'remove_pending'
            ? 'remove_pending'
            : 'none';
        await tx
          .update(developers)
          .set({
            removedAt: dev.removedAt ?? now,
            removedBy: dev.removedAt ? dev.removedBy : actor.userId,
            coolifyStatus: dev.coolifyStatus === 'removed' ? 'removed' : coolifyStatus,
            coolifyUpdatedAt: now,
          })
          .where(eq(developers.userId, u.id));
      }
      const keys = await tx
        .update(devSshKeys)
        .set({ removedAt: now, removedBy: actor.userId })
        .where(and(eq(devSshKeys.userId, u.id), isNull(devSshKeys.removedAt)))
        .returning({ fingerprint: devSshKeys.fingerprint });
      const tokens = await tx
        .update(devTokens)
        .set({ revokedAt: now })
        .where(and(eq(devTokens.userId, u.id), isNull(devTokens.revokedAt)))
        .returning({ id: devTokens.id });
      await tx
        .update(devDeviceCodes)
        .set({ status: 'revoked' })
        .where(and(eq(devDeviceCodes.userId, u.id), inArray(devDeviceCodes.status, ['pending', 'approved'])));
      const mcp = org
        ? await tx
            .update(mcpApiKeys)
            .set({ revokedAt: now })
            .where(and(eq(mcpApiKeys.organizationId, org), eq(mcpApiKeys.createdByUserId, u.id), isNull(mcpApiKeys.revokedAt)))
            .returning({ id: mcpApiKeys.id })
        : [];
      const [after] = await tx.select({ s: developers.coolifyStatus }).from(developers).where(eq(developers.userId, u.id)).limit(1);
      return {
        sshKeysRemoved: keys.map((k) => k.fingerprint),
        devTokensRevoked: tokens.length,
        mcpConnectionsRevoked: mcp.length,
        coolifyStatus: (after?.s ?? 'none') as CoolifyStatus,
      };
    });
    await this.audit(actor.userId, 'access_removed', u.id, { email: u.email, ...result });
    return {
      ok: true,
      ...result,
      next:
        result.coolifyStatus === 'remove_pending'
          ? `Remove ${u.email} in Coolify (${this.urls().coolifyUrl}/team/members), then press "Coolify removed".`
          : null,
    };
  }

  // ---------------------------------------------------------------- Freeze / delete any user

  /** Platform owners and the CTO's own account cannot be frozen or deleted here. */
  private async assertTarget(actor: DevAdminActor, userId: unknown) {
    const u = await this.assertUser(userId);
    if (u.id === actor.userId) throw new BadRequestException('You cannot change your own account here.');
    const [row] = await this.db
      .select({ owner: users.isPlatformOwner, deletedAt: users.deletedAt, status: users.status, email: users.email })
      .from(users)
      .where(eq(users.id, u.id))
      .limit(1);
    if (row?.owner) throw new ForbiddenException('A platform owner cannot be changed here.');
    return { id: u.id, email: u.email, deleted: !!row?.deletedAt, status: row?.status ?? 'active' };
  }

  /**
   * Every user in every workspace (search by name, email or phone), with their access. Status:
   * active | frozen (suspended) | deleted. "Last sign-in" = the newest session (refresh token).
   */
  async searchUsers(actor: DevAdminActor, q: unknown, status: unknown) {
    await this.assertOwner(actor);
    const term = typeof q === 'string' ? q.trim().slice(0, 80) : '';
    const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const st = ['active', 'frozen', 'deleted'].includes(String(status)) ? String(status) : 'all';
    const rows = (await this.db.execute(sql`
      SELECT u.id, u.name, u.email, u.profile->>'whatsappNumber' AS phone, u.status, u.deleted_at,
             u.is_super_admin, u.is_platform_owner, u.created_at,
             (SELECT max(rt.created_at) FROM refresh_tokens rt WHERE rt.user_id = u.id) AS last_sign_in,
             (SELECT coalesce(json_agg(json_build_object('name', coalesce(nullif(trim(bp.company_name), ''), o.slug), 'role', m.role, 'blocked', m.blocked_at IS NOT NULL)), '[]'::json)
                FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL
                LEFT JOIN business_profiles bp ON bp.organization_id = o.id
               WHERE m.user_id = u.id) AS orgs,
             (SELECT count(*)::int FROM user_passkeys p WHERE p.user_id = u.id) AS passkeys,
             (SELECT count(*)::int FROM dev_ssh_keys k WHERE k.user_id = u.id AND k.removed_at IS NULL) AS ssh_keys,
             (SELECT count(*)::int FROM dev_tokens t WHERE t.user_id = u.id AND t.revoked_at IS NULL AND t.expires_at > now()) AS dev_tokens,
             d.removed_at IS NULL AND d.user_id IS NOT NULL AS is_developer, d.coolify_status
        FROM users u
        LEFT JOIN developers d ON d.user_id = u.id
       WHERE (${term} = '' OR u.name ILIKE ${like} OR u.email ILIKE ${like} OR coalesce(u.profile->>'whatsappNumber', '') ILIKE ${like})
         AND (${st} = 'all'
              OR (${st} = 'deleted' AND u.deleted_at IS NOT NULL)
              OR (${st} = 'frozen' AND u.deleted_at IS NULL AND u.status = 'suspended')
              OR (${st} = 'active' AND u.deleted_at IS NULL AND u.status = 'active'))
       ORDER BY u.is_platform_owner DESC, (d.user_id IS NOT NULL) DESC, u.created_at DESC
       LIMIT 200`)) as unknown as Array<Record<string, any>>;
    return {
      users: rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        phone: r.phone ?? null,
        status: r.deleted_at ? 'deleted' : r.status === 'suspended' ? 'frozen' : 'active',
        isSuperAdmin: !!r.is_super_admin,
        isPlatformOwner: !!r.is_platform_owner,
        isDeveloper: !!r.is_developer,
        coolifyStatus: (r.coolify_status ?? 'none') as CoolifyStatus,
        createdAt: new Date(r.created_at).toISOString(),
        lastSignInAt: r.last_sign_in ? new Date(r.last_sign_in).toISOString() : null,
        orgs: Array.isArray(r.orgs) ? r.orgs : [],
        passkeys: Number(r.passkeys ?? 0),
        sshKeys: Number(r.ssh_keys ?? 0),
        devTokens: Number(r.dev_tokens ?? 0),
      })),
    };
  }

  /**
   * Freeze (reversible): app sign-in, current sessions, MCP keys, dev tokens and SSH keys all
   * stop (the prod host drops the keys within about a minute); keys stay saved for Unfreeze.
   * Coolify has no API: an active Coolify account goes on the checklist.
   */
  async freezeUser(actor: DevAdminActor, userId: unknown, reason: unknown) {
    await this.assertOwner(actor);
    const t = await this.assertTarget(actor, userId);
    if (t.deleted) throw new BadRequestException('This account is deleted.');
    const now = new Date();
    await this.db.update(users).set({ status: 'suspended', updatedAt: now }).where(eq(users.id, t.id));
    await this.db.update(refreshTokens).set({ revokedAt: now }).where(and(eq(refreshTokens.userId, t.id), isNull(refreshTokens.revokedAt)));
    const tokens = await this.db
      .update(devTokens)
      .set({ revokedAt: now })
      .where(and(eq(devTokens.userId, t.id), isNull(devTokens.revokedAt)))
      .returning({ id: devTokens.id });
    const [dev] = await this.db.select({ c: developers.coolifyStatus }).from(developers).where(eq(developers.userId, t.id)).limit(1);
    const note = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
    await this.audit(actor.userId, 'user_frozen', t.id, { email: t.email, reason: note || null, devTokensRevoked: tokens.length });
    return {
      ok: true,
      next: dev && ['invited', 'active', 'requested'].includes(dev.c)
        ? `Coolify cannot be frozen over its API: remove or block ${t.email} in Coolify (${this.urls().coolifyUrl}/team/members) if needed.`
        : null,
    };
  }

  async unfreezeUser(actor: DevAdminActor, userId: unknown) {
    await this.assertOwner(actor);
    const t = await this.assertTarget(actor, userId);
    if (t.deleted) throw new BadRequestException('This account is deleted and cannot be unfrozen.');
    await this.db.update(users).set({ status: 'active', updatedAt: new Date() }).where(eq(users.id, t.id));
    await this.audit(actor.userId, 'user_unfrozen', t.id, { email: t.email });
    return { ok: true, note: 'Sign-in works again. Developer SSH keys come back on the next host sync; the setup script needs a new approval.' };
  }

  /**
   * Delete for good: everything "Remove all access" does, MCP keys in every workspace, every
   * session, and the account is closed (soft delete, business data kept). Cannot be undone here.
   */
  async deleteUser(actor: DevAdminActor, userId: unknown, reason: unknown) {
    await this.assertOwner(actor);
    const t = await this.assertTarget(actor, userId);
    if (t.deleted) throw new BadRequestException('This account is already deleted.');
    const removed = await this.removeAll(actor, t.id);
    const now = new Date();
    const mcp = await this.db
      .update(mcpApiKeys)
      .set({ revokedAt: now })
      .where(and(eq(mcpApiKeys.createdByUserId, t.id), isNull(mcpApiKeys.revokedAt)))
      .returning({ id: mcpApiKeys.id });
    await this.db.update(refreshTokens).set({ revokedAt: now }).where(and(eq(refreshTokens.userId, t.id), isNull(refreshTokens.revokedAt)));
    await this.db
      .update(users)
      .set({ isSuperAdmin: false, status: 'suspended', deletedAt: now, updatedAt: now })
      .where(eq(users.id, t.id));
    const note = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
    await this.audit(actor.userId, 'user_deleted', t.id, { email: t.email, reason: note || null, mcpKeysRevoked: mcp.length });
    return { ...removed, mcpConnectionsRevoked: removed.mcpConnectionsRevoked + mcp.length };
  }

  /** Every developer-access / CTO action, newest first. */
  async auditLog(actor: DevAdminActor, action: unknown, limit: unknown) {
    await this.assertOwner(actor);
    const a = typeof action === 'string' && /^[a-z_]{1,40}$/.test(action) ? `dev_access.${action}` : null;
    const n = Math.min(Math.max(Number(limit) || 200, 1), 1000);
    const rows = (await this.db.execute(sql`
      SELECT l.id, l.action, l.metadata, l.created_at, l.resource,
             actor.name AS actor_name, target.name AS target_name, target.email AS target_email
        FROM audit_logs l
        LEFT JOIN users actor ON actor.id = l.user_id
        LEFT JOIN users target ON target.id::text = l.resource
       WHERE l.action LIKE 'dev_access.%' AND (${a}::text IS NULL OR l.action = ${a})
       ORDER BY l.created_at DESC
       LIMIT ${n}`)) as unknown as Array<Record<string, any>>;
    return {
      entries: rows.map((r) => ({
        id: r.id,
        action: String(r.action).replace(/^dev_access\./, ''),
        at: new Date(r.created_at).toISOString(),
        actor: r.actor_name ?? null,
        target: r.target_name ?? null,
        targetEmail: r.target_email ?? null,
        targetId: r.resource,
        details: r.metadata ?? {},
      })),
    };
  }
}
