import { BadRequestException, Injectable } from '@nestjs/common';
import { MorningEmService } from '../morning-em/morning-em.service.js';
import { MCP_MORNING_EM_TOOLS } from './mcp-morning-em.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_MORNING_EM_TOOLS.map((t) => t.name));
const SETTING_KEYS = [
  'enabled',
  'userIds',
  'minCalls',
  'warnings',
  'minVisits',
  'lateTasksPerDay',
  'officeStart',
  'officeEnd',
  'steps',
  'questions',
  'training',
  'planQuestions',
  'leadProblems',
  'coachRules',
  'scoreWeights',
  'connectedGoal',
  'longCallGoal',
  'reportGroupId',
  'reportTime',
  'members',
] as const;

/** Morning EM over MCP: same service and role rules as the app. */
/** Setup fields that are text; every other field is a number, a switch, a list or an object. */
const TEXT_KEYS = new Set([
  'officeStart',
  'officeEnd',
  'reportTime',
  'reportGroupId',
  'coachRules',
]);

/**
 * Some AI clients send a list, an object, a number or a switch as text (an old copy of the tool's
 * schema, or a client that writes every argument as a string). Read it back; anything that is not
 * JSON goes on as sent and the setup check refuses it.
 */
function fromText(key: string, value: unknown): unknown {
  if (typeof value !== 'string' || TEXT_KEYS.has(key)) return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

@Injectable()
export class McpMorningEmExecutor {
  constructor(private readonly em: MorningEmService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const viewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
    };
    switch (name) {
      case 'get_morning_em_settings':
        return this.em.getSettings(viewer);
      case 'update_morning_em_settings': {
        const patch: Record<string, unknown> = {};
        for (const key of SETTING_KEYS)
          if (args[key] !== undefined) patch[key] = fromText(key, args[key]);
        return this.em.updateSettings(viewer, patch);
      }
      case 'skip_morning_em':
        if (typeof args.userId !== 'string' || !args.userId)
          throw new BadRequestException('userId is required');
        return this.em.skipToday(viewer, args.userId);
      case 'list_morning_em':
        return this.em.list(
          viewer,
          typeof args.day === 'string' ? args.day : undefined,
        );
      case 'get_my_morning_em': {
        const today = await this.em.today(viewer);
        if (!today.enabled) return today;
        return { ...today, recordings: await this.em.prep(viewer) };
      }
      case 'answer_morning_em':
        if (
          typeof args.key !== 'string' ||
          typeof args.answer !== 'string' ||
          !args.answer.trim()
        )
          throw new BadRequestException('key and answer are required');
        return this.em.answer(viewer, {
          key: args.key,
          question: typeof args.question === 'string' ? args.question : '',
          answer: args.answer,
        });
      case 'complete_morning_em': {
        const n = (v: unknown) =>
          Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0;
        return this.em.complete(viewer, {
          calls: n(args.calls),
          tasks: n(args.tasks),
          visits: n(args.visits),
        });
      }
      default:
        return undefined;
    }
  }
}
