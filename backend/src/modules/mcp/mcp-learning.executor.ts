import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import type { LearningActor, TeachInput } from '../learning/contracts.js';
import { LearningBriefingEditorService } from '../learning/learning-briefing-editor.service.js';
import { LearningCandidatesService } from '../learning/learning-candidates.service.js';
import { LearningLegacyService } from '../learning/learning-legacy.service.js';
import { LearningSettingsService } from '../learning/learning-settings.service.js';
import { LearningStatsService } from '../learning/learning-stats.service.js';
import { LearningVersionsService } from '../learning/learning-versions.service.js';
import { MCP_LEARNING_TOOLS } from './mcp-learning.tools.js';
import { currentMcpCallContext } from './mcp-call-context.js';
import {
  isAiCaller,
  requirePersonDecision,
  type McpActor,
} from './mcp-tool.util.js';

const NAMES = new Set(MCP_LEARNING_TOOLS.map((t) => t.name));
/** Decisions only a person makes (the services check again with the actor kind). */
const PERSON_DECISIONS = new Set([
  'approve_learning_candidate',
  'reject_learning_candidate',
  'defer_learning_candidate',
  'retire_ai_playbook_item',
  'resolve_learning_conflict',
  'rollback_agent_version',
  'set_agent_version_rollout',
  'promote_agent_version',
  'update_learning_settings',
  'go_live_ai_briefing_version',
]);

const str = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'string' && a[k].trim() ? a[k].trim() : undefined;
const need = (a: Record<string, unknown>, k: string) => {
  const v = str(a, k);
  if (!v) throw new BadRequestException(`${k} is required`);
  return v;
};

/**
 * Governed learning over MCP: the same services as the REST API (learning.controller.ts). Reached through
 * ModuleRef (strict: false), so McpModule does not import LearningModule.
 */
@Injectable()
export class McpLearningExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private svc<T>(cls: new (...args: any[]) => T): T {
    return this.moduleRef.get(cls, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  /** The caller as the learning services see it: any AI kind is 'ai' (it may propose, never decide). */
  static actorOf(actor: McpActor, ai: boolean): LearningActor {
    return {
      organizationId: actor.organizationId,
      userId: actor.userId ?? null,
      role: actor.role,
      kind: ai ? 'ai' : actor.role === 'owner' ? 'owner' : 'staff',
    };
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (PERSON_DECISIONS.has(name)) requirePersonDecision(name);
    // An AI kind counts as a person only when the server recorded a person's own tap or an approved
    // hold for this call (the same rule as requirePersonDecision).
    const ctx = currentMcpCallContext();
    const personTapped = !!(ctx?.approvedHoldId || ctx?.humanActionBy);
    const who = McpLearningExecutor.actorOf(
      actor,
      isAiCaller() && !personTapped,
    );
    const org = actor.organizationId;
    const candidates = this.svc(LearningCandidatesService);
    const versions = this.svc(LearningVersionsService);
    const teachInput = (): TeachInput => ({
      inputKind: str(args, 'inputKind') as TeachInput['inputKind'],
      text: typeof args.text === 'string' ? args.text : '',
      messageId: str(args, 'messageId') ?? null,
      correctedText: str(args, 'correctedText') ?? null,
      conversationId: str(args, 'conversationId') ?? null,
      evidence: Array.isArray(args.evidence) ? args.evidence : undefined,
      understood:
        args.understood && typeof args.understood === 'object'
          ? (args.understood as any)
          : null,
      approveNow: args.approveNow === true,
    });
    switch (name) {
      case 'get_learning_settings':
        return this.svc(LearningSettingsService).get(org);
      case 'update_learning_settings':
        return this.svc(LearningSettingsService).update(
          who,
          definedOnly({
            tier2Approvers: str(args, 'tier2Approvers') as any,
            tier1AutoApply:
              typeof args.tier1AutoApply === 'boolean'
                ? args.tier1AutoApply
                : undefined,
            playbookCap:
              typeof args.playbookCap === 'number'
                ? args.playbookCap
                : undefined,
            crossBusinessLearning:
              typeof args.crossBusinessLearning === 'boolean'
                ? args.crossBusinessLearning
                : undefined,
          }),
        );
      case 'preview_teaching':
        return candidates.preview(who, teachInput());
      case 'teach_ai':
        return candidates.teach(who, teachInput());
      case 'list_ai_playbook':
        return candidates.listPlaybook(org);
      case 'list_learning_candidates':
        return candidates.listCandidates(org, {
          status: Array.isArray(args.status)
            ? (args.status as unknown[]).map(String)
            : undefined,
          source: str(args, 'source'),
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'get_learning_candidate':
        return candidates.getCandidate(org, need(args, 'candidateId'));
      case 'approve_learning_candidate': {
        const rollout =
          typeof args.rollout === 'number'
            ? args.rollout
            : args.rollout === 'shadow' || args.rollout === 'live'
              ? args.rollout
              : undefined;
        return candidates.approve(who, need(args, 'candidateId'), {
          edit:
            args.edit && typeof args.edit === 'object' ? args.edit : undefined,
          retireItemId: str(args, 'retireItemId') ?? null,
          rollout,
          evaluationId: str(args, 'evaluationId') ?? null,
          reason: str(args, 'reason') ?? null,
        });
      }
      case 'reject_learning_candidate':
        return candidates.reject(
          who,
          need(args, 'candidateId'),
          str(args, 'reason') ?? null,
        );
      case 'defer_learning_candidate':
        return candidates.defer(who, need(args, 'candidateId'), {
          reviewAt: str(args, 'reviewAt') ?? null,
          reason: str(args, 'reason') ?? null,
        });
      case 'retire_ai_playbook_item':
        return candidates.retireItem(
          who,
          need(args, 'itemId'),
          str(args, 'reason') ?? null,
        );
      case 'list_learning_conflicts':
        return candidates.listConflicts(org, str(args, 'status') ?? 'open');
      case 'resolve_learning_conflict':
        return candidates.resolveConflict(
          who,
          need(args, 'conflictId'),
          need(args, 'decision') as any,
          {
            retireItemId: str(args, 'retireItemId') ?? null,
          },
        );
      case 'list_agent_versions':
        return versions.list(
          org,
          typeof args.limit === 'number' ? args.limit : 50,
        );
      case 'get_agent_version_stats':
        return this.svc(LearningStatsService).versionStats(org);
      case 'get_agent_version':
        return versions.get(org, need(args, 'versionId'));
      case 'get_ai_briefing':
        return this.svc(LearningBriefingEditorService).get(who);
      case 'save_ai_briefing_version': {
        const text = definedOnly({
          briefing: str(args, 'briefing') ?? undefined,
          handbook: Array.isArray(args.handbook) ? (args.handbook as any[]) : undefined,
          businessFacts: Array.isArray(args.businessFacts) ? (args.businessFacts as any[]) : undefined,
          hardPolicySummary: typeof args.hardPolicySummary === 'string' ? args.hardPolicySummary : undefined,
          teamContacts: Array.isArray(args.teamContacts) ? (args.teamContacts as any[]) : undefined,
        }) as any;
        const editor = this.svc(LearningBriefingEditorService);
        if (args.dryRun === true) return editor.preview(who, text);
        const mode = str(args, 'mode') as any;
        if (mode !== 'draft') requirePersonDecision(name);
        return editor.save(who, {
          ...text,
          changeSummary: need(args, 'changeSummary'),
          mode,
          rolloutPercent: typeof args.rolloutPercent === 'number' ? args.rolloutPercent : undefined,
        });
      }
      case 'test_ai_briefing_version':
        return this.svc(LearningBriefingEditorService).test(who, need(args, 'versionId'), {
          limit: typeof args.limit === 'number' ? args.limit : undefined,
          budgetUsd: Number(args.budgetUsd),
          estimateOnly: args.estimateOnly === true,
        });
      case 'go_live_ai_briefing_version':
        return this.svc(LearningBriefingEditorService).goLive(
          who,
          need(args, 'versionId'),
          typeof args.percent === 'number' ? args.percent : 100,
        );
      case 'propose_briefing_edit':
        return candidates.proposeBriefingEdit(who, {
          target: str(args, 'target') === 'handbook' ? 'handbook' : 'briefing',
          topic: str(args, 'topic') ?? null,
          title: str(args, 'title') ?? null,
          before: String(args.before ?? ''),
          after: String(args.after ?? ''),
          reason: need(args, 'reason'),
        });
      case 'rollback_agent_version':
        return versions.rollback(
          who,
          need(args, 'versionId'),
          str(args, 'reason') ?? null,
        );
      case 'set_agent_version_rollout':
        return versions.setRollout(who, Number(args.percent));
      case 'promote_agent_version':
        return versions.promoteShadow(
          who,
          need(args, 'versionId'),
          typeof args.percent === 'number' ? args.percent : 100,
        );
      case 'map_legacy_rule_reviews':
        return this.svc(LearningLegacyService).mapReviews(who, {
          dryRun: args.dryRun !== false,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      default:
        throw new BadRequestException('Unknown AI training tool');
    }
  }
}
