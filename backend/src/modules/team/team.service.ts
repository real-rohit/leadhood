import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { orgAppUrl } from '../app-domains/app-domain.service.js';
import { Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlanLimitsService } from '../billing/plan-limits.service.js';
import { eq, and, desc, ne, isNull, or, sql } from 'drizzle-orm';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { invitations } from '../../core/database/schema/invitations.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { normalizeSignupPhone } from '../../shared/auth/dto/register.dto.js';
import {
  findUserByPhone,
  isPhoneLoginEmail,
  phoneLoginEmail,
  phoneOfLoginEmail,
} from '../../shared/auth/phone-login.util.js';
import { auditLogs } from '../../core/database/schema/audit_logs.js';
import { InviteUserDto } from './dto/invite-user.dto.js';
import { AcceptInviteDto } from './dto/accept-invite.dto.js';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import {
  hideOrgPhoneContactsSafe,
  newMemberPhoneKeys,
} from '../organizations/org-phone-hide.util.js';
import {
  filterMembersByTeamScope,
  resolveTeamDataScope,
  type RequestScope,
} from '../../core/auth/rbac/scope.util.js';

@Injectable()
export class TeamService {
  private readonly logger = new Logger(TeamService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly configService: ConfigService,
    @Optional() private readonly planLimits?: PlanLimitsService,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional()
    @InjectQueue('outbound-messages')
    private readonly outboundQueue?: Queue,
  ) {}

  async listUsers(organizationId: string, requester?: RequestScope) {
    const rows = await this.dbService.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        profile: users.profile,
        role: organizationMemberships.role,
        status: users.status,
        createdAt: users.createdAt,
      })
      .from(users)
      .innerJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .where(eq(organizationMemberships.organizationId, organizationId))
      .orderBy(desc(users.createdAt))
      .then((list) =>
        list.map(({ profile, ...u }) => ({
          ...u,
          // A login made from a phone invite has no real email: show its phone instead.
          email: isPhoneLoginEmail(u.email) ? null : u.email,
          phone:
            phoneOfLoginEmail(u.email) ||
            String((profile as any)?.whatsappNumber || '').trim() ||
            null,
        })),
      );

    if (!requester) return rows;
    const teamScope = await resolveTeamDataScope(
      this.dbService.db,
      organizationId,
      requester,
    );
    return filterMembersByTeamScope(rows, teamScope);
  }

  async inviteUser(
    organizationId: string,
    inviterId: string,
    dto: InviteUserDto,
  ) {
    const email = dto.email?.trim().toLowerCase() || null;
    const phone = dto.phone?.trim() ? normalizeSignupPhone(dto.phone) : null;
    if (dto.phone?.trim() && !phone) {
      throw new BadRequestException(
        'Enter a valid phone number with country code (10 digits for India)',
      );
    }
    if (!email && !phone) {
      throw new BadRequestException('Enter an email or a phone number');
    }
    if (email && phone) {
      throw new BadRequestException(
        'Invite by email or by phone number, not both',
      );
    }
    const name = dto.name?.trim().slice(0, 255) || null;

    // 1. Already in this org?
    const memberIds = await this.dbService.db
      .select({ userId: organizationMemberships.userId, email: users.email })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          email
            ? sql`lower(${users.email}) = ${email}`
            : eq(users.email, phoneLoginEmail(phone!)),
        ),
      )
      .limit(1);
    let alreadyMember = memberIds.length > 0;
    if (!alreadyMember && phone) {
      const byPhone = await findUserByPhone(this.dbService.db, phone);
      if (byPhone) {
        const [m] = await this.dbService.db
          .select({ id: organizationMemberships.id })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, byPhone.id),
            ),
          )
          .limit(1);
        alreadyMember = Boolean(m);
      }
    }
    if (alreadyMember) {
      throw new BadRequestException('User is already part of the organization');
    }
    await this.planLimits?.assertCanAddMember(organizationId);

    // 2. Generate token & expiration (7 days)
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    // 3. Create invitation record
    const [invitation] = await this.dbService.db
      .insert(invitations)
      .values({
        email,
        phone,
        name,
        organizationId,
        role: dto.role,
        invitedBy: inviterId,
        token,
        expiresAt,
      })
      .returning();

    // 4. Log the action
    await this.logActivity(
      organizationId,
      inviterId,
      'invite_user',
      invitation.id,
      { email, phone, name, role: dto.role },
    );

    // The link opens the business's own app domain (crm.company.com) once that is live.
    const frontendUrl = await orgAppUrl(
      organizationId,
      this.configService.get<string>('FRONTEND_URL') || 'http://localhost:3000',
    );
    const inviteUrl = `${frontendUrl}/invite/${token}`;
    if (!phone) return { ...invitation, inviteUrl, token };

    // 5. Phone invite: the org's own WhatsApp number sends the link. Without a QR-linked
    // number (DoubleTick cannot start a chat with a plain text) the inviter gets a WhatsApp
    // share link to forward it from their own phone.
    const organizationName = await this.organizationName(organizationId);
    const text = phoneInviteText({
      name,
      organizationName: organizationName || 'your team',
      inviteUrl,
    });
    const whatsapp = await this.sendInviteOnWhatsapp(
      organizationId,
      phone,
      text,
    );
    return {
      ...invitation,
      inviteUrl,
      token,
      whatsapp,
      shareUrl: `https://wa.me/${phone}?text=${encodeURIComponent(text)}`,
    };
  }

  /** Queue the invite text from the org's connected QR number (notifier first). */
  private async sendInviteOnWhatsapp(
    organizationId: string,
    phone: string,
    text: string,
  ): Promise<'queued' | 'no_number' | 'failed'> {
    if (!this.outboundQueue) return 'no_number';
    const [instance] = await this.dbService.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        provider: whatsappInstances.provider,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.provider, 'evolution'),
          eq(whatsappInstances.status, 'CONNECTED'),
          eq(whatsappInstances.purpose, 'full'),
        ),
      )
      .orderBy(
        desc(whatsappInstances.isDefaultAgentNotifier),
        desc(whatsappInstances.isDefault),
        desc(whatsappInstances.lastConnectedAt),
      )
      .limit(1);
    if (!instance?.providerInstanceId) return 'no_number';
    try {
      await this.outboundQueue.add('send-message', {
        isAgentNotification: true,
        // The owner sent this one on purpose: not held by the alert switch or office hours.
        isDirectInvite: true,
        providerInstanceId: instance.providerInstanceId,
        provider: instance.provider,
        apiKey: instance.metadata,
        to: phone,
        type: 'text',
        text,
        organizationId,
      });
      return 'queued';
    } catch (err: any) {
      this.logger.warn(`Invite WhatsApp not queued: ${err?.message || err}`);
      return 'failed';
    }
  }

  /** The business name (business profile), else the org's slug. */
  private async organizationName(
    organizationId: string,
  ): Promise<string | null> {
    const [row] = await this.dbService.db
      .select({
        companyName: businessProfiles.companyName,
        slug: organizations.slug,
      })
      .from(organizations)
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return row?.companyName?.trim() || row?.slug || null;
  }

  /** Public: what the join page shows before the person accepts. */
  async getInvite(token: string) {
    const [row] = await this.dbService.db
      .select({
        email: invitations.email,
        phone: invitations.phone,
        name: invitations.name,
        role: invitations.role,
        status: invitations.status,
        expiresAt: invitations.expiresAt,
        organizationId: invitations.organizationId,
      })
      .from(invitations)
      .where(eq(invitations.token, token))
      .limit(1);
    if (
      !row ||
      row.status !== 'pending' ||
      row.expiresAt.getTime() < Date.now()
    ) {
      throw new BadRequestException('Invalid or expired invitation token');
    }
    const existing = row.phone
      ? await findUserByPhone(this.dbService.db, row.phone)
      : row.email
        ? (
            await this.dbService.db
              .select({ id: users.id })
              .from(users)
              .where(sql`lower(${users.email}) = ${row.email.toLowerCase()}`)
              .limit(1)
          )[0]
        : null;
    return {
      organizationName: await this.organizationName(row.organizationId),
      name: row.name,
      email: row.email,
      phone: row.phone,
      role: row.role,
      hasLogin: Boolean(existing),
    };
  }

  async acceptInvite(dto: AcceptInviteDto) {
    const [invitation] = await this.dbService.db
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.token, dto.token),
          eq(invitations.status, 'pending'),
        ),
      )
      .limit(1);

    if (!invitation) {
      throw new BadRequestException('Invalid or expired invitation token');
    }

    if (new Date() > invitation.expiresAt) {
      await this.dbService.db
        .update(invitations)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(eq(invitations.id, invitation.id));
      throw new BadRequestException('Invitation has expired');
    }

    const accepted = await this.dbService.db.transaction(async (tx) => {
      // 1. Check if user already exists (by email, or by phone for a phone invite)
      let [user] = invitation.email
        ? await tx
            .select()
            .from(users)
            .where(
              or(
                eq(users.email, invitation.email),
                sql`lower(${users.email}) = ${invitation.email.toLowerCase()}`,
              ),
            )
            .limit(1)
        : [];
      if (!user && invitation.phone) {
        user = ((await findUserByPhone(tx, invitation.phone)) ??
          undefined) as any;
      }

      // An existing login joins this org only with its own password, so a
      // leaked invite link cannot attach someone else's account.
      if (user) {
        if (user.deletedAt || user.status === 'suspended') {
          throw new BadRequestException('This account has been deactivated');
        }
        const ownsAccount = await bcrypt.compare(
          dto.password,
          user.passwordHash,
        );
        if (!ownsAccount) {
          throw new UnauthorizedException(
            invitation.email
              ? 'This email already has a Leadhood login. Enter its current password to join this organization.'
              : 'This phone number already has a Leadhood login. Enter its current password to join this organization.',
          );
        }
      }

      // 2. Mark invitation as accepted
      await tx
        .update(invitations)
        .set({ status: 'accepted', updatedAt: new Date() })
        .where(eq(invitations.id, invitation.id));

      if (!user) {
        const name = dto.name?.trim() || '';
        if (name.length < 2) {
          throw new BadRequestException('Enter your name');
        }
        if (dto.password.length < 8) {
          throw new BadRequestException(
            'Password must be at least 8 characters',
          );
        }
        // Create user
        const hashedPassword = await bcrypt.hash(dto.password, 10);
        const [newUser] = await tx
          .insert(users)
          .values({
            email: invitation.email ?? phoneLoginEmail(invitation.phone!),
            name,
            passwordHash: hashedPassword,
            // A phone invite: the number is theirs (WhatsApp alerts, phone login).
            ...(invitation.phone
              ? { profile: { whatsappNumber: invitation.phone } }
              : {}),
          })
          .returning();
        user = newUser;
      }
      // An existing login keeps its own name and password.

      // 3. Create membership (already a member: accepting again is a no-op)
      const [alreadyMember] = await tx
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, user.id),
            eq(
              organizationMemberships.organizationId,
              invitation.organizationId,
            ),
          ),
        )
        .limit(1);
      const membership =
        alreadyMember ??
        (
          await tx
            .insert(organizationMemberships)
            .values({
              userId: user.id,
              organizationId: invitation.organizationId,
              role: invitation.role,
            })
            .returning()
        )[0];

      // 4. Log
      await tx.insert(auditLogs).values({
        organizationId: invitation.organizationId,
        userId: user.id,
        action: 'accept_invite',
        resource: invitation.id,
        metadata: { role: invitation.role },
      });

      return {
        user: { id: user.id, name: user.name, email: user.email },
        membership,
        organizationId: invitation.organizationId,
        // The login to use right after joining (a phone login's placeholder works with /auth/login).
        email: user.email,
        phone: invitation.phone,
        joinedProfile: alreadyMember ? null : user.profile,
      };
    });
    // An existing login that joins brings its WhatsApp numbers: they are now the org's own,
    // so hide their old chats and leads here (same as adding a member on Team & Roles).
    const { joinedProfile, ...result } = accepted;
    const phones = joinedProfile ? newMemberPhoneKeys({}, joinedProfile) : [];
    if (phones.length) {
      await hideOrgPhoneContactsSafe(
        this.dbService.db,
        result.organizationId,
        phones,
        {
          performedById: invitation.invitedBy ?? null,
          realtime: this.realtime,
          logger: this.logger,
          source: 'invite accepted',
        },
      );
    }
    return result;
  }

  async updateRole(
    organizationId: string,
    updaterId: string,
    targetUserId: string,
    newRole: any,
  ) {
    const [updatedMembership] = await this.dbService.db
      .update(organizationMemberships)
      .set({ role: newRole, updatedAt: new Date() })
      .where(
        and(
          eq(organizationMemberships.userId, targetUserId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .returning();

    if (!updatedMembership) {
      throw new NotFoundException('User not found in organization');
    }

    await this.logActivity(
      organizationId,
      updaterId,
      'update_role',
      targetUserId,
      { newRole },
    );
    return updatedMembership;
  }

  async suspendUser(
    organizationId: string,
    updaterId: string,
    targetUserId: string,
  ) {
    const [membership] = await this.dbService.db
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.userId, targetUserId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!membership) {
      throw new NotFoundException('User not found in organization');
    }

    // Suspending blocks the login everywhere: not for someone in other orgs.
    const [others] = await this.dbService.db
      .select({ n: sql<number>`count(*)::int` })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .where(
        and(
          eq(organizationMemberships.userId, targetUserId),
          ne(organizationMemberships.organizationId, organizationId),
          isNull(organizations.deletedAt),
        ),
      );
    if (Number(others?.n) > 0) {
      throw new ForbiddenException(
        'Cannot suspend: this person also belongs to another organization. Remove them from this team instead.',
      );
    }

    const [suspendedUser] = await this.dbService.db
      .update(users)
      .set({ status: 'suspended', updatedAt: new Date() })
      .where(eq(users.id, targetUserId))
      .returning();

    if (!suspendedUser) {
      throw new NotFoundException('User not found');
    }

    await this.logActivity(
      organizationId,
      updaterId,
      'suspend_user',
      targetUserId,
      {},
    );
    return suspendedUser;
  }

  async listActivityLogs(organizationId: string) {
    return this.dbService.db.query.auditLogs.findMany({
      where: eq(auditLogs.organizationId, organizationId),
      orderBy: [desc(auditLogs.createdAt)],
      with: {
        user: {
          columns: { name: true, email: true },
        },
      },
    });
  }

  private async logActivity(
    organizationId: string,
    userId: string,
    action: string,
    resource: string,
    metadata: any,
  ) {
    await this.dbService.db.insert(auditLogs).values({
      organizationId,
      userId,
      action,
      resource,
      metadata,
    });
  }
}

/** The WhatsApp text of a phone invite (English; the person taps the link to join). */
export function phoneInviteText(input: {
  name: string | null;
  organizationName: string;
  inviteUrl: string;
}): string {
  const hello = input.name ? `Hi ${input.name}, ` : '';
  return [
    `${hello}*${input.organizationName}* invited you to their team on Leadhood.`,
    `Tap to join and set your password: ${input.inviteUrl}`,
    'After that, log in to the Leadhood app with this phone number and your password.',
  ].join('\n');
}
