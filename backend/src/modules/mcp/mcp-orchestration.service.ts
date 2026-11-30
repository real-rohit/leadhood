import { resolveSalesGuardSettings } from '../ai/utils/sales-guards.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { BadRequestException, Injectable } from '@nestjs/common';
import { RULE_AUDIENCES, type RuleAudience } from '../../core/database/schema/ai_training.js';
import { BusinessRulesService } from '../business-rules/business-rules.service.js';
import { AiRulesService } from '../ai/services/ai-rules.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { LeadFieldsService } from '../leads/lead-fields/lead-fields.service.js';
import { SegmentPlaybooksService } from '../ai/services/segment-playbooks/segment-playbooks.service.js';
import { TemplateOffersService } from '../ai/services/template-offers/template-offers.service.js';
import { NurtureVocabService } from '../nurture/services/nurture-vocab.service.js';
import { LeadStagesService } from '../leads/lead-stages.service.js';
import { KnowledgeSourcesService } from '../knowledge-sources/knowledge-sources.service.js';
import { resolveFollowupPolicy } from '../followups/utils/resolve-followup-policy.util.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';
import { fieldKey, listTouched, mergeListArg, textKey } from './mcp-list-merge.util.js';
import {
  AI_ORCHESTRATION_NOT_EXPOSED,
  AI_ORCHESTRATION_OVERVIEW,
  AI_ORCHESTRATION_SETTINGS,
  AI_ORCHESTRATION_SETUP_ORDER,
} from './ai-orchestration-guide.js';

type Args = Record<string, unknown>;

/** Recognition-criteria args of create/update_customer_type: lists replace, null clears, absent = untouched. */
function criteriaArgs(args: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of ['keySignals', 'exampleQuotes', 'distinguishesFrom', 'labelAliases'] as const) {
    if (Object.prototype.hasOwnProperty.call(args, k)) out[k] = args[k] ?? null;
  }
  return out;
}

const has = (args: Args, key: string) =>
  Object.prototype.hasOwnProperty.call(args, key);
const str = (args: Args, key: string): string | undefined => {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
};
const num = (args: Args, key: string) => {
  if (args[key] === undefined || args[key] === null || args[key] === '')
    return undefined;
  const n = Number(args[key]);
  return Number.isFinite(n) ? n : undefined;
};
const bool = (args: Args, key: string) =>
  typeof args[key] === 'boolean' ? args[key] : undefined;
const required = (args: Args, key: string) => {
  const v = str(args, key)?.trim();
  if (!v) throw new BadRequestException(`${key} is required`);
  return v;
};
/** Rule audience arg: all | domestic | international; anything else is an error, omitted = unchanged. */
export const ruleAudience = (args: Args): RuleAudience | undefined => {
  const v = str(args, 'audience')?.trim().toLowerCase();
  if (!v) return undefined;
  if (!(RULE_AUDIENCES as readonly string[]).includes(v)) {
    throw new BadRequestException('audience must be all, domestic or international');
  }
  return v as RuleAudience;
};
/** Keeps only the keys that were actually passed, so updates never blank out untouched fields. */
const pick = <T extends Record<string, unknown>>(o: T) =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as Partial<T>;

/** First significant word of a label, for spotting near-duplicate customer types. */
const labelRoot = (label: string) =>
  (label.toLowerCase().match(/[a-z]{4,}/g) || []).find(
    (w) => !['customer', 'buyer'].includes(w),
  ) || '';

export interface OrchestrationIssue {
  area: string;
  severity: 'high' | 'medium' | 'low';
  issue: string;
  fix: string;
}

/**
 * Executes the AI orchestration MCP tools (mcp-orchestration.tools.ts, §10ax). Thin wrappers over
 * the same services the dashboard uses, plus the guide and a setup-status checklist.
 */
/** update_business_identity fields (anything else is reported back as not saved). */
const BUSINESS_IDENTITY_FIELDS = [
  'companyName',
  'agentIdentityName',
  'agentPersona',
  'toneOfVoice',
  'advancedPrompt',
  'industry',
  'description',
  'targetAudience',
  'aiPurpose',
];

@Injectable()
export class McpOrchestrationService {
  constructor(
    private readonly businessRules: BusinessRulesService,
    private readonly aiRules: AiRulesService,
    private readonly aiCore: AiCoreService,
    private readonly segmentPlaybooks: SegmentPlaybooksService,
    private readonly templateOffers: TemplateOffersService,
    private readonly nurtureVocab: NurtureVocabService,
    private readonly stages: LeadStagesService,
    private readonly knowledge: KnowledgeSourcesService,
    private readonly leadFields: LeadFieldsService,
  ) {}

  async run(actor: McpActor, name: string, args: Args): Promise<unknown> {
    const org = actor.organizationId;
    switch (name) {
      case 'get_ai_orchestration_guide':
        return this.guide(str(args, 'area'));
      case 'get_ai_orchestration_status':
        return this.status(org);
      case 'get_ai_orchestration_settings':
        return this.settings(org);

      case 'get_business_identity':
        return (await this.businessRules.getBusinessProfile(org)) ?? null;
      case 'update_business_identity': {
        const current: any =
          (await this.businessRules.getBusinessProfile(org)) || {};
        const patch = pick({
          companyName: str(args, 'companyName'),
          agentIdentityName: str(args, 'agentIdentityName'),
          agentPersona: str(args, 'agentPersona'),
          toneOfVoice: str(args, 'toneOfVoice'),
          advancedPrompt: str(args, 'advancedPrompt'),
          industry: str(args, 'industry'),
          description: str(args, 'description'),
          targetAudience: str(args, 'targetAudience'),
          aiPurpose: str(args, 'aiPurpose') as 'sales' | 'support' | undefined,
        });
        if (patch.aiPurpose !== undefined && patch.aiPurpose !== 'sales' && patch.aiPurpose !== 'support')
          throw new BadRequestException('aiPurpose must be sales or support');
        // Unknown keys (city, products, aiName…) were dropped without a word, so a caller thought
        // they were saved. Nothing known → an error naming the fields; some unknown → listed back.
        const known = new Set([...BUSINESS_IDENTITY_FIELDS, 'confirm', 'organization']);
        const ignored = Object.keys(args).filter((k) => !k.startsWith('_') && !known.has(k));
        if (!Object.keys(definedOnly(patch)).length)
          throw new BadRequestException(
            `Nothing to save. Fields: ${BUSINESS_IDENTITY_FIELDS.join(', ')}${ignored.length ? ` (not fields: ${ignored.join(', ')})` : ''}`,
          );
        const companyName = patch.companyName ?? current.companyName;
        if (!companyName)
          throw new BadRequestException(
            'companyName is required the first time',
          );
        const merged = {
          companyName,
          ...pick({
            agentIdentityName: current.agentIdentityName ?? undefined,
            agentPersona: current.agentPersona ?? undefined,
            toneOfVoice: current.toneOfVoice ?? undefined,
            advancedPrompt: current.advancedPrompt ?? undefined,
            industry: current.industry ?? undefined,
            description: current.description ?? undefined,
            targetAudience: current.targetAudience ?? undefined,
            aiPurpose: current.aiPurpose ?? undefined,
          }),
          ...definedOnly(patch),
        };
        const saved = await this.businessRules.upsertBusinessProfile(org, merged);
        return ignored.length
          ? { ...(saved as object), ignoredFields: ignored, note: `Not saved (not fields): ${ignored.join(', ')}. Fields: ${BUSINESS_IDENTITY_FIELDS.join(', ')}` }
          : saved;
      }

      case 'get_lead_fields':
        return this.leadFields.get(org);
      case 'update_lead_fields': {
        // Merged by key (mcp-list-merge.util.ts): sending 3 fields never deletes the other 15.
        const current = (await this.leadFields.get(org)).fields as unknown as Array<Record<string, unknown>>;
        const fields = mergeListArg(args, 'fields', current, fieldKey('key'));
        if (fields === undefined) throw new BadRequestException('Send fields, listRemove or listReplace');
        return this.leadFields.save(org, fields, actor.userId);
      }

      case 'list_customer_types':
        return this.listCustomerTypes(org);
      case 'create_customer_type': {
        const segment: any = await this.nurtureVocab.createSegment(org, {
          slug: required(args, 'slug'),
          label: required(args, 'label'),
          description: required(args, 'description'),
          sortOrder: num(args, 'sortOrder'),
          isActive: true,
        });
        await this.segmentPlaybooks.upsert(
          org,
          segment.id,
          pick({
            toneGuidance: str(args, 'script'),
            requiredFields: Array.isArray(args.requiredFields)
              ? (args.requiredFields as any)
              : [],
            isActive: true,
            mode: str(args, 'mode') as any,
            replyTask: str(args, 'replyTask') as any,
            phoneRule: has(args, 'phoneRule')
              ? (args.phoneRule as any)
              : undefined,
            ...criteriaArgs(args),
          }),
          actor.userId,
        );
        return this.findCustomerType(org, segment.id);
      }
      case 'update_customer_type': {
        const segmentId = required(args, 'segmentId');
        const segmentPatch = pick({
          label: str(args, 'label'),
          description: str(args, 'description'),
          isActive: bool(args, 'segmentActive'),
        });
        if (Object.keys(segmentPatch).length) {
          await this.nurtureVocab.updateSegment(org, segmentId, segmentPatch);
        }
        const requiredFields = listTouched(args, 'requiredFields')
          ? mergeListArg(
              args,
              'requiredFields',
              ((await this.findCustomerType(org, segmentId))?.requiredFields ?? []) as unknown as Array<Record<string, unknown>>,
              fieldKey('key'),
            )
          : undefined;
        const playbookPatch = pick({
          toneGuidance: has(args, 'script')
            ? (str(args, 'script') ?? null)
            : undefined,
          requiredFields: requiredFields as any,
          isActive: bool(args, 'playbookActive'),
          mode: str(args, 'mode') as any,
          replyTask: str(args, 'replyTask') as any,
          phoneRule: has(args, 'phoneRule')
            ? ((args.phoneRule as any) ?? null)
            : undefined,
          ...criteriaArgs(args),
        });
        if (Object.keys(playbookPatch).length) {
          await this.segmentPlaybooks.upsert(
            org,
            segmentId,
            playbookPatch,
            actor.userId,
          );
        }
        return this.findCustomerType(org, segmentId);
      }

      case 'list_template_offers':
        return this.templateOffers.list(org);
      case 'create_template_offer':
        return this.templateOffers.create(org, {
          templateName: required(args, 'templateName'),
          title: required(args, 'title'),
          brief: required(args, 'brief'),
          productIds: Array.isArray(args.productIds)
            ? (args.productIds as string[]).map(String)
            : [],
          whatsappInstanceId: str(args, 'whatsappInstanceId') || null,
          validUntil: str(args, 'validUntil') || null,
          isActive: bool(args, 'isActive') ?? true,
        });
      case 'update_template_offer':
        return this.templateOffers.update(
          org,
          required(args, 'offerId'),
          pick({
            templateName: str(args, 'templateName'),
            title: str(args, 'title'),
            brief: str(args, 'brief'),
            productIds: Array.isArray(args.productIds)
              ? (args.productIds as string[]).map(String)
              : undefined,
            whatsappInstanceId: has(args, 'whatsappInstanceId')
              ? str(args, 'whatsappInstanceId') || null
              : undefined,
            validUntil: has(args, 'validUntil')
              ? str(args, 'validUntil') || null
              : undefined,
            isActive: bool(args, 'isActive'),
          }),
        );
      case 'delete_template_offer':
        requireConfirm(args, 'delete_template_offer');
        return this.templateOffers.remove(org, required(args, 'offerId'));

      case 'create_ai_behavior_rule':
        return this.aiRules.createRule(
          org,
          pick({
            ruleName: required(args, 'ruleName'),
            content: required(args, 'content'),
            category: required(args, 'category'),
            priority: num(args, 'priority'),
            isActive: bool(args, 'isActive') ?? true,
            isCoreRule: bool(args, 'isCoreRule'),
            audience: ruleAudience(args),
            customerTypes: Array.isArray(args.customerTypes) ? (args.customerTypes as unknown[]).map(String) : undefined,
          }) as any,
        );
      case 'update_ai_behavior_rule': {
        const ruleId = required(args, 'ruleId');
        const patch: Record<string, unknown> = pick({
          ruleName: str(args, 'ruleName'),
          content: str(args, 'content'),
          category: str(args, 'category'),
          priority: num(args, 'priority'),
          isActive: bool(args, 'isActive'),
          isCoreRule: bool(args, 'isCoreRule'),
          audience: ruleAudience(args),
        });
        // customerTypes merges by value (owner rule: lists merge by key); listRemove / listReplace apply.
        if (listTouched(args, 'customerTypes')) {
          const current = (await this.aiRules.getRule(org, ruleId)) as { customerTypes?: string[] | null };
          const merged = mergeListArg<string>(args, 'customerTypes', current?.customerTypes ?? [], textKey);
          if (merged !== undefined) patch.customerTypes = merged;
        }
        return this.aiRules.updateRule(org, ruleId, patch);
      }
      case 'delete_ai_behavior_rule':
        requireConfirm(args, 'delete_ai_behavior_rule');
        return this.aiRules.deleteRule(org, required(args, 'ruleId'));

      case 'create_pricing_rule':
        return this.businessRules.createPricingRule(
          org,
          pick({
            ruleType: required(args, 'ruleType'),
            condition: (args.condition as Record<string, unknown>) || {},
            discountPercentage: num(args, 'discountPercentage'),
            discountAmount: num(args, 'discountAmount'),
            minimumPrice: num(args, 'minimumPrice'),
            productId: str(args, 'productId'),
            isActive: bool(args, 'isActive') ?? true,
          }) as any,
        );
      case 'update_pricing_rule':
        return this.businessRules.updatePricingRule(
          org,
          required(args, 'ruleId'),
          pick({
            ruleType: str(args, 'ruleType'),
            condition: args.condition as Record<string, unknown> | undefined,
            discountPercentage: num(args, 'discountPercentage'),
            discountAmount: num(args, 'discountAmount'),
            minimumPrice: num(args, 'minimumPrice'),
            productId: str(args, 'productId'),
            isActive: bool(args, 'isActive'),
          }) as any,
        );
      case 'delete_pricing_rule':
        requireConfirm(args, 'delete_pricing_rule');
        return this.businessRules.deletePricingRule(
          org,
          required(args, 'ruleId'),
        );

      case 'get_negotiation_authority':
        return this.businessRules.getNegotiationRule(org);
      case 'update_negotiation_authority':
        return this.businessRules.upsertNegotiationRule(
          org,
          pick({
            maxDiscountPercent: num(args, 'maxDiscountPercent'),
            autoApprovalDiscountPercent: num(
              args,
              'autoApprovalDiscountPercent',
            ),
            approvalRequiredAmount: num(args, 'approvalRequiredAmount'),
            allowCustomPricing: bool(args, 'allowCustomPricing'),
            allowProductSubstitution: bool(args, 'allowProductSubstitution'),
            allowPaymentPlanNegotiation: bool(
              args,
              'allowPaymentPlanNegotiation',
            ),
          }),
        );

      case 'list_escalation_rules':
        return this.businessRules.listEscalationRules(org);
      case 'create_escalation_rule':
        return this.businessRules.createEscalationRule(
          org,
          pick({
            rule: required(args, 'rule'),
            priority: str(args, 'priority'),
            isActive: bool(args, 'isActive') ?? true,
          }) as any,
        );
      case 'update_escalation_rule':
        return this.businessRules.updateEscalationRule(
          org,
          required(args, 'ruleId'),
          pick({
            rule: str(args, 'rule'),
            priority: str(args, 'priority'),
            isActive: bool(args, 'isActive'),
          }) as any,
        );
      case 'delete_escalation_rule':
        requireConfirm(args, 'delete_escalation_rule');
        return this.businessRules.deleteEscalationRule(
          org,
          required(args, 'ruleId'),
        );

      case 'upsert_objection_playbook':
        return this.businessRules.upsertObjectionPlaybook(
          org,
          pick({
            objectionType: required(args, 'objectionType').toUpperCase(),
            instructions: required(args, 'instructions'),
            goal: str(args, 'goal'),
            responseFramework: str(args, 'responseFramework'),
            isActive: bool(args, 'isActive') ?? true,
          }) as any,
        );
      case 'delete_objection_playbook':
        requireConfirm(args, 'delete_objection_playbook');
        return this.businessRules.deleteObjectionPlaybook(
          org,
          required(args, 'playbookId'),
        );

      case 'create_custom_intent':
        return this.businessRules.createCustomIntent(
          org,
          pick({
            intentName: required(args, 'intentName'),
            description: required(args, 'description'),
            scoreWeight: num(args, 'scoreWeight'),
            isActive: bool(args, 'isActive') ?? true,
          }) as any,
        );
      case 'update_custom_intent':
        return this.businessRules.updateCustomIntent(
          org,
          required(args, 'intentId'),
          pick({
            intentName: str(args, 'intentName'),
            description: str(args, 'description'),
            scoreWeight: num(args, 'scoreWeight'),
            isActive: bool(args, 'isActive'),
          }),
        );
      case 'delete_custom_intent':
        requireConfirm(args, 'delete_custom_intent');
        return this.businessRules.deleteCustomIntent(
          org,
          required(args, 'intentId'),
        );

      default:
        throw new BadRequestException(`Unhandled orchestration tool: ${name}`);
    }
  }

  guide(area?: string) {
    const wanted = area?.trim().toLowerCase();
    const settings = wanted
      ? AI_ORCHESTRATION_SETTINGS.filter(
          (s) =>
            s.area.toLowerCase().includes(wanted) ||
            s.dashboardTab.toLowerCase().includes(wanted),
        )
      : AI_ORCHESTRATION_SETTINGS;
    return {
      ...(wanted ? {} : { howTheAiReplies: AI_ORCHESTRATION_OVERVIEW }),
      settings: settings.length ? settings : AI_ORCHESTRATION_SETTINGS,
      ...(wanted
        ? {}
        : { recommendedSetupOrder: AI_ORCHESTRATION_SETUP_ORDER }),
      notExposed: AI_ORCHESTRATION_NOT_EXPOSED,
      nextStep:
        'Call get_ai_orchestration_status to see what this org is missing.',
    };
  }

  async settings(org: string) {
    const ai: any = (await this.aiCore.getSettings(org)) || {};
    const budget = await this.aiCore.getSpendCapStatus(org);
    return {
      highValueDealThreshold: Number(ai.highValueDealThreshold) || 0,
      aiDraftProforma: ai.aiDraftProforma === true,
      aiSendCatalogProducts: ai.aiSendCatalogProducts !== false,
      followupPolicy: resolveFollowupPolicy({ aiSettings: ai }),
      // The cap as the owner set it, in credits (USD is the same cap at today's rate).
      dailySpendCapCredits: budget.dailySpendCapCredits,
      dailySpendCapUsd: budget.dailySpendCapUsd,
      pausedBySpendCapAt: ai.spendCapPausedAt || null,
      // R4: the full budget picture (monthly cap, steps, per-service caps, spend so far).
      budget,
      // R6 sales guards (price floor, binding phrase, identity): off | shadow | enforce.
      salesGuards: resolveSalesGuardSettings(ai),
      messageAggregationDelaySeconds:
        typeof ai.messageAggregationDelay === 'number'
          ? ai.messageAggregationDelay
          : 15,
      reopenGuard: await this.aiCore.getReopenGuardSettings(org),
      // Self-improving rules: always-on rule limit + auto-approve (off by default).
      ...(await this.aiCore.getRuleImprovementSettings(org)),
      // Customer type classification: mode, thresholds (+ the effective per-model numbers), cadence.
      segmentClassification: await this.aiCore.getSegmentClassificationSettings(org),
    };
  }

  private async listCustomerTypes(org: string) {
    return (await this.segmentPlaybooks.list(org)).map((t) => ({
      segmentId: t.segmentId,
      slug: t.slug,
      label: t.label,
      description: t.description,
      segmentActive: t.segmentActive,
      phoneRule: t.phoneRule,
      criteria: t.criteria,
      script: t.playbook?.toneGuidance ?? null,
      requiredFields: t.playbook?.requiredFields ?? [],
      playbookActive: t.playbook ? t.playbook.isActive : null,
      mode: t.playbook?.mode ?? 'sell',
      replyTask: t.playbook?.replyTask ?? 'auto',
      playbookVersion: t.playbook?.version ?? null,
    }));
  }

  private async findCustomerType(org: string, segmentId: string) {
    return (
      (await this.listCustomerTypes(org)).find(
        (t) => t.segmentId === segmentId,
      ) ?? null
    );
  }

  async status(org: string) {
    const [
      settings,
      profile,
      stages,
      types,
      rules,
      offers,
      escalation,
      playbooks,
      negotiation,
      pricing,
      cards,
      projects,
      reviews,
    ] = await Promise.all([
      this.settings(org),
      this.businessRules.getBusinessProfile(org) as Promise<any>,
      this.stages.findAll(org) as Promise<any[]>,
      this.segmentPlaybooks.list(org),
      this.aiRules.listRules(org) as Promise<any[]>,
      this.templateOffers.list(org) as Promise<any[]>,
      this.businessRules.listEscalationRules(org) as Promise<any[]>,
      this.businessRules.listObjectionPlaybooks(org) as Promise<any[]>,
      this.businessRules.getNegotiationRule(org) as Promise<any>,
      this.businessRules.listPricingRules(org) as Promise<any[]>,
      this.knowledge.getBattlecards(org) as Promise<any[]>,
      this.knowledge.getCaseStudies(org) as Promise<any[]>,
      this.knowledge.getTestimonials(org) as Promise<any[]>,
    ]);
    const failed = await this.aiCore
      .failedCallsSince(org, new Date(Date.now() - 60 * 60 * 1000))
      .catch(() => ({ total: 0, byOperation: {} as Record<string, number> }));
    const status = buildOrchestrationStatus({
      settings: {
        ...settings,
        monthlySpendCapUsd: settings.budget.monthlySpendCapUsd,
        pausedScope: settings.budget.pausedScope,
      },
      profile,
      stages,
      types,
      rules,
      offers,
      escalation,
      playbooks,
      negotiation,
      pricing,
      knowledge: {
        battlecards: cards.length,
        pastProjects: projects.length,
        reviews: reviews.length,
      },
    });
    // AI calls that returned nothing usable (empty / invalid output, provider error) in the last hour.
    return { ...status, failedCallsLastHour: failed.total, failedCallsLastHourByOperation: failed.byOperation };
  }
}

/** Pure, testable: turns the org's current configuration into a checklist of issues. */
export function buildOrchestrationStatus(input: {
  settings: {
    highValueDealThreshold: number;
    dailySpendCapUsd: number | null;
    dailySpendCapCredits?: number | null;
    monthlySpendCapUsd?: number | null;
    pausedBySpendCapAt: string | null;
    pausedScope?: string | null;
  };
  profile: any;
  stages: any[];
  types: Array<{
    label: string;
    description: string | null;
    segmentActive: boolean;
    phoneRule: unknown;
    playbook: {
      toneGuidance: string | null;
      requiredFields: unknown[];
      isActive: boolean;
    } | null;
  }>;
  rules: any[];
  offers: any[];
  escalation: any[];
  playbooks: any[];
  negotiation: any;
  pricing: any[];
  knowledge: { battlecards: number; pastProjects: number; reviews: number };
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const issues: OrchestrationIssue[] = [];
  const add = (
    area: string,
    severity: OrchestrationIssue['severity'],
    issue: string,
    fix: string,
  ) => issues.push({ area, severity, issue, fix });

  if (!input.profile?.companyName) {
    add(
      'Business identity',
      'high',
      'No business identity.',
      'update_business_identity with companyName, agentIdentityName, agentPersona, toneOfVoice.',
    );
  } else if (!input.profile.agentIdentityName) {
    add(
      'Business identity',
      'low',
      'No agent name — the AI uses the company name.',
      'update_business_identity agentIdentityName.',
    );
  }

  const activeTypes = input.types.filter((t) => t.segmentActive);
  if (!activeTypes.length) {
    add(
      'Customer types',
      'high',
      'No active customer types — every lead gets general rules only.',
      'create_customer_type for each kind of buyer.',
    );
  }
  for (const t of activeTypes) {
    if (!t.description?.trim()) {
      add(
        'Customer types',
        'high',
        `"${t.label}" has no description, so the classifier cannot recognise it.`,
        'update_customer_type description.',
      );
    }
    if (!t.playbook?.toneGuidance?.trim()) {
      add(
        'Customer types',
        'medium',
        `"${t.label}" has no script — leads of this type get general rules only.`,
        'update_customer_type script (or deactivate it if it duplicates another type).',
      );
    } else if (t.playbook && !t.playbook.isActive) {
      add(
        'Customer types',
        'medium',
        `"${t.label}" playbook is switched off.`,
        'update_customer_type playbookActive=true.',
      );
    }
  }
  const byRoot = new Map<string, string[]>();
  for (const t of activeTypes) {
    const root = labelRoot(t.label);
    if (root) byRoot.set(root, [...(byRoot.get(root) || []), t.label]);
  }
  for (const labels of byRoot.values()) {
    if (labels.length > 1) {
      add(
        'Customer types',
        'medium',
        `Possible duplicates: ${labels.map((l) => `"${l}"`).join(', ')}.`,
        'Keep one; move its leads and deactivate the rest (update_customer_type segmentActive=false).',
      );
    }
  }

  const openStages = input.stages.filter((s) => (s.kind || 'open') === 'open');
  const noCriteria = openStages
    .filter((s) => !(s.exitCriteria || []).length)
    .map((s) => s.name);
  if (noCriteria.length) {
    add(
      'Exit criteria',
      'low',
      `Open stages without exit criteria (AI may move leads out on any evidence): ${noCriteria.join(', ')}.`,
      'update_lead_stage exitCriteria.',
    );
  }
  const handoffStages = input.stages
    .filter((s) => s.handoffToHuman)
    .map((s) => s.name);
  if (!handoffStages.length && !input.settings.highValueDealThreshold) {
    add(
      'Handoff rules',
      'medium',
      'No handoff stage and no high-value threshold — the AI never hands a qualified lead to a human on its own.',
      'update_lead_stage handoffToHuman on the qualified stage and/or update_ai_orchestration_settings highValueDealThreshold.',
    );
  }

  const activeRules = input.rules.filter((r) => r.isActive);
  if (!activeRules.length) {
    add(
      'Behavior rules',
      'medium',
      'No active behavior rules.',
      'create_ai_behavior_rule for the basics (one question per message, never fabricate, language mirroring).',
    );
  }

  const expired = input.offers
    .filter((o) => o.isActive && o.validUntil && new Date(o.validUntil) < now)
    .map((o) => o.title);
  if (expired.length) {
    add(
      'Template offers',
      'low',
      `Active but expired (ignored): ${expired.join(', ')}.`,
      'update_template_offer validUntil, or isActive=false.',
    );
  }

  if (!input.negotiation) {
    add(
      'Negotiation',
      'low',
      'No negotiation authority — quote discounts fall back to 0%.',
      'update_negotiation_authority.',
    );
  }
  if (input.settings.pausedBySpendCapAt) {
    add(
      'Cost controls',
      'high',
      `AI is PAUSED org-wide: the ${input.settings.pausedScope === 'month' ? 'monthly' : 'daily'} credit limit was used up (since ${input.settings.pausedBySpendCapAt}).`,
      'update_ai_orchestration_settings resumeAfterSpendCap=true (raise dailySpendCapCredits first if needed).',
    );
  } else if (
    !input.settings.dailySpendCapUsd &&
    !input.settings.dailySpendCapCredits &&
    !input.settings.monthlySpendCapUsd
  ) {
    add(
      'Cost controls',
      'medium',
      'No daily credit limit.',
      'update_ai_orchestration_settings dailySpendCapCredits.',
    );
  }

  const order = { high: 0, medium: 1, low: 2 } as const;
  issues.sort((a, b) => order[a.severity] - order[b.severity]);

  return {
    summary: {
      agentName:
        input.profile?.agentIdentityName || input.profile?.companyName || null,
      customerTypes: {
        active: activeTypes.length,
        withScript: activeTypes.filter((t) => t.playbook?.toneGuidance?.trim())
          .length,
        withPhoneRule: activeTypes.filter((t) => t.phoneRule).length,
      },
      stages: {
        total: input.stages.length,
        withExitCriteria: input.stages.filter(
          (s) => (s.exitCriteria || []).length,
        ).length,
        handoffStages,
      },
      highValueDealThreshold: input.settings.highValueDealThreshold,
      behaviorRules: {
        active: activeRules.length,
        core: activeRules.filter((r) => r.isCoreRule).length,
      },
      escalationRules: input.escalation.filter((r) => r.isActive).length,
      objectionPlaybooks: input.playbooks.filter((p) => p.isActive).length,
      pricingRules: input.pricing.filter((p) => p.isActive).length,
      templateOffers: {
        active: input.offers.filter((o) => o.isActive).length,
        expired: expired.length,
      },
      knowledge: input.knowledge,
      dailySpendCapCredits: input.settings.dailySpendCapCredits ?? null,
      dailySpendCapUsd: input.settings.dailySpendCapUsd,
    },
    issues,
    allGood: issues.length === 0,
  };
}
