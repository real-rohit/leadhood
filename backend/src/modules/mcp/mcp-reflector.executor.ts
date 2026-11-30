import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { SimService } from '../ai-eval/sim/sim.service.js';
import { BriefingTunerService } from '../learning/reflector/briefing-tuner.service.js';
import { ReflectorService } from '../learning/reflector/reflector.service.js';
import type { ReflectorActor } from '../learning/reflector/reflector-settings.service.js';
import { currentMcpCallContext } from './mcp-call-context.js';
import { MCP_REFLECTOR_TOOLS } from './mcp-reflector.tools.js';
import {
  isAiCaller,
  requireConfirm,
  requirePersonDecision,
  type McpActor,
} from './mcp-tool.util.js';

const NAMES = new Set(MCP_REFLECTOR_TOOLS.map((t) => t.name));
const str = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'string' && a[k].trim() ? a[k].trim() : undefined;
const num = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'number' && Number.isFinite(a[k]) ? a[k] : undefined;
const bool = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'boolean' ? a[k] : undefined;
const need = (a: Record<string, unknown>, k: string) => {
  const v = str(a, k);
  if (!v) throw new BadRequestException(`${k} is required`);
  return v;
};

/** A list of names, or undefined when not sent. */
const strList = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;

/**
 * Reflector, lesson tests and simulated customers over MCP. Services reached through ModuleRef
 * (strict: false) so McpModule does not import the learning / sim modules.
 */
@Injectable()
export class McpReflectorExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private svc<T>(cls: new (...args: any[]) => T): T {
    return this.moduleRef.get(cls, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  static actorOf(actor: McpActor, ai: boolean): ReflectorActor {
    return {
      organizationId: actor.organizationId,
      userId: actor.userId ?? null,
      role: actor.role,
      kind: ai ? 'ai' : actor.role === 'owner' ? 'owner' : 'staff',
      via: 'mcp',
    };
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (name === 'update_reflector_settings') requirePersonDecision(name);
    const ctx = currentMcpCallContext();
    const personTapped = !!(ctx?.approvedHoldId || ctx?.humanActionBy);
    const who = McpReflectorExecutor.actorOf(
      actor,
      isAiCaller() && !personTapped,
    );
    const org = actor.organizationId;
    const reflector = this.svc(ReflectorService);
    const sim = this.svc(SimService);
    const simActor = {
      userId: actor.userId ?? null,
      role: actor.role,
      via: 'mcp' as const,
    };
    switch (name) {
      case 'get_reflector_settings':
        return reflector.settings.get(org);
      case 'update_reflector_settings':
        return reflector.settings.update(
          who,
          definedOnly({
            enabled: bool(args, 'enabled'),
            dayOfWeek: num(args, 'dayOfWeek'),
            hour: num(args, 'hour'),
            minSample: num(args, 'minSample'),
            minPerOutcome: num(args, 'minPerOutcome'),
            lookbackDays: num(args, 'lookbackDays'),
            autoRegression: bool(args, 'autoRegression'),
            regressionScenarioLimit: num(args, 'regressionScenarioLimit'),
            regressionRepeats: num(args, 'regressionRepeats'),
            regressionBudgetUsd: num(args, 'regressionBudgetUsd'),
            hardLimitMode: (str(args, 'hardLimitMode') === 'strict'
              ? 'strict'
              : str(args, 'hardLimitMode') === 'added'
                ? 'added'
                : undefined) as any,
            briefingRunEnabled: bool(args, 'briefingRunEnabled'),
            progressStages: strList(args.progressStages),
            notBuyerLabels: strList(args.notBuyerLabels),
          }),
        );
      case 'run_reflector_dry_run': {
        const seg = (
          args.segment && typeof args.segment === 'object' ? args.segment : {}
        ) as Record<string, unknown>;
        return reflector.run(who, {
          dryRun: true,
          segment: {
            customerType: str(seg, 'customerType'),
            productFamily: str(seg, 'productFamily'),
            sourceGroup: str(seg, 'sourceGroup'),
          },
        });
      }
      case 'list_reflector_reports':
        return reflector.listRuns(org, {
          kind: str(args, 'kind') === 'briefing' ? 'briefing' : 'reflector',
          limit: num(args, 'limit'),
        });
      case 'get_reflector_report':
        return reflector.getRun(org, need(args, 'id'));
      case 'get_lesson_test_results': {
        const lessonId = str(args, 'lessonId');
        if (lessonId) return reflector.getLesson(org, lessonId);
        const candidateId = need(args, 'candidateId');
        const byCandidate = await reflector.lessonTestsForCandidates(org, [
          candidateId,
        ]);
        return (
          byCandidate[candidateId] ?? {
            candidateId,
            lessonTests: null,
            note: 'This candidate did not come from the reflector.',
          }
        );
      }
      case 'list_lessons_under_test':
        return reflector.listLessons(org, {
          status: Array.isArray(args.status)
            ? args.status.filter((s): s is string => typeof s === 'string')
            : undefined,
          kind: str(args, 'kind'),
          limit: num(args, 'limit'),
        });
      case 'start_lesson_regression_probe':
        requireConfirm(args, name);
        return reflector.startRegression(who, need(args, 'lessonId'), {
          limit: num(args, 'limit'),
          repeats: num(args, 'repeats'),
        });
      case 'run_briefing_improvement':
        requireConfirm(args, name);
        return this.svc(BriefingTunerService).run(who, {
          dryRun: bool(args, 'dryRun') !== false,
        });
      case 'list_sim_personas':
        return sim.personas();
      case 'estimate_sim_persona_run':
        return sim.estimate(
          need(args, 'persona'),
          str(args, 'replyPath') || 'brain_v3',
        );
      case 'run_sim_persona':
        requireConfirm(args, name);
        return sim.start(org, simActor, {
          persona: need(args, 'persona'),
          replyPath: str(args, 'replyPath'),
          maxTurns: num(args, 'maxTurns'),
        });
      case 'list_sim_runs':
        return sim.list(org, {
          persona: str(args, 'persona'),
          limit: num(args, 'limit'),
        });
      case 'get_sim_run':
        return sim.get(org, need(args, 'id'));
    }
    throw new BadRequestException('Unknown tool');
  }
}
