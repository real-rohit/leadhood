import { NAV_SECTION_IDS } from '../../core/auth/rbac/nav-sections.js';
import { navWithOrgModules, orgModulesSummary } from '../../modules/admin/org-modules.registry.js';
import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
  Logger,
} from '@nestjs/common';
import {
  hideOrgPhoneContactsSafe,
  newMemberPhoneKeys,
  removedMemberPhoneKeys,
  restoreOrgPhoneContactsSafe,
} from '../../modules/organizations/org-phone-hide.util';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../core/database/database.service';
import { PlatformSettingsService } from '../../core/database/platform-settings.service';
import {
  organizations,
  users,
  refreshTokens,
  organizationMemberships,
  businessProfiles,
  notifications,
  customDashboards,
  emailAddresses,
  superAdminElevations,
} from '../../core/database/schema';
import { eq, and, ne, isNull, desc, asc, sql, count, inArray, or } from 'drizzle-orm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { RegisterDto, normalizeSignupPhone } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { findUserByPhone, phoneFromIdentifier, phoneLoginEmail } from './phone-login.util';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { UpdateMeDto } from './dto/update-me.dto';
import { ChangeMyPasswordDto } from './dto/update-me.dto';
import { UploadAvatarDto } from './dto/upload-avatar.dto';
import {
  RegisterDeviceTokenDto,
  RemoveDeviceTokenDto,
} from './dto/device-token.dto';
import {
  buildOnboardingSummary,
  parseOrgOnboarding,
  parseUserOnboarding,
  resolveSubscription,
  buildWaitingTrialSettings,
  DEFAULT_SIGNUP_TRIAL_DAYS,
} from '../../modules/onboarding/subscription.util';
import { SignupTrialService } from '../../modules/onboarding/signup-trial.service.js';
import { buildOrganizationSlug } from '../utils/organization-slug.util';
import {
  normalizeBusinessName,
  organizationNameSql,
} from '../utils/business-profile.util.js';
import { seedNewOrganization } from '../utils/organization-provisioning.util.js';
import {
  parseMembershipSettings,
  patchMembershipSettings,
} from '../utils/membership-settings.util.js';
import {
  isBuildAllowed,
  versionFailReason,
} from '../mobile-app-policy.util';
import {
  filterMembersByTeamScope,
  RequestScope,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util';
import {
  resolveOrgTimezone,
} from '../../shared/utils/org-timezone.util.js';
import { callSyncEnabled, canToggleCallSync } from '../policies/call-sync.policy.js';
import { resolveAppConfig } from '../policies/member-app-config.js';
import { sharedDashboardsFor } from '../utils/shared-dashboards.util.js';
import { BLOCKED_MESSAGE } from './strategies/jwt.strategy.js';
import { isAppLanguage } from '../i18n/app-languages.js';
import {
  hasEffectivePermission,
  Permission,
  normalizeGrantedPermissions,
} from '../../core/auth/rbac/permissions.js';

/** The org whose own app domain the request came from (crm.company.com), if any. */
export type AppHostScope = { organizationId?: string | null };

export const APP_HOST_NOT_MEMBER =
  'This account is not part of this workspace. Ask its owner for an invite, or log in at the main Leadhood address.';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly platformSettings: PlatformSettingsService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly signupTrial?: SignupTrialService,
  ) {}

  /**
   * Register a new organization and its initial owner user (email + password form).
   */
  async register(registerDto: RegisterDto, opts: { allowMissingPhone?: boolean } = {}) {
    const email = registerDto.email.trim().toLowerCase();
    const whatsappNumber = normalizeSignupPhone(registerDto.whatsappNumber);
    // Only an old app build (no phone field) may sign up without a number.
    if (!whatsappNumber && !opts.allowMissingPhone) {
      throw new BadRequestException('Enter your WhatsApp number with country code, e.g. +91 98765 43210');
    }
    // Check if email already exists
    const [existingUser] = await this.databaseService.db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.email, email), eq(users.email, registerDto.email)))
      .limit(1);

    if (existingUser) {
      throw new ConflictException(
        'A user with this email address already exists',
      );
    }

    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(registerDto.password, saltRounds);
    return this.createWorkspace({
      email,
      passwordHash: hashedPassword,
      name: registerDto.name,
      organizationName: registerDto.organizationName,
      whatsappNumber,
      language: registerDto.language,
      plan: registerDto.plan ?? null,
      signupVia: 'email',
    });
  }

  /**
   * Sign-up after the phone was proved with a WhatsApp code. No password yet (the owner can set
   * one later in My preferences); the login email is the one given, else a phone placeholder.
   */
  async registerWithVerifiedPhone(input: {
    phone: string;
    name: string;
    organizationName: string;
    email?: string | null;
    language?: string | null;
    plan?: string | null;
  }) {
    const whatsappNumber = normalizeSignupPhone(input.phone);
    if (!whatsappNumber) {
      throw new BadRequestException('Enter your WhatsApp number with country code, e.g. +91 98765 43210');
    }
    const existingByPhone = await findUserByPhone(this.databaseService.db, whatsappNumber);
    if (existingByPhone) {
      throw new ConflictException('This WhatsApp number already has an account. Log in instead.');
    }
    const typed = (input.email || '').trim().toLowerCase();
    const email = typed || phoneLoginEmail(whatsappNumber);
    const [existingUser] = await this.databaseService.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existingUser) {
      throw new ConflictException(
        typed
          ? 'A user with this email address already exists'
          : 'This WhatsApp number already has an account. Log in instead.',
      );
    }
    // No password chosen: a random one nobody knows, so password login stays closed until they set one.
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
    return this.createWorkspace({
      email,
      passwordHash,
      name: input.name,
      organizationName: input.organizationName,
      whatsappNumber,
      language: input.language,
      plan: input.plan ?? null,
      signupVia: 'whatsapp_otp',
    });
  }

  /** The org, its owner and the first session; both sign-up ways land here. */
  private async createWorkspace(input: {
    email: string;
    passwordHash: string;
    name: string;
    organizationName: string;
    whatsappNumber: string | null;
    language?: string | null;
    plan: string | null;
    signupVia: 'email' | 'whatsapp_otp';
  }) {
    const organizationName = normalizeBusinessName(input.organizationName);
    const { email, whatsappNumber } = input;
    const signupLanguage = isAppLanguage(input.language) ? input.language : null;
    // Trial length is a platform setting (System Console → Sales funnel); the clock starts at the
    // first WhatsApp connect (SignupTrialService).
    const trialDays = this.signupTrial
      ? (await this.signupTrial.getSettings()).trialDays
      : DEFAULT_SIGNUP_TRIAL_DAYS;
    const profile: Record<string, unknown> = whatsappNumber ? { whatsappNumber } : {};
    if (input.signupVia === 'whatsapp_otp') {
      profile.signupVia = 'whatsapp_otp';
      profile.passwordSet = false;
      profile.phoneVerifiedAt = new Date().toISOString();
    }

    // Use transaction to insert organization and user atomically
    const result = await this.databaseService.db.transaction(async (tx) => {
      const [newOrg] = await tx
        .insert(organizations)
        .values({
          slug: buildOrganizationSlug(organizationName),
          settings: {
            ...buildWaitingTrialSettings({ trialDays }),
            // New sign-up: the "Your Business" form pops up first until the owner submits it.
            signupBrief: { required: true },
            // Language picked on the website = the org default from day one.
            ...(signupLanguage && signupLanguage !== 'english'
              ? { taskEngine: { language: signupLanguage }, taskBriefLanguage: signupLanguage }
              : {}),
          },
        })
        .returning();

      const [newUser] = await tx
        .insert(users)
        .values({
          email,
          passwordHash: input.passwordHash,
          name: input.name.trim(),
          profile,
        })
        .returning();

      const [newMembership] = await tx
        .insert(organizationMemberships)
        .values({
          userId: newUser.id,
          organizationId: newOrg.id,
          role: 'owner',
          ...(signupLanguage && signupLanguage !== 'english'
            ? { settings: { taskEngineLanguage: signupLanguage } }
            : {}),
        })
        .returning();

      await seedNewOrganization(tx, newOrg.id, organizationName);

      return { organization: newOrg, user: newUser, membership: newMembership };
    });

    const tokens = await this.generateTokens({
      id: result.user.id,
      email: result.user.email,
      isSuperAdmin: result.user.isSuperAdmin,
    });

    await this.saveRefreshToken(result.user.id, tokens.refreshToken);

    // Sales follow-up and the welcome mail live in the funnel module (no import cycle).
    this.events?.emit('auth.registered', {
      organizationId: result.organization.id,
      organizationName,
      userId: result.user.id,
      name: result.user.name,
      email,
      whatsappNumber: whatsappNumber ?? null,
      plan: input.plan ?? null,
      signupVia: input.signupVia,
      trialDays,
    });

    return {
      user: {
        id: result.user.id,
        name: result.user.name,
        email: result.user.email,
        isSuperAdmin: result.user.isSuperAdmin,
      },
      ...tokens,
    };
  }

  /**
   * Log in user and generate access and refresh tokens.
   */
  async login(loginDto: LoginDto, opts: AppHostScope = {}) {
    // Sign-ups are saved in lower case; older accounts keep the case they were typed in.
    let [user] = await this.databaseService.db
      .select()
      .from(users)
      .where(or(eq(users.email, loginDto.email), eq(users.email, loginDto.email.trim().toLowerCase())))
      .limit(1);
    // A phone number works too (a login made from a phone invite, or the member's own number).
    const loginPhone = user ? null : phoneFromIdentifier(loginDto.email);
    if (loginPhone) {
      const byPhone = await findUserByPhone(this.databaseService.db, loginPhone);
      if (byPhone) user = byPhone;
    }
    // username@ventaiq.si works too: the mailbox's member.
    if (!user && !loginPhone) {
      const [box] = await this.databaseService.db
        .select({ userId: emailAddresses.userId })
        .from(emailAddresses)
        .where(
          and(
            eq(emailAddresses.address, loginDto.email.trim().toLowerCase()),
            eq(emailAddresses.kind, 'mailbox'),
          ),
        )
        .limit(1);
      if (box?.userId) {
        [user] = await this.databaseService.db
          .select()
          .from(users)
          .where(eq(users.id, box.userId))
          .limit(1);
      }
    }

    if (!user) {
      throw new UnauthorizedException(
        'Wrong email or password. Please check them and try again.',
      );
    }

    if (user.deletedAt || user.status === 'suspended') {
      throw new UnauthorizedException('This account has been deactivated');
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user.passwordHash,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException(
        'Wrong email or password. Please check them and try again.',
      );
    }
    await this.assertNotBlockedEverywhere(user.id, user.isSuperAdmin);
    await this.assertMemberOfAppHost(user.id, user.isSuperAdmin, opts);

    const tokens = await this.generateTokens(
      {
        id: user.id,
        email: user.email,
        isSuperAdmin: user.isSuperAdmin,
      },
      opts.organizationId,
    );

    await this.saveRefreshToken(user.id, tokens.refreshToken);

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        isSuperAdmin: user.isSuperAdmin,
      },
      ...tokens,
      organizationsCount: opts.organizationId
        ? 1
        : await this.countMemberships(user.id),
    };
  }

  /** Session for a user who proved who they are another way (login code by email). */
  async loginWithVerifiedUser(userId: string, opts: AppHostScope = {}) {
    const [user] = await this.databaseService.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user || user.deletedAt || user.status === 'suspended') {
      throw new UnauthorizedException('This account has been deactivated');
    }
    await this.assertNotBlockedEverywhere(user.id, user.isSuperAdmin);
    await this.assertMemberOfAppHost(user.id, user.isSuperAdmin, opts);
    const tokens = await this.generateTokens(
      {
        id: user.id,
        email: user.email,
        isSuperAdmin: user.isSuperAdmin,
      },
      opts.organizationId,
    );
    await this.saveRefreshToken(user.id, tokens.refreshToken);
    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        isSuperAdmin: user.isSuperAdmin,
      },
      ...tokens,
      organizationsCount: opts.organizationId
        ? 1
        : await this.countMemberships(user.id),
    };
  }

  /**
   * Refreshes JWT tokens using a valid refresh token.
   * Performs refresh token rotation (RTR) to prevent reuse attacks.
   */
  async refresh(refreshTokenDto: RefreshTokenDto, opts: AppHostScope = {}) {
    const { refreshToken } = refreshTokenDto;

    // Retrieve token with joined user details
    const [storedToken] = await this.databaseService.db
      .select({
        id: refreshTokens.id,
        userId: refreshTokens.userId,
        token: refreshTokens.token,
        expiresAt: refreshTokens.expiresAt,
        revokedAt: refreshTokens.revokedAt,
        user: {
          id: users.id,
          email: users.email,
          isSuperAdmin: users.isSuperAdmin,
          name: users.name,
          status: users.status,
          deletedAt: users.deletedAt,
        },
      })
      .from(refreshTokens)
      .innerJoin(users, eq(refreshTokens.userId, users.id))
      .where(eq(refreshTokens.token, refreshToken))
      .limit(1);

    if (!storedToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (storedToken.user.deletedAt || storedToken.user.status === 'suspended') {
      await this.databaseService.db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.userId, storedToken.userId));
      throw new UnauthorizedException('This account has been deactivated');
    }

    if (storedToken.revokedAt) {
      // Already-rotated token reused (common with multi-tab races).
      // Reject this request only — do NOT revoke other device sessions.
      throw new UnauthorizedException(
        'Session expired. Please login again.',
      );
    }

    if (new Date() > storedToken.expiresAt) {
      throw new UnauthorizedException('Refresh token has expired');
    }
    await this.assertNotBlockedEverywhere(
      storedToken.user.id,
      storedToken.user.isSuperAdmin,
    );

    // Revoke the used refresh token
    await this.databaseService.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(refreshTokens.id, storedToken.id));

    // Generate new token pair, staying in the org the rotated token was for.
    const previous: { organizationId?: string | null } | null =
      this.jwtService.decode(refreshToken);
    // On a business's own app domain the session stays in that business.
    await this.assertMemberOfAppHost(
      storedToken.user.id,
      storedToken.user.isSuperAdmin,
      opts,
    );
    const tokens = await this.generateTokens(
      {
        id: storedToken.user.id,
        email: storedToken.user.email,
        isSuperAdmin: storedToken.user.isSuperAdmin,
      },
      opts.organizationId ?? previous?.organizationId,
    );

    // Save new refresh token
    await this.saveRefreshToken(storedToken.userId, tokens.refreshToken);

    return {
      user: {
        id: storedToken.user.id,
        name: storedToken.user.name,
        email: storedToken.user.email,
        isSuperAdmin: storedToken.user.isSuperAdmin,
      },
      ...tokens,
      organizationsCount: await this.countMemberships(storedToken.user.id),
    };
  }

  /**
   * Log out user by revoking the refresh token.
   */
  async logout(refreshTokenDto: RefreshTokenDto) {
    const [revoked] = await this.databaseService.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(refreshTokens.token, refreshTokenDto.refreshToken))
      .returning({ userId: refreshTokens.userId });

    // Logging out ends every unlocked Super Admin gate session of this person.
    if (revoked?.userId) {
      await this.databaseService.db
        .update(superAdminElevations)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(superAdminElevations.userId, revoked.userId),
            isNull(superAdminElevations.revokedAt),
          ),
        )
        .catch(() => undefined);
    }

    return { success: true };
  }

  /**
   * Short-lived token for one-tap CRM login from action-card / WhatsApp links.
   * Valid for 5 minutes; exchanged for normal access + refresh tokens.
   */
  async issueMagicLoginToken(userId: string, organizationId?: string) {
    const [user] = await this.databaseService.db
      .select({
        id: users.id,
        email: users.email,
        isSuperAdmin: users.isSuperAdmin,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new NotFoundException('User not found for magic login');
    }

    if (organizationId) {
      const [membership] = await this.databaseService.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, userId),
            eq(organizationMemberships.organizationId, organizationId),
          ),
        )
        .limit(1);

      if (!membership) {
        throw new UnauthorizedException(
          'User is not a member of this organization',
        );
      }
    }

    return this.jwtService.signAsync(
      {
        sub: user.id,
        typ: 'magic_login',
        jti: crypto.randomUUID(),
        ...(organizationId ? { organizationId } : {}),
      },
      {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: '5m',
      },
    );
  }

  async exchangeMagicLogin(token: string) {
    let payload: {
      sub?: string;
      typ?: string;
      organizationId?: string;
    };

    try {
      payload = await this.jwtService.verifyAsync(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired magic login link');
    }

    if (payload.typ !== 'magic_login' || !payload.sub) {
      throw new UnauthorizedException('Invalid magic login token');
    }

    const [user] = await this.databaseService.db
      .select()
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (user.deletedAt || user.status === 'suspended') {
      throw new UnauthorizedException('This account has been deactivated');
    }

    // The link was issued for one org (the lead's): land there, not on the default.
    const tokens = await this.generateTokens(
      {
        id: user.id,
        email: user.email,
        isSuperAdmin: user.isSuperAdmin,
      },
      payload.organizationId,
    );

    await this.saveRefreshToken(user.id, tokens.refreshToken);

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        isSuperAdmin: user.isSuperAdmin,
      },
      ...tokens,
      organizationsCount: await this.countMemberships(user.id),
    };
  }

  /**
   * Retrieve logged in user's details, including their organization membership.
   * When `organizationId` is provided (active tenant header / JWT), prefer that
   * membership so role changes in Team Management show up on `/auth/me`.
   */
  async getUserProfile(
    userId: string,
    organizationId?: string | null,
    opts: { superAdminElevation?: { id: string; expiresAt: string; method: string } } = {},
  ) {
    const profile = await this.buildUserProfile(userId, organizationId, Boolean(opts.superAdminElevation));
    if (!opts.superAdminElevation) return profile;
    // Unlocked through the Super Admin gate (PIN / OTP): the web shows the console and the banner.
    return {
      ...profile,
      isSuperAdmin: true,
      superAdminElevation: {
        id: opts.superAdminElevation.id,
        expiresAt: opts.superAdminElevation.expiresAt,
        method: opts.superAdminElevation.method,
      },
    };
  }

  private async buildUserProfile(userId: string, organizationId: string | null | undefined, elevated: boolean) {
    const [baseUser] = await this.databaseService.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        profile: users.profile,
        isSuperAdmin: users.isSuperAdmin,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!baseUser) {
      throw new NotFoundException('User profile not found');
    }
    if (elevated) baseUser.isSuperAdmin = true;

    const baseProfile = (baseUser.profile || {}) as Record<string, any>;
    const memberships = await this.listMembershipRows(userId);

    if (baseUser.isSuperAdmin && !organizationId) {
      return {
        id: baseUser.id,
        email: baseUser.email,
        name: baseUser.name,
        isSuperAdmin: true,
        role: 'super_admin',
        organizationId: null,
        createdAt: baseUser.createdAt,
        whatsappNumber: baseProfile.whatsappNumber || '',
        avatarUrl: baseProfile.avatarUrl || '',
        organizationsCount: memberships.length,
      };
    }

    // No active org given: use the default org, never an arbitrary membership.
    if (!organizationId) {
      organizationId = memberships[0]?.organizationId ?? null;
    }

    const membershipJoin = organizationId
      ? and(
          eq(organizationMemberships.userId, users.id),
          eq(organizationMemberships.organizationId, organizationId),
        )
      : eq(organizationMemberships.userId, users.id);

    const userWithMembership = await this.databaseService.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        profile: users.profile,
        callSyncStored: users.callSyncEnabled,
        isSuperAdmin: users.isSuperAdmin,
        createdAt: users.createdAt,
        role: organizationMemberships.role,
        isDefaultEscalationAgent:
          organizationMemberships.isDefaultEscalationAgent,
        isSourcingAgent: organizationMemberships.isSourcingAgent,
        skipDeviceHealthGate: organizationMemberships.skipDeviceHealthGate,
        allowedNavSections: organizationMemberships.allowedNavSections,
        membershipPermissions: organizationMemberships.permissions,
        membershipSettings: organizationMemberships.settings,
        organizationId: organizations.id,
        organizationSettings: organizations.settings,
        companyName: businessProfiles.companyName,
      })
      .from(users)
      .leftJoin(organizationMemberships, membershipJoin)
      .leftJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(eq(users.id, userId))
      .limit(1);

    if (!userWithMembership.length) {
      throw new NotFoundException('User profile not found');
    }

    const {
      companyName,
      profile,
      organizationSettings,
      callSyncStored,
      membershipPermissions,
      membershipSettings: rawMembershipSettings,
      ...userProps
    } = userWithMembership[0];
    const membershipSettings = parseMembershipSettings(rawMembershipSettings);
    // A dashboard given to them (by name or role) opens for them, and is in
    // their phone menu when it is shown in the app.
    const shared = await sharedDashboardsFor(
      this.databaseService.db,
      userProps.organizationId,
      userId,
      userProps.role,
    );
    const ownSections = userProps.allowedNavSections as string[] | null;
    if (shared.any && ownSections && !ownSections.includes('custom-dashboards')) {
      userProps.allowedNavSections = [...ownSections, 'custom-dashboards'];
    }
    // Areas switched off for the org (colony workspaces, Super Admin → Modules) leave the
    // web sidebar and the phone tabs. No change when nothing is off.
    const orgSettingsForModules = (organizationSettings || {}) as Record<string, unknown>;
    userProps.allowedNavSections = navWithOrgModules(
      orgSettingsForModules,
      userProps.allowedNavSections as string[] | null,
      NAV_SECTION_IDS,
      userProps.role,
    );
    const appConfig = resolveAppConfig({
      role: userProps.role,
      allowedNavSections: userProps.allowedNavSections as string[] | null,
      skipDeviceHealthGate: userProps.skipDeviceHealthGate,
      settings: membershipSettings as Record<string, unknown>,
      storedCallSync: callSyncStored,
      sharedDashboards: shared,
    });
    const callSync = this.resolveCallSync(
      baseProfile,
      callSyncStored,
      memberships,
    );
    // Upload rights the owner/admin granted (managers and agents only).
    const grantedPermissions =
      userProps.role === 'manager' || userProps.role === 'agent'
        ? normalizeGrantedPermissions(membershipPermissions)
        : [];

    if (
      baseUser.isSuperAdmin &&
      organizationId &&
      !userProps.organizationId
    ) {
      const [tenantOrg] = await this.databaseService.db
        .select({
          id: organizations.id,
          settings: organizations.settings,
          companyName: businessProfiles.companyName,
        })
        .from(organizations)
        .leftJoin(
          businessProfiles,
          eq(businessProfiles.organizationId, organizations.id),
        )
        .where(
          and(
            eq(organizations.id, organizationId),
            isNull(organizations.deletedAt),
          ),
        )
        .limit(1);

      if (!tenantOrg) {
        throw new NotFoundException('Organization not found');
      }

      const impersonationSettings = (tenantOrg.settings || {}) as Record<
        string,
        any
      >;
      const subscription = resolveSubscription(impersonationSettings);
      const orgOnboarding = parseOrgOnboarding(impersonationSettings);

      return {
        id: baseUser.id,
        email: baseUser.email,
        name: baseUser.name,
        isSuperAdmin: true,
        role: 'owner',
        // Open as this org (not a member): the web shows the "Leadhood team inside" banner and every
        // change is written to the org's Leadhood access log.
        viaSuperAdmin: true,
        organizationId: tenantOrg.id,
        createdAt: baseUser.createdAt,
        whatsappNumber: baseProfile.whatsappNumber || '',
        avatarUrl: baseProfile.avatarUrl || '',
        organizationName: tenantOrg.companyName || '',
        organizationTimezone: resolveOrgTimezone(impersonationSettings),
        subscription,
        onboardingSummary: buildOnboardingSummary({
          role: 'owner',
          orgOnboarding,
          userOnboarding: parseUserOnboarding(baseProfile),
          orgCompleteComputed: Boolean(
            orgOnboarding.completedAt || orgOnboarding.skippedAt,
          ),
          subscription,
        }),
        mobileAppSettings:
          baseProfile.mobileAppSettings &&
          typeof baseProfile.mobileAppSettings === 'object'
            ? baseProfile.mobileAppSettings
            : null,
        organizationsCount: memberships.length,
        callSync,
        allowedNavSections: navWithOrgModules(impersonationSettings, null, NAV_SECTION_IDS, 'owner'),
        orgModules: orgModulesSummary(impersonationSettings),
      };
    }

    let settings = (organizationSettings || {}) as Record<string, any>;
    // New sign-up waiting for WhatsApp: start the trial as soon as a number is connected
    // (no query for any other org).
    if (userProps.organizationId && this.signupTrial) {
      const started = await this.signupTrial.startIfConnected(userProps.organizationId, settings);
      if (started) settings = started;
    }
    const subscription = resolveSubscription(settings);
    const orgOnboarding = parseOrgOnboarding(settings);
    // Per-org onboarding (membership settings); older rows fall back to the profile.
    const userOnboarding = parseUserOnboarding(
      membershipSettings.onboarding
        ? { onboarding: membershipSettings.onboarding }
        : profile || {},
    );
    const onboardingSummary = buildOnboardingSummary({
      role: userProps.role,
      orgOnboarding,
      userOnboarding,
      orgCompleteComputed: Boolean(
        orgOnboarding.completedAt || orgOnboarding.skippedAt,
      ),
      subscription,
      signupBrief: settings.signupBrief,
    });

    return {
      ...userProps,
      grantedPermissions,
      // False only for a WhatsApp code sign-up that has not chosen a password yet.
      passwordSet: (profile as any)?.passwordSet !== false,
      whatsappNumber: (profile as any)?.whatsappNumber || '',
      avatarUrl: (profile as any)?.avatarUrl || '',
      organizationName: companyName || '',
      organizationTimezone: resolveOrgTimezone(
        (organizationSettings || {}) as Record<string, any>,
      ),
      subscription,
      onboardingSummary,
      mobileAppSettings: this.mergeMobileAppSettings(
        profile as Record<string, any> | null,
        membershipSettings,
      ),
      mobileAppPolicy: await this.platformSettings.getMobileAppPolicy(),
      // What the app does for this member (member-app-config): the phone
      // obeys appConfig; the two flags below are for builds before it.
      appConfig,
      callSyncEnabled: appConfig.captureCalls,
      canToggleCallSync: appConfig.canChangeCallSync,
      organizationsCount: memberships.length,
      callSync,
      orgModules: orgModulesSummary(orgSettingsForModules),
    };
  }

  /**
   * Device settings live on the user (one phone); quick replies and preferred
   * labels are org vocabulary and come from the active membership.
   */
  private mergeMobileAppSettings(
    profile: Record<string, any> | null,
    membershipSettings: ReturnType<typeof parseMembershipSettings>,
  ) {
    const base =
      profile && typeof profile.mobileAppSettings === 'object'
        ? (profile.mobileAppSettings as Record<string, any>)
        : null;
    const merged: Record<string, any> = { ...(base || {}) };
    if (Array.isArray(membershipSettings.quickReplies)) {
      merged.quickReplies = membershipSettings.quickReplies;
    }
    if (Array.isArray(membershipSettings.preferredLabels)) {
      merged.preferredLabels = membershipSettings.preferredLabels;
    }
    return base || Object.keys(merged).length ? merged : null;
  }

  async getMobileReadiness(userId: string, organizationId?: string) {
    if (!organizationId) {
      return {
        required: false,
        canContinue: true,
        versionOk: true,
        checks: [],
        policy: await this.platformSettings.getMobileAppPolicy(),
      };
    }

    const [membership] = await this.databaseService.db
      .select({
        role: organizationMemberships.role,
        skipDeviceHealthGate: organizationMemberships.skipDeviceHealthGate,
        allowedNavSections: organizationMemberships.allowedNavSections,
        membershipSettings: organizationMemberships.settings,
        storedCallSync: users.callSyncEnabled,
        settings: organizations.settings,
        profile: users.profile,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .limit(1);

    const policy = await this.platformSettings.getMobileAppPolicy();
    const role = (membership?.role || '').toLowerCase();
    // Agents whose calls are captured, unless the owner let them past the gate
    // (member-app-config: healthGate).
    const skipGate = membership?.skipDeviceHealthGate === true;
    const required = resolveAppConfig({
      role,
      allowedNavSections: membership?.allowedNavSections,
      skipDeviceHealthGate: skipGate,
      settings: parseMembershipSettings(membership?.membershipSettings),
      storedCallSync: membership?.storedCallSync,
    }).healthGate;
    const mobile =
      membership?.profile &&
      typeof (membership.profile as any).mobileAppSettings === 'object'
        ? ((membership.profile as any).mobileAppSettings as Record<string, any>)
        : {};
    const perms =
      mobile.permissions && typeof mobile.permissions === 'object'
        ? (mobile.permissions as Record<string, any>)
        : {};
    const capture =
      mobile.callCapture && typeof mobile.callCapture === 'object'
        ? (mobile.callCapture as Record<string, any>)
        : {};
    const buildNumber = Number(mobile.buildNumber);
    const build =
      Number.isFinite(buildNumber) && buildNumber > 0
        ? Math.floor(buildNumber)
        : null;
    const versionOk = isBuildAllowed(build, policy);
    const folder = String(mobile.callRecordingFolder || '').trim();
    const autoUpload = mobile.autoUploadCallRecordings !== false;
    const checks = [
      {
        id: 'appUpToDate',
        ok: versionOk,
        reason: versionOk ? null : versionFailReason(build, policy),
      },
      {
        id: 'recordingFolderSet',
        blocking: false,
        ok: folder.length > 0,
        reason: folder ? null : 'Call recording folder is not set',
      },
      {
        id: 'autoUploadOn',
        blocking: false,
        ok: autoUpload,
        reason: autoUpload ? null : 'Auto-upload of call recordings is off',
      },
      {
        id: 'phonePermission',
        ok: perms.phone === true,
        reason: perms.phone === true ? null : 'Phone permission is required',
      },
      {
        id: 'permissionsOk',
        blocking: false,
        ok: !!(perms.audio && perms.notifications),
        reason:
          perms.audio && perms.notifications
            ? null
            : 'Microphone and notification permissions are off',
      },
      {
        id: 'callLogPermission',
        ok: perms.callLog === true,
        reason: perms.callLog === true ? null : 'Call log permission is required',
      },
      {
        id: 'batteryExempt',
        blocking: false,
        ok: perms.batteryExempt === true,
        reason:
          perms.batteryExempt === true
            ? null
            : 'Battery optimization exemption is required',
      },
      {
        id: 'monitorOk',
        blocking: false,
        ok: mobile.callMonitorEnabled === true || mobile.callMonitorRunning === true,
        reason:
          mobile.callMonitorEnabled === true || mobile.callMonitorRunning === true
            ? null
            : 'Call recording monitor is not running',
      },
      {
        id: 'folderReadable',
        blocking: false,
        ok: capture.folderReadable !== false && capture.folderBlindSpot !== true,
        reason:
          capture.folderReadable === false || capture.folderBlindSpot === true
            ? 'Recording folder cannot be read'
            : null,
      },
      {
        id: 'uploadsFlowing',
        blocking: false,
        ok: Number(capture.uploadsFailed || 0) === 0,
        reason:
          Number(capture.uploadsFailed || 0) > 0
            ? `${capture.uploadsFailed} recordings failed to upload`
            : null,
      },
    ];
    // Only app version, Phone and Call log permissions hold an agent at the
    // gate — without them no call is recorded at all. Everything else is a
    // warning the agent sees in the app and the owner sees in Agent Health.
    const canContinue =
      !required || checks.every((c) => c.ok || (c as { blocking?: boolean }).blocking === false);

    return {
      required,
      skipDeviceHealthGate: skipGate,
      canContinue,
      versionOk,
      buildNumber: build,
      checks,
      policy,
    };
  }

  /**
   * Own WhatsApp number changed (PATCH /auth/me). A removed or corrected number gets back what it
   * hid. A NEW number hides that number's existing chats, leads and tasks org-wide only when this
   * person may manage settings: an agent's typo must not hide a customer (Team & Roles and the
   * "Clean up existing chats and leads" button are the admin paths).
   */
  private async syncOrgPhoneHideForOwnNumber(
    userId: string,
    organizationId: string,
    role: string | null | undefined,
    beforeProfile: unknown,
    afterProfile: unknown,
  ) {
    const db = this.databaseService.db;
    const removed = removedMemberPhoneKeys(beforeProfile, afterProfile);
    if (removed.length) {
      await restoreOrgPhoneContactsSafe(db, organizationId, removed, {
        logger: this.logger,
        source: 'own number',
      });
    }
    const added = newMemberPhoneKeys(beforeProfile, afterProfile);
    if (!added.length) return;
    const [membership] = await db
      .select({
        role: organizationMemberships.role,
        permissions: organizationMemberships.permissions,
      })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .limit(1);
    const canManage = hasEffectivePermission(
      membership?.role ?? role ?? null,
      membership?.permissions,
      Permission.MANAGE_SETTINGS,
    );
    if (!canManage) return;
    await hideOrgPhoneContactsSafe(db, organizationId, added, {
      performedById: userId,
      logger: this.logger,
      source: 'own number',
    });
  }

  /**
   * Let the signed-in user update their own name / email / WhatsApp /
   * mobile device preferences (folder path, quick replies, …).
   */
  async updateMe(
    userId: string,
    dto: UpdateMeDto,
    role?: string | null,
    organizationId?: string | null,
  ) {
    const [existing] = await this.databaseService.db
      .select({
        id: users.id,
        email: users.email,
        profile: users.profile,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const name = dto.name?.trim();
    const email = dto.email?.trim().toLowerCase();
    if (name !== undefined && !name) {
      throw new BadRequestException('Name cannot be empty');
    }

    if (email !== undefined && email !== existing.email.toLowerCase()) {
      const [taken] = await this.databaseService.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), ne(users.id, userId)))
        .limit(1);
      if (taken) {
        throw new ConflictException('Email is already in use');
      }
    }

    const patch: {
      name?: string;
      email?: string;
      profile?: Record<string, any>;
      callSyncEnabled?: boolean;
      updatedAt: Date;
    } = { updatedAt: new Date() };
    // Per-org choices of this person, saved on the active membership.
    const membershipPatch: Record<string, unknown> = {};
    if (dto.callSyncEnabled !== undefined) {
      const [own] = organizationId
        ? await this.databaseService.db
            .select({
              allowedNavSections: organizationMemberships.allowedNavSections,
              settings: organizationMemberships.settings,
            })
            .from(organizationMemberships)
            .where(
              and(
                eq(organizationMemberships.userId, userId),
                eq(organizationMemberships.organizationId, organizationId),
              ),
            )
            .limit(1)
        : [];
      if (
        !canToggleCallSync({
          role,
          allowedNavSections: own?.allowedNavSections,
          settings: parseMembershipSettings(own?.settings),
        })
      ) {
        throw new ForbiddenException(
          'Call capture for your account is set by the owner',
        );
      }
      if (organizationId) {
        membershipPatch.callSyncEnabled = Boolean(dto.callSyncEnabled);
      } else {
        patch.callSyncEnabled = Boolean(dto.callSyncEnabled);
      }
    }

    if (name !== undefined) patch.name = name;
    if (email !== undefined) patch.email = email;

    const prevProfile = { ...(existing.profile || {}) } as Record<string, any>;
    let profileChanged = false;
    if (dto.whatsappNumber !== undefined) {
      prevProfile.whatsappNumber = dto.whatsappNumber.trim();
      profileChanged = true;
    }
    if (dto.mobileAppSettings !== undefined) {
      const incoming = dto.mobileAppSettings || {};
      const prevMobile =
        prevProfile.mobileAppSettings &&
        typeof prevProfile.mobileAppSettings === 'object'
          ? { ...prevProfile.mobileAppSettings }
          : {};
      if (incoming.callRecordingFolder !== undefined) {
        prevMobile.callRecordingFolder = String(
          incoming.callRecordingFolder || '',
        ).slice(0, 1024);
      }
      if (incoming.autoUploadCallRecordings !== undefined) {
        prevMobile.autoUploadCallRecordings = Boolean(
          incoming.autoUploadCallRecordings,
        );
      }
      if (incoming.saveUnmatchedCallRecordings !== undefined) {
        prevMobile.saveUnmatchedCallRecordings = Boolean(
          incoming.saveUnmatchedCallRecordings,
        );
      }

      // Quick replies and labels are org vocabulary: saved per membership.
      if (Array.isArray(incoming.quickReplies)) {
        const quickReplies = incoming.quickReplies
          .map((s) => String(s).trim())
          .filter((s) => s.length > 0)
          .slice(0, 40);
        if (organizationId) membershipPatch.quickReplies = quickReplies;
        else prevMobile.quickReplies = quickReplies;
      }
      if (Array.isArray(incoming.preferredLabels)) {
        const preferredLabels = incoming.preferredLabels
          .map((s) => String(s).trim())
          .filter((s) => s.length > 0)
          .slice(0, 80);
        if (organizationId) membershipPatch.preferredLabels = preferredLabels;
        else prevMobile.preferredLabels = preferredLabels;
      }
      let healthTouched = false;
      if (incoming.appVersion !== undefined) {
        prevMobile.appVersion = String(incoming.appVersion || '').slice(0, 32);
        healthTouched = true;
      }
      if (incoming.buildNumber !== undefined) {
        const n = Number(incoming.buildNumber);
        prevMobile.buildNumber = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
        healthTouched = true;
      }
      if (incoming.platform !== undefined) {
        prevMobile.platform = String(incoming.platform || '')
          .toLowerCase()
          .slice(0, 16);
        healthTouched = true;
      }
      if (incoming.permissions !== undefined && typeof incoming.permissions === 'object') {
        const p = incoming.permissions as Record<string, unknown>;
        prevMobile.permissions = {
          phone: Boolean(p.phone),
          audio: Boolean(p.audio),
          notifications: Boolean(p.notifications),
          exactAlarm: Boolean(p.exactAlarm),
          callLog: Boolean(p.callLog),
          batteryExempt: Boolean(p.batteryExempt),
        };
        healthTouched = true;
      }
      if (incoming.deviceManufacturer !== undefined) {
        prevMobile.deviceManufacturer = String(incoming.deviceManufacturer || '')
          .trim()
          .slice(0, 64);
      }
      if (incoming.deviceModel !== undefined) {
        prevMobile.deviceModel = String(incoming.deviceModel || '')
          .trim()
          .slice(0, 64);
      }
      if (incoming.appInForeground !== undefined) {
        prevMobile.appInForeground = Boolean(incoming.appInForeground);
        // Server clock only. A 45s foreground ping must not refresh the
        // 15-minute health scan timestamp.
        prevMobile.presenceAt = new Date().toISOString();
      }
      if (incoming.callCapture !== undefined && typeof incoming.callCapture === 'object') {
        const c = incoming.callCapture as Record<string, unknown>;
        const count = (v: unknown) => {
          const n = Number(v);
          return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
        };
        const stamp = (v: unknown, max = 40) =>
          v == null ? null : String(v).slice(0, max) || null;
        // Not `key in c`: the DTO instance declares every field (ES2022 class
        // fields), so unsent keys exist as undefined and would wipe stored values.
        const sent = (key: string) => c[key] !== undefined;
        const prevCap =
          prevMobile.callCapture && typeof prevMobile.callCapture === 'object'
            ? { ...(prevMobile.callCapture as Record<string, unknown>) }
            : {};
        const setBool = (key: string) => {
          if (sent(key)) prevCap[key] = Boolean(c[key]);
        };
        const setCount = (key: string) => {
          if (sent(key)) prevCap[key] = count(c[key]);
        };
        const setStamp = (key: string, max = 40) => {
          if (sent(key)) prevCap[key] = stamp(c[key], max);
        };
        setBool('folderReadable');
        setBool('folderExists');
        setBool('folderBlindSpot');
        setCount('recentFileCount');
        setCount('uploadsWaiting');
        setCount('uploadsFailed');
        setCount('unmatchedCount');
        setStamp('oldestWaitingAt');
        setStamp('lastUploadedAt');
        setStamp('journalSyncedAt');
        setCount('journalRowsSent');
        setCount('journalRowsDropped');
        setStamp('journalLastError', 160);
        setStamp('recordingScannedAt');
        setCount('recordingFilesSeen');
        setBool('recordingSupported');
        setStamp('defaultDialer', 120);
        prevCap.checkedAt = stamp(c.checkedAt) || new Date().toISOString();
        prevMobile.callCapture = prevCap;
        const heavyCapture = [
          'folderReadable',
          'folderExists',
          'folderBlindSpot',
          'recentFileCount',
          'uploadsWaiting',
          'uploadsFailed',
          'unmatchedCount',
        ].some(sent);
        if (heavyCapture) healthTouched = true;
      }
      if (incoming.callMonitorEnabled !== undefined) {
        prevMobile.callMonitorEnabled = Boolean(incoming.callMonitorEnabled);
        healthTouched = true;
      }
      if (incoming.callMonitorRunning !== undefined) {
        prevMobile.callMonitorRunning = Boolean(incoming.callMonitorRunning);
        healthTouched = true;
      }
      if (healthTouched) {
        prevMobile.healthReportedAt = new Date().toISOString();
      }
      prevProfile.mobileAppSettings = prevMobile;
      profileChanged = true;
    }
    if (profileChanged) {
      patch.profile = prevProfile;
    }

    await this.databaseService.db
      .update(users)
      .set(patch)
      .where(eq(users.id, userId));
    if (organizationId && dto.whatsappNumber !== undefined) {
      await this.syncOrgPhoneHideForOwnNumber(
        userId,
        organizationId,
        role,
        existing.profile,
        prevProfile,
      );
    }
    if (organizationId && Object.keys(membershipPatch).length) {
      await patchMembershipSettings(
        this.databaseService.db,
        userId,
        organizationId,
        membershipPatch,
      );
    }

    // Health / device-pref patches are fire-and-forget from mobile. Skip the
    // heavy membership+org settings reload so PATCH /auth/me stays fast.
    const identityChange =
      dto.name !== undefined ||
      dto.email !== undefined ||
      dto.whatsappNumber !== undefined;
    if (!identityChange) {
      return { ok: true, id: userId };
    }

    return this.getUserProfile(userId, organizationId);
  }

  async uploadAvatar(
    userId: string,
    dto: UploadAvatarDto,
    organizationId?: string | null,
  ) {
    const [existing] = await this.databaseService.db
      .select({ id: users.id, profile: users.profile })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!existing) {
      throw new NotFoundException('User not found');
    }

    let cleanBase64 = dto.base64Data;
    if (dto.base64Data.includes(';base64,')) {
      cleanBase64 = dto.base64Data.split(';base64,')[1];
    }
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length > 3 * 1024 * 1024) {
      throw new BadRequestException('Avatar exceeds 3 MB limit');
    }

    const { join } = await import('node:path');
    const { promises: fs } = await import('node:fs');
    const uploadDir = join(process.cwd(), 'uploads');
    await fs.mkdir(uploadDir, { recursive: true });

    const ext =
      (dto.fileName.includes('.') ? dto.fileName.split('.').pop() : null) ||
      (dto.mimeType.includes('png')
        ? 'png'
        : dto.mimeType.includes('webp')
          ? 'webp'
          : 'jpg');
    const uniqueName = `avatar-${userId.slice(0, 8)}-${Date.now()}.${ext}`;
    await fs.writeFile(join(uploadDir, uniqueName), buffer);
    const avatarUrl = `/api/media/file/${uniqueName}`;

    const profile = {
      ...(existing.profile || {}),
      avatarUrl,
    } as Record<string, any>;

    await this.databaseService.db
      .update(users)
      .set({ profile, updatedAt: new Date() })
      .where(eq(users.id, userId));

    return this.getUserProfile(userId, organizationId);
  }

  async changeMyPassword(userId: string, dto: ChangeMyPasswordDto) {
    const [user] = await this.databaseService.db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
        profile: users.profile,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user?.passwordHash) {
      throw new NotFoundException('User not found');
    }

    // A WhatsApp code sign-up has no password yet: the first one is set without the old one.
    const firstPassword = (user.profile as Record<string, unknown> | null)?.passwordSet === false;
    if (!firstPassword) {
      const ok = await bcrypt.compare(dto.currentPassword || '', user.passwordHash);
      if (!ok) {
        throw new UnauthorizedException('Current password is incorrect');
      }
    }

    if (dto.newPassword.length < 8) {
      throw new BadRequestException('New password must be at least 8 characters');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.databaseService.db
      .update(users)
      .set({
        passwordHash,
        ...(firstPassword
          ? { profile: sql`coalesce(${users.profile}, '{}'::jsonb) || '{"passwordSet": true}'::jsonb` }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));

    return { success: true };
  }

  /**
   * The signed-in user deletes their own account (App Store 5.1.1(v)).
   * Personal data on the user row is wiped and every session is revoked.
   * An org where they are the only member is closed with them; an org where
   * they are the last owner but others still work is refused, so a team is
   * never left without an owner.
   */
  async deleteMyAccount(userId: string, password: string) {
    const [user] = await this.databaseService.db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
        isSuperAdmin: users.isSuperAdmin,
        deletedAt: users.deletedAt,
        profile: users.profile,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user || user.deletedAt) {
      throw new NotFoundException('User not found');
    }
    // WhatsApp code sign-ups confirm with a password too: they set one first.
    if ((user.profile as Record<string, unknown> | null)?.passwordSet === false) {
      throw new BadRequestException('Set a password first (My preferences), then delete your account.');
    }
    if (user.isSuperAdmin) {
      throw new ForbiddenException('A platform admin account cannot delete itself');
    }
    // 400, not 401: the app treats 401 as an expired session and refreshes.
    if (!(await bcrypt.compare(password, user.passwordHash))) {
      throw new BadRequestException('Password is incorrect');
    }

    const memberships = await this.databaseService.db
      .select({
        organizationId: organizationMemberships.organizationId,
        role: organizationMemberships.role,
        name: organizationNameSql,
      })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          isNull(organizations.deletedAt),
        ),
      );

    const orgsToClose: string[] = [];
    const lastOwnerOf: string[] = [];
    for (const m of memberships) {
      const others = await this.databaseService.db
        .select({ role: organizationMemberships.role })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.userId))
        .where(
          and(
            eq(organizationMemberships.organizationId, m.organizationId),
            ne(organizationMemberships.userId, userId),
            isNull(users.deletedAt),
          ),
        );
      if (!others.length) {
        orgsToClose.push(m.organizationId);
      } else if (m.role === 'owner' && !others.some((o) => o.role === 'owner')) {
        lastOwnerOf.push(m.name || 'your organization');
      }
    }

    if (lastOwnerOf.length) {
      throw new ConflictException(
        `You are the only owner of ${lastOwnerOf.join(', ')}. ` +
          'Make another member an owner in Team settings, then delete your account.',
      );
    }

    const now = new Date();
    const scrambledHash = await bcrypt.hash(crypto.randomUUID(), 10);
    await this.databaseService.db.transaction(async (tx) => {
      if (orgsToClose.length) {
        await tx
          .update(organizations)
          .set({ deletedAt: now, updatedAt: now })
          .where(inArray(organizations.id, orgsToClose));
      }

      await tx
        .update(organizationMemberships)
        .set({ reportsToUserId: null, updatedAt: now })
        .where(eq(organizationMemberships.reportsToUserId, userId));

      await tx
        .delete(organizationMemberships)
        .where(eq(organizationMemberships.userId, userId));

      await tx
        .update(users)
        .set({
          status: 'suspended',
          deletedAt: now,
          updatedAt: now,
          // Frees the email for a new sign-up and drops personal details.
          email: `deleted+${userId}@deleted.ventaiq.invalid`,
          name: 'Deleted user',
          passwordHash: scrambledHash,
          profile: {},
          callSyncEnabled: null,
        })
        .where(eq(users.id, userId));

      await tx
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(
          and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)),
        );
      await tx
        .update(superAdminElevations)
        .set({ revokedAt: now })
        .where(
          and(eq(superAdminElevations.userId, userId), isNull(superAdminElevations.revokedAt)),
        );
    });

    return { success: true, closedOrganizations: orgsToClose.length };
  }

  /**
   * Upsert an FCM device token on users.profile.deviceTokens (capped at 10).
   * users.settings does not exist in schema; profile jsonb is the store.
   */
  async registerDeviceToken(userId: string, dto: RegisterDeviceTokenDto) {
    const token = dto.token?.trim();
    if (!token) {
      throw new BadRequestException('token is required');
    }

    const [existing] = await this.databaseService.db
      .select({ id: users.id, profile: users.profile })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const profile = { ...(existing.profile || {}) } as Record<string, any>;
    const current = Array.isArray(profile.deviceTokens)
      ? (profile.deviceTokens as Array<{
          token: string;
          platform: string;
          updatedAt: string;
        }>)
      : [];

    const next = [
      {
        token,
        platform: dto.platform,
        updatedAt: new Date().toISOString(),
      },
      ...current.filter((t) => t?.token && t.token !== token),
    ].slice(0, 10);

    profile.deviceTokens = next;

    await this.databaseService.db
      .update(users)
      .set({ profile, updatedAt: new Date() })
      .where(eq(users.id, userId));

    return { success: true, count: next.length };
  }

  async removeDeviceToken(userId: string, dto: RemoveDeviceTokenDto) {
    const token = dto.token?.trim();
    if (!token) {
      throw new BadRequestException('token is required');
    }

    const [existing] = await this.databaseService.db
      .select({ id: users.id, profile: users.profile })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const profile = { ...(existing.profile || {}) } as Record<string, any>;
    const current = Array.isArray(profile.deviceTokens)
      ? (profile.deviceTokens as Array<{ token: string }>)
      : [];
    profile.deviceTokens = current.filter((t) => t?.token && t.token !== token);

    await this.databaseService.db
      .update(users)
      .set({ profile, updatedAt: new Date() })
      .where(eq(users.id, userId));

    return { success: true, count: profile.deviceTokens.length };
  }

  /**
   * List all users in the organization
   */
  async listUsers(organizationId: string, requester?: RequestScope) {
    const rows = await this.databaseService.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: organizationMemberships.role,
      })
      .from(users)
      .innerJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .where(eq(organizationMemberships.organizationId, organizationId));

    if (!requester) return rows;
    const teamScope = await resolveTeamDataScope(
      this.databaseService.db,
      organizationId,
      requester,
    );
    return filterMembersByTeamScope(rows, teamScope);
  }

  /**
   * Generate access and refresh JWT pair.
   */
  private async generateTokens(
    user: {
      id: string;
      email: string;
      isSuperAdmin: boolean;
    },
    preferredOrganizationId?: string | null,
  ) {
    // The preferred org when the user is still in it, else the default
    // (most recently switched to). Never an arbitrary membership.
    const memberships = await this.listMembershipRows(user.id);
    const membership =
      (preferredOrganizationId &&
        memberships.find(
          (m) => m.organizationId === preferredOrganizationId,
        )) ||
      memberships[0];

    const payload = {
      sub: user.id,
      email: user.email,
      isSuperAdmin: user.isSuperAdmin,
      organizationId: membership?.organizationId || null,
      role: membership?.role || null,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: this.configService.get<string>(
          'JWT_ACCESS_EXPIRATION',
        ) as unknown as number,
      }),
      this.jwtService.signAsync(
        { ...payload, jti: crypto.randomUUID() },
        {
          secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
          expiresIn: this.configService.get<string>(
            'JWT_REFRESH_EXPIRATION',
          ) as unknown as number,
        },
      ),
    ]);

    return {
      accessToken,
      refreshToken,
      organizationId: membership?.organizationId || null,
    };
  }

  /**
   * Every live org the user belongs to, default first: most recently switched
   * into, then the oldest membership.
   */
  private async listMembershipRows(userId: string) {
    return this.databaseService.db
      .select({
        organizationId: organizationMemberships.organizationId,
        role: organizationMemberships.role,
        settings: organizationMemberships.settings,
        allowedNavSections: organizationMemberships.allowedNavSections,
        skipDeviceHealthGate: organizationMemberships.skipDeviceHealthGate,
        lastActiveAt: organizationMemberships.lastActiveAt,
        name: organizationNameSql,
        slug: organizations.slug,
        organizationSettings: organizations.settings,
      })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          isNull(organizations.deletedAt),
          // A blocked org is not offered: not the default, not in the switcher.
          isNull(organizationMemberships.blockedAt),
        ),
      )
      .orderBy(
        sql`${organizationMemberships.lastActiveAt} DESC NULLS LAST`,
        asc(organizationMemberships.createdAt),
      );
  }

  /** Blocked in every org they belong to: no session at all. */
  private async assertNotBlockedEverywhere(userId: string, isSuperAdmin: boolean) {
    if (isSuperAdmin) return;
    const all = await this.databaseService.db
      .select({ blockedAt: organizationMemberships.blockedAt })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          isNull(organizations.deletedAt),
        ),
      );
    if (all.length && all.every((m) => m.blockedAt)) {
      throw new UnauthorizedException(BLOCKED_MESSAGE);
    }
  }

  /**
   * White-label CRM: on a business's own app domain (crm.company.com) only that business's
   * members log in. Super admins may (Leadhood support); they land in the console as usual.
   */
  private async assertMemberOfAppHost(
    userId: string,
    isSuperAdmin: boolean,
    opts: AppHostScope,
  ) {
    if (!opts.organizationId || isSuperAdmin) return;
    const memberships = await this.listMembershipRows(userId);
    if (!memberships.some((m) => m.organizationId === opts.organizationId)) {
      throw new UnauthorizedException(APP_HOST_NOT_MEMBER);
    }
  }

  private async countMemberships(userId: string): Promise<number> {
    return (await this.listMembershipRows(userId)).length;
  }

  /**
   * The org that receives this user's phone calls and recordings (one phone,
   * one call log). Pinned in users.profile.callSyncOrganizationId; unset or
   * stale falls back to an org where they are an agent, else the default org.
   */
  private resolveCallSync(
    profile: Record<string, any>,
    storedCallSync: boolean | null,
    memberships: Awaited<ReturnType<AuthService['listMembershipRows']>>,
  ) {
    const pinned =
      typeof profile.callSyncOrganizationId === 'string'
        ? memberships.find(
            (m) => m.organizationId === profile.callSyncOrganizationId,
          )
        : undefined;
    const target =
      pinned ?? memberships.find((m) => m.role === 'agent') ?? memberships[0];
    if (!target) {
      return { organizationId: null, organizationName: '', enabled: false };
    }
    return {
      organizationId: target.organizationId,
      organizationName: target.name || '',
      enabled: callSyncEnabled({
        role: target.role,
        allowedNavSections: target.allowedNavSections,
        skipDeviceHealthGate: target.skipDeviceHealthGate,
        settings: parseMembershipSettings(target.settings),
        storedCallSync,
      }),
    };
  }

  /** The org switcher's list: every org the user belongs to, default first. */
  async listMyOrganizations(userId: string) {
    const rows = await this.listMembershipRows(userId);
    const unread = rows.length
      ? await this.databaseService.db
          .select({
            organizationId: notifications.organizationId,
            n: count(),
          })
          .from(notifications)
          .where(
            and(
              eq(notifications.userId, userId),
              isNull(notifications.readAt),
              isNull(notifications.deletedAt),
            ),
          )
          .groupBy(notifications.organizationId)
      : [];
    const unreadByOrg = new Map(
      unread.map((r) => [r.organizationId, Number(r.n) || 0]),
    );
    return {
      organizations: rows.map((m, i) => ({
        id: m.organizationId,
        name: m.name || m.slug,
        slug: m.slug,
        role: m.role,
        lastActiveAt: m.lastActiveAt,
        isDefault: i === 0,
        subscription: resolveSubscription(m.organizationSettings || {}),
        unreadNotifications: unreadByOrg.get(m.organizationId) ?? 0,
      })),
    };
  }

  /**
   * Make `organizationId` the user's active (and default) org and return its
   * profile. The client sends it as x-organization-id from then on; tokens
   * stay user-level.
   */
  async switchOrganization(
    userId: string,
    isSuperAdmin: boolean,
    organizationId: string,
  ) {
    const [membership] = await this.databaseService.db
      .select({
        id: organizationMemberships.id,
        blockedAt: organizationMemberships.blockedAt,
      })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.organizationId, organizationId),
          isNull(organizations.deletedAt),
        ),
      )
      .limit(1);

    if (membership?.blockedAt && !isSuperAdmin) {
      throw new ForbiddenException(BLOCKED_MESSAGE);
    }
    if (membership) {
      await this.databaseService.db
        .update(organizationMemberships)
        .set({ lastActiveAt: new Date() })
        .where(eq(organizationMemberships.id, membership.id));
    } else if (!isSuperAdmin) {
      throw new ForbiddenException('You are not a member of this organization');
    }
    // Superadmin "View tenant" of a non-member org: getUserProfile checks it exists.
    return this.getUserProfile(userId, organizationId);
  }

  /** Pin the org that receives this user's phone calls and recordings. */
  async setCallSyncOrganization(userId: string, organizationId: string) {
    const memberships = await this.listMembershipRows(userId);
    if (!memberships.some((m) => m.organizationId === organizationId)) {
      throw new ForbiddenException('You are not a member of this organization');
    }
    // Atomic jsonb edit so concurrent device-health profile writes survive.
    await this.databaseService.db
      .update(users)
      .set({
        profile: sql`COALESCE(${users.profile}, '{}'::jsonb) || jsonb_build_object('callSyncOrganizationId', ${organizationId}::text)`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
    const [row] = await this.databaseService.db
      .select({ profile: users.profile, callSync: users.callSyncEnabled })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return {
      callSync: this.resolveCallSync(
        row?.profile || {},
        row?.callSync ?? null,
        memberships,
      ),
    };
  }

  /**
   * Save refresh token in database with expiry calculation from JWT payload.
   */
  private async saveRefreshToken(userId: string, token: string) {
    const decoded = this.jwtService.decode(token);
    if (!decoded) {
      throw new UnauthorizedException('Invalid token payload');
    }

    const payload = decoded as { exp?: number };
    const expiresAt = new Date(payload?.exp ? payload.exp * 1000 : 0);

    await this.databaseService.db.insert(refreshTokens).values({
      userId,
      token,
      expiresAt,
    });
  }
}
