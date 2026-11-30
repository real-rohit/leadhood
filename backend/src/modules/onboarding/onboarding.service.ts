import { platformSettings } from '../../core/database/schema/platform_settings.js';
import {
  AI_PLATFORM_SETTING_KEY,
  byokModeForOrg,
  parseAiPlatformSettings,
} from '../ai/utils/ai-platform.util.js';
import {
  Injectable,
  Optional,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { and, count, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DatabaseService } from '../../core/database/database.service.js';
import { SignupTrialService } from './signup-trial.service.js';
import { saveBusinessProfile } from '../../shared/utils/business-profile.util.js';
import { cleanSignupAnswers, cleanSkipped, signupAiInstructions } from './signup-brief.util.js';
import { cleanFeatureAnswers, featureAnswerLines } from './signup-features.util.js';
import { SignupFeaturesService } from './signup-features.service.js';
import {
  organizations,
  users,
  organizationMemberships,
  businessProfiles,
  whatsappInstances,
  invitations,
  products,
  testimonials,
  caseStudies,
  competitorBattlecards,
  mcpApiKeys,
  leads,
  leadStages,
  aiBehaviorRules,
  negotiationRules,
  followupRules,
  escalationRules,
  templateOffers,
  marketingMaterials,
  indiamartConnections,
  metaAdsConnections,
  opsForms,
  socialAccounts,
  messengerInstances,
  instagramInstances,
} from '../../core/database/schema/index.js';
import {
  ONBOARDING_SECTIONS,
  buildSectionPrompt,
} from './onboarding-sections.js';
import {
  aiSalespersonSet,
  checklistGroups,
  checklistTrial,
  decorateChecklistV2,
  pipelineSet,
  teamSet,
  usesChecklistV2,
  type ChecklistGroup,
  type ChecklistStage,
  type ChecklistTrial,
} from './checklist-v2.util.js';
import { DEFAULT_PIPELINE_STAGES } from '../leads/utils/stage-slug.util.js';
import {
  parseOrgOnboarding,
  parseUserOnboarding,
  resolveSubscription,
  timezoneFromSettings,
  type OrgOnboardingState,
  type UserOnboardingState,
} from './subscription.util.js';
import { providerApiKey } from '../ai/utils/ai-service-routing.util.js';
import { clearOrgTimezoneCache } from '../../shared/utils/org-timezone.util.js';
import {
  parseMembershipSettings,
  patchMembershipSettings,
} from '../../shared/utils/membership-settings.util.js';

/** An IANA time zone name the runtime knows (e.g. "Asia/Kolkata"), else null. */
export function validTimeZone(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim() || v.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v.trim() });
    return v.trim();
  } catch {
    return null;
  }
}

export type OnboardingStep = {
  id: string;
  /** English fallback; apps show `webOnboarding.steps.<id>.title` from i18n (titleKey). */
  title: string;
  description: string;
  /** i18n keys for title / description (web + app pick the reader's language). */
  titleKey?: string;
  descKey?: string;
  done: boolean;
  required: boolean;
  href: string;
  platform: 'web' | 'mobile' | 'both';
  /** Owner flow: 'connect' steps unlock the CRM, 'setup' cards are filled through the AI. */
  group?: 'connect' | 'setup';
  /** Text the owner pastes into their MCP-connected AI to set this area up. */
  prompt?: string;
  /** Checklist v2 (new workspaces): when to do it, rough minutes, why it matters, hidden from the list. */
  stage?: ChecklistStage;
  minutes?: number;
  why?: string;
  whyKey?: string;
  hidden?: boolean;
};

/**
 * Going live needs the company basics, WhatsApp and a Gemini key, all doable on the phone.
 * Connecting an MCP assistant is optional (web only), so a phone-only owner can finish.
 */
export const ORG_REQUIRED = ['company_profile', 'whatsapp_connected', 'ai_key'];

/** In-app setup step (OAuth sign-ins can't be done through the AI). */
const SOCIAL_STEP_ID = 'social_media';

const ORG_STEP_IDS = new Set([
  ...ORG_REQUIRED,
  'mcp_connected',
  SOCIAL_STEP_ID,
  ...ONBOARDING_SECTIONS.map((s) => s.id),
]);

/** A Gemini key is saved: `providerKeys.gemini`, or the main / fallback key on provider gemini. */
export function hasGeminiKey(
  ai: Record<string, any> | null | undefined,
): boolean {
  return Boolean(providerApiKey(ai, 'gemini'));
}

/** Each step carries its i18n keys; title/description stay as the English fallback. */
export function withStepKeys(steps: OnboardingStep[]): OnboardingStep[] {
  return steps.map((s) => ({
    ...s,
    titleKey: `webOnboarding.steps.${s.id}.title`,
    descKey: `webOnboarding.steps.${s.id}.desc`,
  }));
}

@Injectable()
export class OnboardingService {
  constructor(
    private readonly databaseService: DatabaseService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly signupTrial?: SignupTrialService,
    @Optional() private readonly signupFeatures?: SignupFeaturesService,
  ) {}

  /** Platform AI keys are on and this org is not required to bring its own key (BYOK). */
  private async platformCoversAiKeys(organizationId: string): Promise<boolean> {
    try {
      const [row] = await this.databaseService.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, AI_PLATFORM_SETTING_KEY))
        .limit(1);
      const p = parseAiPlatformSettings(row?.value);
      return p.enabled && byokModeForOrg(p, organizationId) !== 'required';
    } catch {
      return false;
    }
  }

  async getStatus(userId: string, organizationId: string | null, role: string) {
    if (!organizationId) {
      return {
        role,
        steps: [] as OnboardingStep[],
        subscription: resolveSubscription(null),
        orgOnboarding: {} as OrgOnboardingState,
        userOnboarding: {} as UserOnboardingState,
        orgComplete: true,
        orgSkipped: false,
        userComplete: true,
        needsOrgSetup: false,
        needsUserTour: false,
      };
    }

    const db = this.databaseService.db;
    const [org] = await db
      .select({
        settings: organizations.settings,
        createdAt: organizations.createdAt,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    if (!org) throw new NotFoundException('Organization not found');
    // Checklist v2 (groups, ticks from the sign-up answers, own-key step hidden): new workspaces only.
    const checklistV2 = usesChecklistV2(org.createdAt, org.settings);

    // A new sign-up's trial starts at its first WhatsApp connect (no query for other orgs).
    const settings =
      (await this.signupTrial?.startIfConnected(organizationId, org.settings || {})) || org.settings || {};
    const subscription = resolveSubscription(settings);
    let orgOnboarding = parseOrgOnboarding(settings);
    const userOnboarding = await this.readUserOnboarding(
      userId,
      organizationId,
    );
    const [userRow] = await db
      .select({ profile: users.profile })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const [profile] = await db
      .select({
        companyName: businessProfiles.companyName,
        industry: businessProfiles.industry,
        description: businessProfiles.description,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);

    const timezone = timezoneFromSettings(settings);
    const companyOk =
      Boolean(profile?.companyName?.trim()) && Boolean(timezone);

    const [wa] = await db
      .select({ id: whatsappInstances.id })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.status, 'CONNECTED'),
        ),
      )
      .limit(1);

    const [agentCount] = await db
      .select({ n: count() })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.role, 'agent'),
        ),
      );

    const [agentInviteCount] = await db
      .select({ n: count() })
      .from(invitations)
      .where(
        and(
          eq(invitations.organizationId, organizationId),
          eq(invitations.status, 'pending'),
          eq(invitations.role, 'agent'),
        ),
      );

    const salesAgentsOk =
      Number(agentCount?.n || 0) > 0 || Number(agentInviteCount?.n || 0) > 0;

    const [productCount] = await db
      .select({ n: count() })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
        ),
      );

    const [testimonialCount] = await db
      .select({ n: count() })
      .from(testimonials)
      .where(eq(testimonials.organizationId, organizationId));
    const [caseCount] = await db
      .select({ n: count() })
      .from(caseStudies)
      .where(eq(caseStudies.organizationId, organizationId));
    const [battleCount] = await db
      .select({ n: count() })
      .from(competitorBattlecards)
      .where(eq(competitorBattlecards.organizationId, organizationId));

    const orgCount = async (table: any, ...extra: any[]) => {
      const [row] = await db
        .select({ n: count() })
        .from(table)
        .where(and(eq(table.organizationId, organizationId), ...extra));
      return Number(row?.n || 0);
    };
    const [
      mcpUsedKeys,
      offerCount,
      materialCount,
      behaviorRuleCount,
      negotiationCount,
      followupRuleCount,
      escalationRuleCount,
      indiamartCount,
      metaAdsCount,
      opsFormCount,
      leadCount,
      socialAccountCount,
      messengerCount,
      instagramCount,
    ] = await Promise.all([
      orgCount(
        mcpApiKeys,
        isNull(mcpApiKeys.revokedAt),
        isNotNull(mcpApiKeys.lastUsedAt),
      ),
      orgCount(templateOffers),
      orgCount(marketingMaterials),
      orgCount(aiBehaviorRules),
      orgCount(negotiationRules),
      orgCount(followupRules),
      orgCount(escalationRules),
      orgCount(indiamartConnections),
      orgCount(metaAdsConnections),
      orgCount(opsForms, isNull(opsForms.deletedAt)),
      orgCount(leads, isNull(leads.deletedAt)),
      orgCount(socialAccounts, eq(socialAccounts.status, 'connected')),
      orgCount(messengerInstances, eq(messengerInstances.status, 'CONNECTED')),
      orgCount(instagramInstances, eq(instagramInstances.status, 'CONNECTED')),
    ]);

    const knowledgeOk =
      Number(testimonialCount?.n || 0) +
        Number(caseCount?.n || 0) +
        Number(battleCount?.n || 0) +
        offerCount +
        materialCount >
      0;

    const dismissed = new Set(orgOnboarding.dismissedSteps || []);
    const userDone = new Set([
      ...(userOnboarding.completedSteps || []),
      ...(userOnboarding.dismissedSteps || []),
    ]);

    const isOwnerAdmin = role === 'owner' || role === 'admin';
    const isAgentLike = !isOwnerAdmin;

    const profileData = userRow?.profile || {};
    const avatarOk = Boolean(
      profileData.avatarUrl?.trim?.() || profileData.avatarUrl,
    );

    const sectionDone: Record<string, boolean> = {
      business_identity:
        Boolean(profile?.description?.trim()) &&
        Boolean(profile?.industry?.trim()),
      invite_team: salesAgentsOk,
      products: Number(productCount?.n || 0) > 0,
      pipeline: Boolean(settings.leadFields),
      ai_salesperson: behaviorRuleCount + negotiationCount > 0,
      followups: followupRuleCount > 0,
      escalations: escalationRuleCount > 0,
      ai_training: knowledgeOk,
      lead_sources: indiamartCount + metaAdsCount > 0,
      import_leads: leadCount > 0,
      operations: opsFormCount > 0,
    };

    const signupOpen = cleanSkipped(settings.signupBrief?.skipped);
    const platformCoversKeys = await this.platformCoversAiKeys(organizationId);
    const orgSteps: OnboardingStep[] = [
      {
        id: 'mcp_connected',
        title: 'Connect your AI assistant (MCP) — optional',
        description:
          'Connect Claude, ChatGPT or any AI assistant to Leadhood so it can set up the rest of your Leadhood workspace with you. This is your helper; the AI that replies to customers uses the AI key.',
        done: mcpUsedKeys > 0 || dismissed.has('mcp_connected'),
        required: false,
        href: '/dashboard/settings/organization/live-connect',
        platform: 'web',
        group: 'connect',
      },
      {
        id: 'company_profile',
        title: 'Company profile',
        description: 'Confirm your company name and timezone.',
        done: companyOk || dismissed.has('company_profile'),
        required: true,
        href: '/dashboard/onboarding',
        platform: 'both',
        group: 'connect',
      },
      {
        id: 'whatsapp_connected',
        title: 'Connect WhatsApp',
        description:
          'Connect WhatsApp with a pairing code or QR so chats land in Leadhood.',
        // An Instagram-only or Facebook-page-only business has its chat channel too.
        done:
          Boolean(wa) ||
          instagramCount > 0 ||
          messengerCount > 0 ||
          dismissed.has('whatsapp_connected'),
        required: true,
        href: '/dashboard/inbox',
        platform: 'both',
        group: 'connect',
      },
      {
        id: 'ai_key',
        title: 'Add your AI key',
        description:
          'Gemini key (needed); Claude optional. The AI uses your key to reply to customers, read photos and search products. AI replies are unlimited on your own key.',
        // Done once a Gemini key is saved (aiSettings.apiKey with provider gemini, or providerKeys.gemini).
        // Platform AI keys (System Console → AI platform) cover it unless the org must bring its own.
        done: hasGeminiKey(settings.aiSettings) || platformCoversKeys,
        required: true,
        href: '/dashboard/settings/organization/ai',
        platform: 'both',
        group: 'connect',
      },
      // Sign-up questions left for later ("Finish later"): open until Veda has asked them all.
      ...(signupOpen.length
        ? [
            {
              id: 'business_questions',
              title: 'Finish your business questions',
              description:
                'A few sign-up questions are still open. Veda asks them in the setup chat, one at a time.',
              done: dismissed.has('business_questions'),
              required: false,
              href: '/dashboard/agent',
              platform: 'web',
              group: 'setup',
            } satisfies OnboardingStep,
          ]
        : []),
      ...ONBOARDING_SECTIONS.map((section): OnboardingStep => ({
        id: section.id,
        title: section.title,
        description: section.description,
        done: Boolean(sectionDone[section.id]) || dismissed.has(section.id),
        required: false,
        href: section.href,
        platform: 'web',
        group: 'setup',
        prompt: buildSectionPrompt(section),
      })),
      {
        id: SOCIAL_STEP_ID,
        title: 'Social media accounts',
        description:
          'Connect Facebook, Instagram, LinkedIn or YouTube so Leadhood can plan and publish posts and videos for you. The Settings page walks you through getting the keys step by step.',
        done:
          socialAccountCount + messengerCount + instagramCount > 0 ||
          dismissed.has(SOCIAL_STEP_ID),
        required: false,
        href: '/dashboard/social?tab=settings',
        platform: 'web',
        group: 'setup',
      },
    ];

    const userSteps: OnboardingStep[] = [
      {
        id: 'welcome',
        title: 'Welcome to Leadhood',
        description:
          'You only open chats assigned to you. Search can show others as read-only.',
        done: userDone.has('welcome') || Boolean(userOnboarding.completedAt),
        required: true,
        href: '/inbox',
        platform: 'both',
      },
      {
        id: 'notifications',
        title: 'Turn on notifications',
        description: 'Get alerts for new customer messages and tasks.',
        done:
          userDone.has('notifications') || Boolean(userOnboarding.completedAt),
        required: true,
        href: '/settings',
        platform: 'both',
      },
      {
        id: 'call_recordings',
        title: 'Call recording auto-upload',
        description:
          'On Android, pick the recordings folder so calls attach to the right lead.',
        done:
          userDone.has('call_recordings') ||
          Boolean(userOnboarding.completedAt),
        required: true,
        href: '/settings',
        platform: 'mobile',
      },
      {
        id: 'inbox_tour',
        title: 'Inbox basics',
        description:
          'Search by phone, select all, and chats assigned to someone else stay inaccessible.',
        done: userDone.has('inbox_tour') || Boolean(userOnboarding.completedAt),
        required: true,
        href: '/inbox',
        platform: 'both',
      },
      {
        id: 'daily_target',
        title: 'Daily target',
        description: 'Commit today’s target from the home screen.',
        done:
          userDone.has('daily_target') || Boolean(userOnboarding.completedAt),
        required: false,
        href: '/',
        platform: 'mobile',
      },
      {
        id: 'agent_profile',
        title: 'Profile photo',
        description:
          'Add a photo so owners and managers can recognize you on accountability profiles.',
        done:
          avatarOk ||
          userDone.has('agent_profile') ||
          Boolean(userOnboarding.completedAt),
        required: true,
        href: '/settings',
        platform: 'both',
      },
    ];

    let ownerSteps = withStepKeys(orgSteps);
    let checklistExtra: {
      checklistVersion?: 2;
      groups?: ChecklistGroup[];
      trial?: ChecklistTrial;
    } = {};
    if (checklistV2 && isOwnerAdmin) {
      const v2 = await this.checklistV2Facts(organizationId);
      const fix: Record<string, boolean> = {
        pipeline: pipelineSet(
          v2.stageNames,
          DEFAULT_PIPELINE_STAGES.map((st) => st.name),
          settings.leadFields,
        ),
        ai_salesperson: aiSalespersonSet(
          behaviorRuleCount + negotiationCount,
          v2.advancedPrompt,
        ),
        invite_team: teamSet(v2.otherMembers, v2.pendingInvites),
      };
      ownerSteps = decorateChecklistV2(
        ownerSteps.map((st) =>
          st.id in fix
            ? { ...st, done: fix[st.id] || dismissed.has(st.id) }
            : st,
        ),
        // Leadhood AI credits cover this workspace: the own-key step leaves the list (Settings → AI keeps it).
        { hideAiKey: platformCoversKeys },
      );
      checklistExtra = {
        checklistVersion: 2,
        groups: checklistGroups(ownerSteps),
        trial: checklistTrial({
          ...subscription,
          trialStartsOnWhatsApp:
            settings.subscription?.trialStartsOnWhatsApp === true,
          trialDays: Number(settings.subscription?.trialDays) || null,
        }),
      };
    }
    const steps = isOwnerAdmin
      ? ownerSteps
      : withStepKeys(isAgentLike ? userSteps : []);

    const requiredOrgDone = ORG_REQUIRED.every(
      (id) => orgSteps.find((s) => s.id === id)?.done,
    );
    // Required steps can finish outside onboarding (a WhatsApp QR links asynchronously, the AI key is
    // saved in Settings), so the status read stamps completedAt once, when it is missing. AI credits
    // and the login summary read it. The stamp is one atomic, conditional jsonb_set: it never
    // rewrites other settings (the old spread of a stale settings object could undo a parallel save).
    if (isOwnerAdmin && requiredOrgDone && !orgOnboarding.completedAt) {
      const stamp = await this.stampOrgCompleted(organizationId).catch(
        () => null,
      );
      if (stamp) orgOnboarding = { ...orgOnboarding, completedAt: stamp };
    }
    const orgComplete = Boolean(orgOnboarding.completedAt) || requiredOrgDone;
    const orgSkipped = Boolean(orgOnboarding.skippedAt);
    const userComplete =
      Boolean(userOnboarding.completedAt) ||
      userSteps.filter((s) => s.required).every((s) => s.done);
    const requiredUserDone = userSteps
      .filter((s) => s.required && s.platform !== 'web')
      .every((s) => s.done);
    // Web agents skip call_recordings/daily_target.
    const requiredUserDoneWeb = userSteps
      .filter((s) => s.required && s.platform !== 'mobile')
      .every((s) => s.done);

    return {
      role,
      steps,
      subscription,
      orgOnboarding,
      userOnboarding,
      orgComplete,
      orgSkipped,
      userComplete,
      needsOrgSetup: isOwnerAdmin && !orgComplete && !orgSkipped,
      needsUserTour:
        isAgentLike && !userComplete && !orgComplete && !orgSkipped,
      requiredUserDoneWeb,
      requiredUserDone,
      companyName: profile?.companyName || '',
      timezone,
      requiredOrgDone: isOwnerAdmin ? requiredOrgDone : undefined,
      // Checklist v2 only (new workspaces); undefined = not sent, old workspaces see no change.
      checklistVersion: checklistExtra.checklistVersion,
      groups: checklistExtra.groups,
      trial: checklistExtra.trial,
    };
  }

  /** Extra real data checklist v2 ticks from: stage names, AI instructions, the rest of the team. */
  private async checklistV2Facts(organizationId: string) {
    const db = this.databaseService.db;
    const [stageRows, [prof], [members], [invites]] = await Promise.all([
      db
        .select({ name: leadStages.name })
        .from(leadStages)
        .where(eq(leadStages.organizationId, organizationId)),
      db
        .select({ advancedPrompt: businessProfiles.advancedPrompt })
        .from(businessProfiles)
        .where(eq(businessProfiles.organizationId, organizationId))
        .limit(1),
      db
        .select({ n: count() })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            ne(organizationMemberships.role, 'owner'),
          ),
        ),
      db
        .select({ n: count() })
        .from(invitations)
        .where(
          and(
            eq(invitations.organizationId, organizationId),
            eq(invitations.status, 'pending'),
          ),
        ),
    ]);
    return {
      stageNames: stageRows.map((r) => r.name),
      advancedPrompt: prof?.advancedPrompt ?? null,
      otherMembers: Number(members?.n || 0),
      pendingInvites: Number(invites?.n || 0),
    };
  }

  /**
   * Stamp settings.onboarding.completedAt once the required org steps are done (AI credits read
   * it). Atomic and only when missing, so it never clobbers other settings. Called after writes;
   * the status read also stamps it when the steps finished elsewhere.
   */
  async markOrgCompleteIfDone(
    userId: string,
    organizationId: string | null,
  ): Promise<boolean> {
    if (!organizationId) return false;
    const status = await this.getStatus(userId, organizationId, 'owner');
    if (!status.requiredOrgDone || status.orgOnboarding.completedAt)
      return false;
    return !!(await this.stampOrgCompleted(organizationId));
  }

  /** Set settings.onboarding.completedAt only when it is missing; returns the stamp, or null. */
  private async stampOrgCompleted(
    organizationId: string,
  ): Promise<string | null> {
    const stamp = new Date().toISOString();
    const res = await this.databaseService.db.execute(sql`
      UPDATE organizations
         SET settings = jsonb_set(
               coalesce(settings, '{}'::jsonb),
               '{onboarding}',
               coalesce(settings->'onboarding', '{}'::jsonb) || jsonb_build_object('completedAt', ${stamp}::text)
             ),
             updated_at = now()
       WHERE id = ${organizationId}
         AND (settings->'onboarding'->>'completedAt') IS NULL
   RETURNING id`);
    const rows = Array.isArray(res)
      ? res
      : ((res as { rows?: unknown[] })?.rows ?? []);
    if (rows.length > 0) {
      // F5: new workspaces get the new AI's setup drafted (BrainV3SetupService, platform setting).
      this.events?.emit('onboarding.org.completed', { organizationId });
      return stamp;
    }
    return null;
  }

  /** Status after a write: stamps completedAt when the write finished the required steps. */
  private async statusAfterWrite(
    userId: string,
    organizationId: string | null,
    role: string,
  ) {
    if (organizationId && (role === 'owner' || role === 'admin')) {
      await this.markOrgCompleteIfDone(userId, organizationId).catch(
        () => false,
      );
    }
    return this.getStatus(userId, organizationId, role);
  }

  /** Undo "Not needed" on an org step (owner / admin): it shows as open again until its data is there. */
  async reopenStep(
    userId: string,
    organizationId: string | null,
    role: string,
    stepId: string,
  ) {
    const id = String(stepId || '').trim();
    if (!organizationId) throw new BadRequestException('No organization');
    if (!ORG_STEP_IDS.has(id))
      throw new BadRequestException(`Unknown onboarding step: ${id}`);
    if (role !== 'owner' && role !== 'admin' && role !== 'super_admin')
      throw new ForbiddenException(
        'Only an owner or admin can reopen setup steps',
      );
    await this.databaseService.db.execute(sql`
      UPDATE organizations
         SET settings = jsonb_set(
               coalesce(settings, '{}'::jsonb),
               '{onboarding,dismissedSteps}',
               coalesce(
                 (SELECT jsonb_agg(x) FROM jsonb_array_elements(coalesce(settings->'onboarding'->'dismissedSteps', '[]'::jsonb)) x WHERE x <> to_jsonb(${id}::text)),
                 '[]'::jsonb
               ),
               true
             ),
             updated_at = now()
       WHERE id = ${organizationId}`);
    return this.getStatus(userId, organizationId, role);
  }

  async completeStep(
    userId: string,
    organizationId: string | null,
    role: string,
    stepId: string,
  ) {
    if (!stepId?.trim()) {
      throw new BadRequestException('stepId is required');
    }
    const id = stepId.trim();
    const orgIds = ORG_STEP_IDS;
    const userIds = new Set([
      'welcome',
      'notifications',
      'call_recordings',
      'inbox_tour',
      'daily_target',
      'agent_profile',
    ]);

    if (orgIds.has(id) && organizationId) {
      // Org steps are the owner's checklist: a member cannot mark them "Not needed".
      if (role !== 'owner' && role !== 'admin' && role !== 'super_admin')
        throw new ForbiddenException(
          'Only an owner or admin can change setup steps',
        );
      await this.addOrgDismissedStep(organizationId, id);
    } else if (userIds.has(id)) {
      await this.addUserCompletedStep(userId, organizationId, id);
    } else {
      throw new BadRequestException(`Unknown onboarding step: ${id}`);
    }

    return this.statusAfterWrite(userId, organizationId, role);
  }

  async skipOrg(userId: string, organizationId: string | null, role: string) {
    if (!organizationId) throw new BadRequestException('No organization');
    const db = this.databaseService.db;
    const [org] = await db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = org?.settings || {};
    const onboarding = {
      ...parseOrgOnboarding(settings),
      skippedAt: new Date().toISOString(),
    };
    await db
      .update(organizations)
      .set({
        settings: { ...settings, onboarding },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return this.getStatus(userId, organizationId, role);
  }

  async dismissBanner(userId: string, organizationId: string | null) {
    const prev = await this.readUserOnboarding(userId, organizationId);
    await this.writeUserOnboarding(userId, organizationId, {
      ...prev,
      dismissedSteps: [...new Set([...(prev.dismissedSteps || []), '_banner'])],
    });
    return { ok: true };
  }

  /**
   * A person's own onboarding (tour, daily target, ...) is per org: stored on
   * the membership. Rows from before that fall back to users.profile.
   */
  private async readUserOnboarding(
    userId: string,
    organizationId: string | null,
  ): Promise<UserOnboardingState> {
    const db = this.databaseService.db;
    if (organizationId) {
      const [membership] = await db
        .select({ settings: organizationMemberships.settings })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, userId),
            eq(organizationMemberships.organizationId, organizationId),
          ),
        )
        .limit(1);
      const perOrg = parseMembershipSettings(membership?.settings).onboarding;
      if (perOrg) return parseUserOnboarding({ onboarding: perOrg });
    }
    const [row] = await db
      .select({ profile: users.profile })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return parseUserOnboarding(row?.profile || {});
  }

  private async writeUserOnboarding(
    userId: string,
    organizationId: string | null,
    onboarding: UserOnboardingState,
  ) {
    const db = this.databaseService.db;
    if (organizationId) {
      await patchMembershipSettings(db, userId, organizationId, { onboarding });
      return;
    }
    await db
      .update(users)
      .set({
        profile: sql`COALESCE(${users.profile}, '{}'::jsonb) || jsonb_build_object('onboarding', ${JSON.stringify(onboarding)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  }

  async completeUserTour(
    userId: string,
    organizationId: string | null,
    role: string,
  ) {
    const prev = await this.readUserOnboarding(userId, organizationId);
    await this.writeUserOnboarding(userId, organizationId, {
      ...prev,
      completedAt: new Date().toISOString(),
      completedSteps: [
        ...new Set([
          ...(prev.completedSteps || []),
          'welcome',
          'notifications',
          'call_recordings',
          'inbox_tour',
          'daily_target',
          'agent_profile',
        ]),
      ],
    });
    return this.getStatus(userId, organizationId, role);
  }

  /**
   * The "Your Business" questions of a new sign-up. Company name, type of business, what the business does
   * and its customers fill the business profile (the AI reads them). The other answers (products, prices,
   * repeated questions, objections, lead questions, working hours) become the AI salesperson's
   * instructions while the org has none, so the bot replies the owner's way from the first chat. Everything,
   * with the logo link at that moment, is kept in settings.signupBrief for the setup agent and the Leadhood
   * team. Clears the pop-up (needsBusinessBrief).
   */
  async saveSignupBrief(
    userId: string,
    organizationId: string,
    dto: {
      name: string;
      companyName: string;
      website?: string;
      about?: string;
      customers?: string;
      problem?: string;
      industry?: string;
      answers?: { key: string; question: string; answer: string }[];
      features?: unknown;
      skipped?: { key: string; question: string }[];
      timezone?: string;
    },
    role = 'owner',
  ) {
    const db = this.databaseService.db;
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v : '').trim().slice(0, max);
    const brief = {
      name: text(dto.name, 120),
      companyName: text(dto.companyName, 255),
      website: text(dto.website, 300),
      about: text(dto.about, 4000),
      customers: text(dto.customers, 4000),
      problem: text(dto.problem, 4000),
      industry: text(dto.industry, 120),
    };
    const skipped = cleanSkipped(dto.skipped);
    const left = new Set(skipped.map((q) => q.key));
    // Name, business and type of business always; the rest may be left for later ("Finish later").
    const missing =
      !brief.name ||
      !brief.companyName ||
      !brief.industry ||
      (!brief.about && !left.has('about')) ||
      (!brief.customers && !left.has('customers')) ||
      (!brief.problem && !left.has('problem'));
    if (missing) {
      throw new BadRequestException('Please fill every required question.');
    }
    // "What should Leadhood do for you?" (features + their setup answers); their lines join the other answers
    // (feature lines first replace any sent with the same key) so the setup chat and the sign-up lead read them.
    const features = cleanFeatureAnswers(dto.features);
    const featureLines = features ? featureAnswerLines(features) : [];
    const answers = cleanSignupAnswers([
      ...(Array.isArray(dto.answers) ? dto.answers.filter((a) => !String(a?.key ?? '').startsWith('f.')) : []),
      ...featureLines,
    ]);
    const answered = new Set(answers.map((x) => x.key));
    const stillSkipped = skipped.filter((q) => !answered.has(q.key));
    // The AI salesperson's instructions come from the answers only while the owner has written none.
    const [current] = await db
      .select({ advancedPrompt: businessProfiles.advancedPrompt })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    const instructions = current?.advancedPrompt?.trim()
      ? ''
      : signupAiInstructions({
          companyName: brief.companyName,
          industry: brief.industry || undefined,
          answers,
        });
    await saveBusinessProfile(db, organizationId, {
      companyName: brief.companyName,
      ...(brief.about && { description: brief.about }),
      ...(brief.customers && { targetAudience: brief.customers }),
      ...(brief.industry && { industry: brief.industry }),
      ...(instructions && { advancedPrompt: instructions }),
    });
    const [org] = await db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const logoUrl = (org?.settings as Record<string, any> | null)?.businessProfile?.logoUrl || '';
    // The browser's time zone, only while the org has none (the checklist's business-name step needs one).
    const tz = validTimeZone(dto.timezone);
    if (tz && !(org?.settings as Record<string, any> | null)?.timezone) {
      await this.saveCompanyProfile(organizationId, { timezone: tz }).catch(() => undefined);
    }
    const saved = {
      required: true,
      ...brief,
      answers,
      ...(features && { features }),
      skipped: stillSkipped,
      // What the sign-up wrote as the bot's instructions, so later answers may refresh it while the owner has not changed it.
      instructionsAuto: instructions || null,
      logoUrl,
      submittedAt: new Date().toISOString(),
      submittedBy: userId,
    };
    await this.writeSignupBrief(organizationId, saved, features?.chosen ?? []);
    // Leadhood's own sales workspace gets the answers on the sign-up lead (sales-funnel), to prepare the demo;
    // the onboarding flow records them in Veda's setup run (onboarding-flow).
    // The chosen features change the real settings through the owner's own tools (work flow: preview only).
    let featureResult: Awaited<ReturnType<SignupFeaturesService['apply']>> | null = null;
    if (features && this.signupFeatures) {
      featureResult = await this.signupFeatures
        .apply({ userId, organizationId, role }, features)
        .catch(() => null);
      if (featureResult) {
        await db.execute(sql`
          UPDATE organizations
             SET settings = jsonb_set(settings, '{signupBrief,featureApply}', ${JSON.stringify(featureResult.applied)}::jsonb, true)
           WHERE id = ${organizationId}`);
      }
    }
    this.events?.emit('signup.brief.submitted', { organizationId, brief: saved });
    return { ok: true, skipped: stillSkipped.length, ...(featureResult && { features: featureResult }) };
  }

  /** Saves settings.signupBrief; `chosenFeatures` (sign-up only) also sets settings.signupBriefFeatures. */
  private async writeSignupBrief(
    organizationId: string,
    saved: Record<string, unknown>,
    chosenFeatures?: string[],
  ) {
    await this.databaseService.db.execute(sql`
      UPDATE organizations
      SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{signupBrief}', ${JSON.stringify(saved)}::jsonb, true)
            || ${chosenFeatures ? sql`jsonb_build_object('signupBriefFeatures', ${JSON.stringify(chosenFeatures)}::jsonb)` : sql`'{}'::jsonb`},
          updated_at = now()
      WHERE id = ${organizationId}
    `);
  }

  /**
   * Veda (answer_signup_question): the owner answers a sign-up question they left for later. It joins
   * the answers, leaves the open list, and refreshes the bot's instructions while they are still the
   * ones the sign-up wrote.
   */
  async answerSkippedSignupQuestion(
    organizationId: string,
    key: string,
    answer: string,
  ) {
    const db = this.databaseService.db;
    const [org] = await db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const brief = ((org?.settings as Record<string, any> | null)?.signupBrief ??
      null) as Record<string, any> | null;
    if (!brief?.submittedAt)
      throw new BadRequestException(
        'The sign-up questions were not answered in this workspace',
      );
    const skipped = cleanSkipped(brief.skipped);
    const q = skipped.find((x) => x.key === key);
    if (!q)
      throw new BadRequestException(
        'This sign-up question is not waiting for an answer',
      );
    const value = answer.trim().slice(0, 4000);
    if (!value) throw new BadRequestException('key and answer are required');
    const answers = cleanSignupAnswers([
      ...(brief.answers || []),
      { key, question: q.question, answer: value },
    ]);
    const next: Record<string, any> = {
      ...brief,
      answers,
      skipped: skipped.filter((x) => x.key !== key),
      ...(key === 'about' && { about: value }),
      ...(key === 'customers' && { customers: value }),
      ...(key === 'problem' && { problem: value }),
    };
    const [profile] = await db
      .select({
        advancedPrompt: businessProfiles.advancedPrompt,
        companyName: businessProfiles.companyName,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    const currentPrompt = profile?.advancedPrompt?.trim() || '';
    const ours =
      !currentPrompt ||
      (brief.instructionsAuto &&
        currentPrompt === String(brief.instructionsAuto).trim());
    const instructions = ours
      ? signupAiInstructions({
          companyName: String(brief.companyName || ''),
          industry: brief.industry || undefined,
          answers,
        })
      : '';
    await saveBusinessProfile(db, organizationId, {
      companyName: profile?.companyName || String(brief.companyName || ''),
      ...(key === 'about' && { description: value }),
      ...(key === 'customers' && { targetAudience: value }),
      ...(instructions && { advancedPrompt: instructions }),
    });
    if (instructions) next.instructionsAuto = instructions;
    await this.writeSignupBrief(organizationId, next);
    return {
      saved: true,
      key,
      question: q.question,
      stillOpen: next.skipped.map((x: { key: string; question: string }) => x),
    };
  }

  async getSignupBrief(organizationId: string) {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const brief = ((org?.settings as Record<string, any> | null)?.signupBrief ??
      {}) as Record<string, any>;
    return {
      required: brief.required === true,
      submitted: !!brief.submittedAt,
      brief: brief.submittedAt ? brief : null,
    };
  }

  async saveCompanyProfile(
    organizationId: string,
    dto: { companyName?: string; timezone?: string },
  ) {
    const db = this.databaseService.db;
    const name = dto.companyName?.trim();
    if (name) {
      await saveBusinessProfile(db, organizationId, { companyName: name });
    }
    if (dto.timezone?.trim()) {
      clearOrgTimezoneCache(organizationId);
      const [org] = await db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      const settings = org?.settings || {};
      const businessHours = {
        ...(settings.businessHours || {}),
        timezone: dto.timezone.trim(),
      };
      await db
        .update(organizations)
        .set({
          settings: {
            ...settings,
            timezone: dto.timezone.trim(),
            businessHours,
          },
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, organizationId));
    }
    return { ok: true };
  }

  /** Adds a step to settings.onboarding.dismissedSteps atomically (other settings untouched). */
  private async addOrgDismissedStep(organizationId: string, stepId: string) {
    await this.databaseService.db.execute(sql`
      UPDATE organizations
         SET settings = jsonb_set(
               coalesce(settings, '{}'::jsonb),
               '{onboarding}',
               coalesce(settings->'onboarding', '{}'::jsonb) || jsonb_build_object(
                 'dismissedSteps',
                 (SELECT coalesce(jsonb_agg(DISTINCT x), '[]'::jsonb) FROM jsonb_array_elements(
                    coalesce(settings->'onboarding'->'dismissedSteps', '[]'::jsonb) || to_jsonb(ARRAY[${stepId}::text])
                  ) x)
               )
             ),
             updated_at = now()
       WHERE id = ${organizationId}`);
  }

  private async addUserCompletedStep(
    userId: string,
    organizationId: string | null,
    stepId: string,
  ) {
    const prev = await this.readUserOnboarding(userId, organizationId);
    const completedSteps = [
      ...new Set([...(prev.completedSteps || []), stepId]),
    ];
    const tourIds = ['welcome', 'notifications', 'inbox_tour'];
    const tourDone = tourIds.every((id) => completedSteps.includes(id));
    await this.writeUserOnboarding(userId, organizationId, {
      ...prev,
      completedSteps,
      completedAt: tourDone
        ? prev.completedAt || new Date().toISOString()
        : prev.completedAt,
    });
  }
}
