import {
  Injectable,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  organizations,
  users,
  organizationMemberships,
  leads,
  businessProfiles,
} from '../../core/database/schema/index.js';
import { eq, sql } from 'drizzle-orm';
import * as bcrypt from 'bcrypt';
import { OnboardOrganizationDto } from './dto/onboard-organization.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { UpdateSubscriptionDto } from './dto/update-subscription.dto.js';
import { NotFoundException } from '@nestjs/common';
import {
  buildTrialSettings,
  buildAwaitingPaymentSettings,
  applyAdminSubscriptionChange,
  resolveSubscription,
} from '../onboarding/subscription.util.js';
import { buildOrganizationSlug } from '../../shared/utils/organization-slug.util.js';
import { normalizeBusinessName, organizationNameSql } from '../../shared/utils/business-profile.util.js';
import { seedNewOrganization } from '../../shared/utils/organization-provisioning.util.js';

@Injectable()
export class AdminService {
  constructor(private readonly databaseService: DatabaseService) {}

  async getStats() {
    const db = this.databaseService.db;

    // Get counts
    const [orgCountResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(organizations)
      .where(sql`${organizations.deletedAt} IS NULL`);

    const [userCountResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(sql`${users.deletedAt} IS NULL`);

    const [leadCountResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(leads)
      .where(sql`${leads.deletedAt} IS NULL`);

    // Fetch list of organizations with their owners
    const orgsList = await db
      .select({
        id: organizations.id,
        name: organizationNameSql,
        slug: organizations.slug,
        createdAt: organizations.createdAt,
        settings: organizations.settings,
        ownerName: users.name,
        ownerEmail: users.email,
      })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .leftJoin(
        organizationMemberships,
        eq(organizationMemberships.organizationId, organizations.id),
      )
      .leftJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        sql`${organizations.deletedAt} IS NULL AND (${organizationMemberships.role} = 'owner' OR ${organizationMemberships.role} IS NULL)`,
      );

    return {
      stats: {
        totalOrganizations: Number(orgCountResult?.count || 0),
        totalUsers: Number(userCountResult?.count || 0),
        totalLeads: Number(leadCountResult?.count || 0),
        totalWorkflows: 0,
      },
      organizations: orgsList.map((org) => {
        const subscription = resolveSubscription(
          org.settings as Record<string, any>,
        );
        return {
          id: org.id,
          name: org.name,
          slug: org.slug,
          createdAt: org.createdAt,
          ownerName: org.ownerName,
          ownerEmail: org.ownerEmail,
          subscription,
        };
      }),
    };
  }

  async onboardOrganization(dto: OnboardOrganizationDto) {
    const db = this.databaseService.db;
    const organizationName = normalizeBusinessName(dto.organizationName);

    const ownerEmail = dto.ownerEmail.trim().toLowerCase();

    // An existing login becomes the owner of the new org too (an owner running
    // several businesses); their name and password stay as they are.
    const [existingUser] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        status: users.status,
        deletedAt: users.deletedAt,
      })
      .from(users)
      .where(eq(users.email, ownerEmail))
      .limit(1);

    if (
      existingUser &&
      (existingUser.deletedAt || existingUser.status === 'suspended')
    ) {
      throw new ConflictException(
        'A deactivated account uses this email address',
      );
    }
    if (!existingUser && !dto.ownerPassword) {
      throw new BadRequestException('Password is required for a new owner');
    }

    const hashedPassword = existingUser
      ? null
      : await bcrypt.hash(dto.ownerPassword!, 10);

    return await db.transaction(async (tx) => {
      // 1. Create Organization
      const [newOrg] = await tx
        .insert(organizations)
        .values({
          slug: buildOrganizationSlug(organizationName),
          settings: {
            ...(dto.awaitingPayment
              ? buildAwaitingPaymentSettings()
              : buildTrialSettings({
                  trialDays: dto.trialDays ?? 1,
                  plan: dto.plan ?? 'trial',
                  notes: dto.notes,
                })),
            onboarding: {
              onboardedAt: new Date().toISOString(),
              source: 'super_admin',
            },
            ...(dto.workspaceType === 'colony' ? { workspaceType: 'colony' } : {}),
          },
        })
        .returning();

      // 2. Owner: the existing login, or a new user
      const newOwner =
        existingUser ??
        (
          await tx
            .insert(users)
            .values({
              email: ownerEmail,
              name: dto.ownerName,
              passwordHash: hashedPassword!,
              isSuperAdmin: false,
              status: 'active',
            })
            .returning()
        )[0];

      // 3. Create Membership as owner
      await tx.insert(organizationMemberships).values({
        userId: newOwner.id,
        organizationId: newOrg.id,
        role: 'owner',
      });

      // 4. Business profile, default pipeline, starter nurture vocabulary
      await seedNewOrganization(tx, newOrg.id, organizationName);

      return {
        id: newOrg.id,
        name: organizationName,
        slug: newOrg.slug,
        subscription: resolveSubscription(
          newOrg.settings as Record<string, any>,
        ),
        owner: {
          id: newOwner.id,
          name: newOwner.name,
          email: newOwner.email,
          existingAccount: Boolean(existingUser),
        },
      };
    });
  }

  async updateOrganizationSubscription(
    organizationId: string,
    dto: UpdateSubscriptionDto,
  ) {
    const db = this.databaseService.db;
    const [org] = await db
      .select({
        id: organizations.id,
        settings: organizations.settings,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    if (!org) {
      throw new NotFoundException('Organization not found');
    }

    const current = (org.settings || {}) as Record<string, any>;
    let subscription: Record<string, any>;
    try {
      subscription = applyAdminSubscriptionChange(current.subscription, dto);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    const nextSettings = { ...current, subscription };

    await db
      .update(organizations)
      .set({ settings: nextSettings, updatedAt: new Date() })
      .where(eq(organizations.id, organizationId));

    return {
      id: organizationId,
      subscription: resolveSubscription(nextSettings),
    };
  }

  async resetOrganizationOwnerPassword(dto: ResetPasswordDto) {
    const db = this.databaseService.db;

    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, dto.email))
      .limit(1);

    if (!existingUser) {
      throw new NotFoundException('User with this email not found');
    }

    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(dto.newPassword, saltRounds);

    await db
      .update(users)
      .set({ passwordHash: hashedPassword, updatedAt: sql`NOW()` })
      .where(eq(users.id, existingUser.id));

    return { message: 'Password reset successfully' };
  }
}
