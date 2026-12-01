import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { randomBytes, randomInt } from 'crypto';
import { and, desc, eq, gt, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import { users } from '../../core/database/schema/users.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import {
  superAdminElevations,
  superAdminGateAttempts,
  superAdminGateAudit,
  superAdminGateOtps,
} from '../../core/database/schema/super_admin_gate.js';
import { SuperAdminElevationService } from '../../shared/auth/super-admin-gate/super-admin-elevation.service.js';
import {
  GATE_METHODS,
  GATE_ROLES,
  GATE_SETTINGS_KEY,
  MAX_WRONG_TRIES,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_PER_15_MIN,
  OTP_MIN_GAP_MS,
  OTP_TTL_MS,
  clampSessionMinutes,
  hashOtp,
  hashPin,
  lockMinutes,
  methodNeedsOtp,
  methodNeedsPin,
  normalizePhone,
  phoneHint,
  pinProblem,
  safeEqualHex,
  sha256,
  verifyPin,
  type GateMethod,
  type SuperAdminGateSettings,
} from '../../shared/auth/super-admin-gate/gate-settings.util.js';
import { META_CLOUD_PROVIDER } from '../evolution/providers/meta-cloud-env.js';

export interface GateUser {
  id: string;
  isSuperAdmin?: boolean;
  organizationId?: string | null;
  role?: string | null;
  superAdminElevation?: { id: string; expiresAt: string } | null;
}

export interface GateRequestCtx {
  ip?: string | null;
  userAgent?: string | null;
}

export interface GateSettingsPatch {
  enabled?: boolean;
  method?: string;
  organizationId?: string | null;
  roles?: string[];
  sessionMinutes?: number;
  otpTemplateName?: string;
  otpTemplateLanguage?: string;
}

type OtpSender = {
  id: string;
  name: string;
  provider: string;
  status: string;
  providerInstanceId: string;
  metadata: unknown;
};

/**
 * Super Admin gate (plan 9.3): an allowed owner/admin of the Leadhood org opens the Super Admin
 * console for a short time with a 4-digit PIN and/or a 6-digit WhatsApp OTP. The real Super
 * Admin sets the PIN and every setting; MCP never sets or shows the PIN.
 */
@Injectable()
export class SuperAdminGateService {
  private readonly logger = new Logger(SuperAdminGateService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly elevations: SuperAdminElevationService,
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- settings (Super Admin)

  /** A real Super Admin (the account flag), not one unlocked through this gate. */
  async assertRealSuperAdmin(userId: string) {
    const [u] = await this.db
      .select({ isSuperAdmin: users.isSuperAdmin })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);
    if (!u?.isSuperAdmin) {
      throw new ForbiddenException(
        'Only a Super Admin account can change the Super Admin gate (a PIN / OTP session cannot)',
      );
    }
  }

  private async saveSettings(next: SuperAdminGateSettings, updatedBy: string | null) {
    await this.db
      .insert(platformSettings)
      .values({ key: GATE_SETTINGS_KEY, value: next as unknown as Record<string, unknown>, updatedBy })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: next as unknown as Record<string, unknown>, updatedBy, updatedAt: new Date() },
      });
    this.elevations.invalidateSettings();
  }

  private async orgName(orgId: string | null) {
    if (!orgId) return null;
    const [row] = await this.db
      .select({ slug: organizations.slug, companyName: businessProfiles.companyName })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .where(eq(organizations.id, orgId))
      .limit(1);
    return row ? (row.companyName || '').trim() || row.slug : null;
  }

  async findOtpSender(orgId: string | null): Promise<OtpSender | null> {
    if (!orgId) return null;
    const [row] = await this.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        provider: whatsappInstances.provider,
        status: whatsappInstances.status,
        providerInstanceId: whatsappInstances.providerInstanceId,
        metadata: whatsappInstances.metadata,
        purpose: whatsappInstances.purpose,
      })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.organizationId, orgId), eq(whatsappInstances.isOtpSender, true)))
      .limit(1);
    if (!row || row.purpose === 'status_only') return null;
    return {
      id: row.id,
      name: row.name,
      provider: String(row.provider || 'evolution'),
      status: String(row.status || ''),
      providerInstanceId: row.providerInstanceId,
      metadata: row.metadata,
    };
  }

  /** The gate settings for the console (never the PIN hash) plus what OTP needs. */
  async getSettingsView() {
    const { settings, gateOrgId } = await this.elevations.loadSettings(true);
    const sender = await this.findOtpSender(gateOrgId);
    const people = gateOrgId
      ? await this.db
          .select({
            userId: organizationMemberships.userId,
            role: organizationMemberships.role,
            blockedAt: organizationMemberships.blockedAt,
            name: users.name,
            email: users.email,
            profile: users.profile,
          })
          .from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(
            and(
              eq(organizationMemberships.organizationId, gateOrgId),
              inArray(organizationMemberships.role, [...GATE_ROLES] as any),
              isNull(users.deletedAt),
            ),
          )
      : [];
    const allowedPeople = people
      .filter((p) => settings.roles.includes(String(p.role)) && !p.blockedAt)
      .map((p) => {
        const profilePhone = normalizePhone((p.profile as any)?.whatsappNumber);
        const verified = settings.verifiedPhones[p.userId] || null;
        return {
          userId: p.userId,
          name: p.name,
          email: p.email,
          role: p.role,
          profilePhone,
          verifiedPhone: verified?.phone || null,
          verifiedAt: verified?.verifiedAt || null,
          // OTP goes only to the number a Super Admin confirmed, and only while the profile still has it.
          otpReady: Boolean(verified && profilePhone && verified.phone === profilePhone),
        };
      });
    return {
      enabled: settings.enabled,
      method: settings.method,
      methods: GATE_METHODS,
      organizationId: settings.organizationId,
      gateOrganization: gateOrgId ? { id: gateOrgId, name: await this.orgName(gateOrgId) } : null,
      usesVentaiqOrgDefault: !settings.organizationId,
      roles: settings.roles,
      roleOptions: GATE_ROLES,
      sessionMinutes: settings.sessionMinutes,
      pinSet: Boolean(settings.pinHash),
      pinSetAt: settings.pinSetAt,
      otpTemplateName: settings.otpTemplateName,
      otpTemplateLanguage: settings.otpTemplateLanguage,
      otpSender: sender
        ? { id: sender.id, name: sender.name, provider: sender.provider, status: sender.status }
        : null,
      people: allowedPeople,
      activeSessions: await this.activeSessions(),
    };
  }

  async activeSessions() {
    const rows = await this.db
      .select({
        id: superAdminElevations.id,
        userId: superAdminElevations.userId,
        name: users.name,
        method: superAdminElevations.method,
        channel: superAdminElevations.channel,
        createdAt: superAdminElevations.createdAt,
        expiresAt: superAdminElevations.expiresAt,
        lastSeenAt: superAdminElevations.lastSeenAt,
      })
      .from(superAdminElevations)
      .innerJoin(users, eq(users.id, superAdminElevations.userId))
      .where(and(isNull(superAdminElevations.revokedAt), gt(superAdminElevations.expiresAt, new Date())))
      .orderBy(desc(superAdminElevations.createdAt))
      .limit(50);
    return rows;
  }

  async updateSettings(actorId: string, patch: GateSettingsPatch, ctx: GateRequestCtx = {}) {
    await this.assertRealSuperAdmin(actorId);
    const { settings } = await this.elevations.loadSettings(true);
    const next: SuperAdminGateSettings = { ...settings };
    const changed: string[] = [];
    if (typeof patch.enabled === 'boolean' && patch.enabled !== settings.enabled) {
      next.enabled = patch.enabled;
      changed.push('enabled');
    }
    if (patch.method !== undefined) {
      if (!GATE_METHODS.includes(patch.method as GateMethod)) {
        throw new BadRequestException('method must be pin, otp or pin_otp');
      }
      if (patch.method !== settings.method) {
        next.method = patch.method as GateMethod;
        changed.push('method');
      }
    }
    if (patch.organizationId !== undefined) {
      const orgId = patch.organizationId ? String(patch.organizationId) : null;
      if (orgId) {
        const [org] = await this.db
          .select({ id: organizations.id })
          .from(organizations)
          .where(and(eq(organizations.id, orgId), isNull(organizations.deletedAt)))
          .limit(1);
        if (!org) throw new NotFoundException('Organization not found');
      }
      if (orgId !== settings.organizationId) {
        next.organizationId = orgId;
        changed.push('organizationId');
      }
    }
    if (patch.roles !== undefined) {
      const roles = [...new Set((patch.roles || []).map(String))].filter((r) =>
        (GATE_ROLES as readonly string[]).includes(r),
      );
      if (!roles.length) throw new BadRequestException('Pick at least one role');
      if (roles.join(',') !== settings.roles.join(',')) {
        next.roles = roles;
        changed.push('roles');
      }
    }
    if (patch.sessionMinutes !== undefined) {
      const minutes = clampSessionMinutes(patch.sessionMinutes);
      if (minutes !== settings.sessionMinutes) {
        next.sessionMinutes = minutes;
        changed.push('sessionMinutes');
      }
    }
    if (typeof patch.otpTemplateName === 'string' && patch.otpTemplateName.trim()) {
      const name = patch.otpTemplateName.trim().slice(0, 120);
      if (!/^[a-z0-9_]+$/.test(name)) {
        throw new BadRequestException('Template name: lowercase letters, digits and _ only');
      }
      if (name !== settings.otpTemplateName) {
        next.otpTemplateName = name;
        changed.push('otpTemplateName');
      }
    }
    if (typeof patch.otpTemplateLanguage === 'string' && patch.otpTemplateLanguage.trim()) {
      const lang = patch.otpTemplateLanguage.trim().slice(0, 16);
      if (lang !== settings.otpTemplateLanguage) {
        next.otpTemplateLanguage = lang;
        changed.push('otpTemplateLanguage');
      }
    }
    if (!changed.length) return this.getSettingsView();
    await this.saveSettings(next, actorId);
    await this.elevations.audit({
      userId: actorId,
      event: 'settings_changed',
      ip: ctx.ip,
      detail: Object.fromEntries(
        changed.map((k) => [k, { from: (settings as any)[k], to: (next as any)[k] }]),
      ),
    });
    // Narrowing who may get in (off, other org, fewer roles, other method) ends open sessions.
    if (changed.some((k) => ['enabled', 'organizationId', 'roles', 'method'].includes(k))) {
      await this.elevations.revokeAll('settings_changed', actorId);
    }
    return this.getSettingsView();
  }

  async setPin(actorId: string, pin: string, ctx: GateRequestCtx = {}) {
    await this.assertRealSuperAdmin(actorId);
    const problem = pinProblem(pin);
    if (problem) throw new BadRequestException(problem);
    const { settings } = await this.elevations.loadSettings(true);
    const hadPin = Boolean(settings.pinHash);
    await this.saveSettings(
      { ...settings, pinHash: hashPin(String(pin)), pinSetAt: new Date().toISOString(), pinSetBy: actorId },
      actorId,
    );
    await this.elevations.audit({ userId: actorId, event: 'pin_set', ip: ctx.ip, detail: { changed: hadPin } });
    // A new PIN ends every open session and clears lockouts.
    await this.elevations.revokeAll('pin_changed', actorId);
    await this.db.delete(superAdminGateAttempts);
    return { pinSet: true, pinSetAt: new Date().toISOString() };
  }

  async clearPin(actorId: string, ctx: GateRequestCtx = {}) {
    await this.assertRealSuperAdmin(actorId);
    const { settings } = await this.elevations.loadSettings(true);
    await this.saveSettings({ ...settings, pinHash: null, pinSetAt: null, pinSetBy: null }, actorId);
    await this.elevations.audit({ userId: actorId, event: 'pin_cleared', ip: ctx.ip });
    await this.elevations.revokeAll('pin_cleared', actorId);
    return { pinSet: false };
  }

  /** Confirm (or clear with null) the WhatsApp number that gets a person's OTP codes. */
  async setVerifiedPhone(actorId: string, userId: string, phone: string | null, ctx: GateRequestCtx = {}) {
    await this.assertRealSuperAdmin(actorId);
    const { settings } = await this.elevations.loadSettings(true);
    const verifiedPhones = { ...settings.verifiedPhones };
    if (phone === null) {
      delete verifiedPhones[userId];
    } else {
      const [u] = await this.db
        .select({ profile: users.profile })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!u) throw new NotFoundException('User not found');
      const wanted = normalizePhone(phone || (u.profile as any)?.whatsappNumber);
      if (!wanted) throw new BadRequestException('Not a valid phone number');
      verifiedPhones[userId] = { phone: wanted, verifiedAt: new Date().toISOString(), verifiedBy: actorId };
    }
    await this.saveSettings({ ...settings, verifiedPhones }, actorId);
    await this.elevations.audit({
      userId: actorId,
      event: 'settings_changed',
      ip: ctx.ip,
      detail: { verifiedPhone: { userId, phone: phoneHint(verifiedPhones[userId]?.phone) } },
    });
    return this.getSettingsView();
  }

  async listAudit(opts: { limit?: number; before?: string; userId?: string; event?: string } = {}) {
    const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    const where = [] as any[];
    if (opts.before) {
      const d = new Date(opts.before);
      if (!Number.isNaN(d.getTime())) where.push(lt(superAdminGateAudit.createdAt, d));
    }
    if (opts.userId) where.push(eq(superAdminGateAudit.userId, opts.userId));
    if (opts.event) where.push(eq(superAdminGateAudit.event, opts.event));
    const rows = await this.db
      .select({
        id: superAdminGateAudit.id,
        createdAt: superAdminGateAudit.createdAt,
        event: superAdminGateAudit.event,
        ok: superAdminGateAudit.ok,
        userId: superAdminGateAudit.userId,
        userName: users.name,
        organizationId: superAdminGateAudit.organizationId,
        elevationId: superAdminGateAudit.elevationId,
        httpMethod: superAdminGateAudit.httpMethod,
        path: superAdminGateAudit.path,
        detail: superAdminGateAudit.detail,
        ip: superAdminGateAudit.ip,
      })
      .from(superAdminGateAudit)
      .leftJoin(users, eq(users.id, superAdminGateAudit.userId))
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(superAdminGateAudit.createdAt))
      .limit(limit);
    return {
      items: rows,
      nextBefore: rows.length === limit ? rows[rows.length - 1].createdAt : null,
    };
  }

  // ---------------------------------------------------------------- the gate (owner / admin)

  private async lockState(userId: string) {
    const [row] = await this.db
      .select()
      .from(superAdminGateAttempts)
      .where(eq(superAdminGateAttempts.userId, userId))
      .limit(1);
    return row || null;
  }

  /** Can this user see and use the button right now? (No secrets.) */
  async status(user: GateUser) {
    const { settings, gateOrgId } = await this.elevations.loadSettings();
    const base = {
      method: settings.method,
      sessionMinutes: settings.sessionMinutes,
      elevation: user.superAdminElevation
        ? { id: user.superAdminElevation.id, expiresAt: user.superAdminElevation.expiresAt }
        : null,
    };
    const no = (reason: string) => ({ ...base, available: false, reason });
    if (user.superAdminElevation) {
      const mcp = await this.elevations.activeMcpElevation(user.id);
      return { ...base, available: true, reason: 'elevated', mcpElevation: mcp ? { expiresAt: mcp.expiresAt } : null };
    }
    // A Super Admin account has the console already; the gate is for owner/admins.
    if (user.isSuperAdmin) return no('already_super_admin');
    if (!settings.enabled) return no('gate_off');
    if (!gateOrgId || user.organizationId !== gateOrgId) return no('not_gate_org');
    const role = await this.elevations.allowedRole(user.id, settings, gateOrgId);
    if (!role) return no('role_not_allowed');
    const needsPin = methodNeedsPin(settings.method);
    const needsOtp = methodNeedsOtp(settings.method);
    if (needsPin && !settings.pinHash) return no('pin_not_set');
    let otp: { ready: boolean; phoneHint: string | null; reason?: string } | null = null;
    if (needsOtp) {
      otp = await this.otpReadiness(user.id, settings, gateOrgId);
      if (!otp.ready) return { ...no(otp.reason || 'otp_not_ready'), needsPin, needsOtp, otp };
    }
    const lock = await this.lockState(user.id);
    const lockedUntil =
      lock?.lockedUntil && lock.lockedUntil.getTime() > Date.now() ? lock.lockedUntil.toISOString() : null;
    return {
      ...base,
      available: true,
      reason: lockedUntil ? 'locked' : 'ready',
      needsPin,
      needsOtp,
      otp,
      lockedUntil,
      triesLeft: lockedUntil ? 0 : Math.max(0, MAX_WRONG_TRIES - (lock?.failedCount || 0)),
    };
  }

  private async otpReadiness(userId: string, settings: SuperAdminGateSettings, gateOrgId: string) {
    const sender = await this.findOtpSender(gateOrgId);
    if (!sender) return { ready: false, phoneHint: null, reason: 'otp_no_sender' };
    if (String(sender.status).toUpperCase() !== 'CONNECTED') {
      return { ready: false, phoneHint: null, reason: 'otp_sender_offline' };
    }
    const verified = settings.verifiedPhones[userId];
    const [u] = await this.db.select({ profile: users.profile }).from(users).where(eq(users.id, userId)).limit(1);
    const profilePhone = normalizePhone((u?.profile as any)?.whatsappNumber);
    if (!verified || !profilePhone || verified.phone !== profilePhone) {
      return { ready: false, phoneHint: null, reason: 'otp_phone_not_verified' };
    }
    return { ready: true, phoneHint: phoneHint(verified.phone) };
  }

  /** Throws unless the user may use the gate now; returns the settings it needs. */
  private async assertEligible(user: GateUser) {
    const st = await this.status(user);
    if (st.reason === 'elevated') throw new BadRequestException('Super Admin access is already open');
    if (!st.available) {
      throw new ForbiddenException(`Super Admin access is not available here (${st.reason})`);
    }
    const lock = await this.lockState(user.id);
    if (lock?.lockedUntil && lock.lockedUntil.getTime() > Date.now()) {
      throw new HttpException(
        {
          message: 'Too many wrong tries. Try again later.',
          code: 'locked',
          // The error filter passes `code` and `state` (short strings) to the app.
          state: lock.lockedUntil.toISOString(),
          lockedUntil: lock.lockedUntil.toISOString(),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return this.elevations.loadSettings();
  }

  async requestOtp(user: GateUser, ctx: GateRequestCtx = {}) {
    const { settings, gateOrgId } = await this.assertEligible(user);
    if (!methodNeedsOtp(settings.method) || !gateOrgId) {
      throw new BadRequestException('The gate does not use WhatsApp codes');
    }
    const since = new Date(Date.now() - 15 * 60 * 1000);
    const recent = await this.db
      .select({ createdAt: superAdminGateOtps.createdAt })
      .from(superAdminGateOtps)
      .where(and(eq(superAdminGateOtps.userId, user.id), gte(superAdminGateOtps.createdAt, since)))
      .orderBy(desc(superAdminGateOtps.createdAt));
    if (recent.length >= OTP_MAX_PER_15_MIN) {
      throw new HttpException('Too many codes asked. Wait 15 minutes and try again.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (recent[0] && Date.now() - recent[0].createdAt.getTime() < OTP_MIN_GAP_MS) {
      throw new HttpException('Wait a minute before asking for a new code.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const sender = await this.findOtpSender(gateOrgId);
    const phone = settings.verifiedPhones[user.id]?.phone;
    if (!sender || !phone) throw new BadRequestException('WhatsApp codes are not ready');

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.db
      .update(superAdminGateOtps)
      .set({ consumedAt: new Date() })
      .where(and(eq(superAdminGateOtps.userId, user.id), isNull(superAdminGateOtps.consumedAt)));
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);
    await this.db.insert(superAdminGateOtps).values({
      userId: user.id,
      codeHash: hashOtp(user.id, code),
      sentToHint: phoneHint(phone),
      whatsappInstanceId: sender.id,
      expiresAt,
    });
    try {
      await this.outboundQueue.add('send-message', this.otpJob(sender, phone, code, settings, gateOrgId), {
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      });
    } catch (err: any) {
      await this.elevations.audit({
        userId: user.id,
        organizationId: gateOrgId,
        event: 'otp_failed',
        ok: false,
        ip: ctx.ip,
        detail: { error: String(err?.message || err).slice(0, 200) },
      });
      throw new HttpException('The code could not be sent. Try again.', HttpStatus.SERVICE_UNAVAILABLE);
    }
    await this.elevations.audit({
      userId: user.id,
      organizationId: gateOrgId,
      event: 'otp_sent',
      ip: ctx.ip,
      detail: { to: phoneHint(phone), number: sender.name, provider: sender.provider },
    });
    return { sent: true, to: phoneHint(phone), expiresAt: expiresAt.toISOString() };
  }

  /** Outbound job: Authentication template on Meta Cloud / DoubleTick, plain text on WhatsApp Web. */
  otpJob(sender: OtpSender, phone: string, code: string, settings: SuperAdminGateSettings, orgId: string) {
    const common = {
      isAgentNotification: true,
      isSecurityCode: true,
      providerInstanceId: sender.providerInstanceId,
      provider: sender.provider,
      apiKey: sender.metadata,
      to: phone,
      organizationId: orgId,
      whatsappInstanceId: sender.id,
    };
    if (sender.provider === META_CLOUD_PROVIDER || sender.provider === 'doubletick') {
      return {
        ...common,
        type: 'template' as const,
        templateName: settings.otpTemplateName,
        templateLanguage: settings.otpTemplateLanguage,
        templateBodyVars: [code],
        // Authentication templates carry the code on their copy-code button as well.
        templateButtonValues: { 0: code },
      };
    }
    return {
      ...common,
      type: 'text' as const,
      text: `${code} is your Leadhood Super Admin code. It works for 5 minutes, one time. Do not share it with anyone.`,
    };
  }

  private async registerFailure(user: GateUser, orgId: string | null, ctx: GateRequestCtx, why: string): Promise<never> {
    const lock = await this.lockState(user.id);
    // A lock that has run out starts a fresh count of 5; the lock count (wait length) remains.
    const lockExpired = lock?.lockedUntil && lock.lockedUntil.getTime() <= Date.now();
    const failed = (lockExpired ? 0 : lock?.failedCount || 0) + 1;
    let lockCount = lock?.lockCount || 0;
    let lockedUntil: Date | null = lockExpired ? null : lock?.lockedUntil || null;
    if (failed >= MAX_WRONG_TRIES) {
      lockCount += 1;
      lockedUntil = new Date(Date.now() + lockMinutes(lockCount) * 60 * 1000);
    }
    await this.db
      .insert(superAdminGateAttempts)
      .values({
        userId: user.id,
        failedCount: failed >= MAX_WRONG_TRIES ? 0 : failed,
        lockCount,
        lockedUntil,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: superAdminGateAttempts.userId,
        set: {
          failedCount: failed >= MAX_WRONG_TRIES ? 0 : failed,
          lockCount,
          lockedUntil,
          updatedAt: new Date(),
        },
      });
    await this.elevations.audit({
      userId: user.id,
      organizationId: orgId,
      event: 'unlock_failed',
      ok: false,
      ip: ctx.ip,
      detail: { why, try: failed },
    });
    if (failed >= MAX_WRONG_TRIES && lockedUntil) {
      await this.elevations.audit({
        userId: user.id,
        organizationId: orgId,
        event: 'locked_out',
        ok: false,
        ip: ctx.ip,
        detail: { lockedUntil: lockedUntil.toISOString(), lockCount },
      });
      throw new HttpException(
        {
          message: 'Too many wrong tries. Try again later.',
          code: 'locked',
          state: lockedUntil.toISOString(),
          lockedUntil: lockedUntil.toISOString(),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    // 400, not 401: the apps treat 401 as an expired login and would sign the person out.
    throw new BadRequestException({
      message: why === 'otp' ? 'Wrong or expired code' : 'Wrong PIN',
      code: why === 'otp' ? 'wrong_code' : 'wrong_pin',
      state: String(MAX_WRONG_TRIES - failed),
      triesLeft: MAX_WRONG_TRIES - failed,
    });
  }

  async unlock(
    user: GateUser,
    input: { pin?: string; code?: string; alsoMcp?: boolean },
    ctx: GateRequestCtx = {},
  ) {
    const { settings, gateOrgId } = await this.assertEligible(user);
    const needsPin = methodNeedsPin(settings.method);
    const needsOtp = methodNeedsOtp(settings.method);

    if (needsPin) {
      const pin = String(input.pin ?? '');
      if (!/^\d{4}$/.test(pin) || !verifyPin(pin, settings.pinHash)) {
        return this.registerFailure(user, gateOrgId, ctx, 'pin');
      }
    }
    let otpId: string | null = null;
    if (needsOtp) {
      const code = String(input.code ?? '').replace(/\D/g, '');
      const [otp] = await this.db
        .select()
        .from(superAdminGateOtps)
        .where(and(eq(superAdminGateOtps.userId, user.id), isNull(superAdminGateOtps.consumedAt)))
        .orderBy(desc(superAdminGateOtps.createdAt))
        .limit(1);
      const usable = otp && otp.expiresAt.getTime() > Date.now() && otp.attempts < OTP_MAX_ATTEMPTS;
      if (!usable || code.length !== 6 || !safeEqualHex(otp.codeHash, hashOtp(user.id, code))) {
        if (otp && usable) {
          await this.db
            .update(superAdminGateOtps)
            .set({ attempts: sql`${superAdminGateOtps.attempts} + 1` })
            .where(eq(superAdminGateOtps.id, otp.id));
        }
        return this.registerFailure(user, gateOrgId, ctx, 'otp');
      }
      // Single use: only one request can consume it.
      const [won] = await this.db
        .update(superAdminGateOtps)
        .set({ consumedAt: new Date() })
        .where(and(eq(superAdminGateOtps.id, otp.id), isNull(superAdminGateOtps.consumedAt)))
        .returning({ id: superAdminGateOtps.id });
      if (!won) return this.registerFailure(user, gateOrgId, ctx, 'otp');
      otpId = won.id;
    }

    await this.db
      .insert(superAdminGateAttempts)
      .values({ userId: user.id, failedCount: 0, lockCount: 0, lockedUntil: null, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: superAdminGateAttempts.userId,
        set: { failedCount: 0, lockCount: 0, lockedUntil: null, updatedAt: new Date() },
      });

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + settings.sessionMinutes * 60 * 1000);
    const [row] = await this.db
      .insert(superAdminElevations)
      .values({
        userId: user.id,
        organizationId: gateOrgId,
        tokenHash: sha256(token),
        method: settings.method,
        userAgentHash: sha256(String(ctx.userAgent || '')),
        ip: ctx.ip?.slice(0, 64) || null,
        expiresAt,
      })
      .returning({ id: superAdminElevations.id });
    // "Also for my AI": the person's MCP connections get the Super Admin tools for the same time.
    // The PIN is typed only here in Leadhood, never into an AI chat.
    let mcpElevationId: string | null = null;
    if (input.alsoMcp === true) {
      const [mcpRow] = await this.db
        .insert(superAdminElevations)
        .values({
          userId: user.id,
          organizationId: gateOrgId,
          tokenHash: sha256(randomBytes(32).toString('base64url')),
          method: settings.method,
          channel: 'mcp',
          ip: ctx.ip?.slice(0, 64) || null,
          expiresAt,
        })
        .returning({ id: superAdminElevations.id });
      mcpElevationId = mcpRow.id;
    }
    await this.elevations.audit({
      userId: user.id,
      organizationId: gateOrgId,
      elevationId: row.id,
      event: 'unlock_ok',
      ip: ctx.ip,
      detail: {
        method: settings.method,
        minutes: settings.sessionMinutes,
        mcp: Boolean(mcpElevationId),
        ...(mcpElevationId ? { mcpElevationId } : {}),
        ...(otpId ? { otpId } : {}),
      },
    });
    return { token, expiresAt: expiresAt.toISOString(), elevationId: row.id, mcp: Boolean(mcpElevationId) };
  }

  /** Audit one MCP tool call made with a gate (MCP) session. */
  async auditMcpCall(userId: string, elevationId: string, tool: string, organizationId: string | null) {
    await this.elevations.audit({
      userId,
      organizationId,
      elevationId,
      event: 'action',
      httpMethod: 'MCP',
      path: `mcp:${tool}`.slice(0, 512),
    });
  }

  activeMcpElevation(userId: string) {
    return this.elevations.activeMcpElevation(userId);
  }

  /** "Exit Super Admin": end this tab's session (it also ends on logout and expiry). */
  async exit(user: GateUser, ctx: GateRequestCtx = {}) {
    const id = user.superAdminElevation?.id;
    if (!id) return { exited: false };
    // Exit ends this tab and the person's MCP (AI) session from the gate.
    const rows = await this.db
      .update(superAdminElevations)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(superAdminElevations.userId, user.id),
          isNull(superAdminElevations.revokedAt),
          sql`(${superAdminElevations.id} = ${id} OR ${superAdminElevations.channel} = 'mcp')`,
        ),
      )
      .returning({ id: superAdminElevations.id });
    for (const r of rows) {
      await this.elevations.audit({ userId: user.id, elevationId: r.id, event: 'exit', ip: ctx.ip, detail: { reason: 'user' } });
    }
    return { exited: true };
  }

  /** Super Admin: end one open session (or all with null). */
  async revokeSession(actorId: string, elevationId: string | null, ctx: GateRequestCtx = {}) {
    await this.assertRealSuperAdmin(actorId);
    if (!elevationId) return { revoked: await this.elevations.revokeAll('revoked_by_super_admin', actorId) };
    const rows = await this.db
      .update(superAdminElevations)
      .set({ revokedAt: new Date() })
      .where(and(eq(superAdminElevations.id, elevationId), isNull(superAdminElevations.revokedAt)))
      .returning({ id: superAdminElevations.id, userId: superAdminElevations.userId });
    for (const r of rows) {
      await this.elevations.audit({
        userId: r.userId,
        elevationId: r.id,
        event: 'exit',
        ip: ctx.ip,
        detail: { reason: 'revoked_by_super_admin', by: actorId },
      });
    }
    return { revoked: rows.length };
  }
}
