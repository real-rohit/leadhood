import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { MoveChooserRewardsService } from '../learning/bandit/move-chooser-rewards.service.js';
import { MoveChooserService } from '../learning/bandit/move-chooser.service.js';
import type { MoveChooserActor } from '../learning/bandit/move-chooser.types.js';
import { currentMcpCallContext } from './mcp-call-context.js';
import { MCP_MOVE_CHOOSER_TOOLS } from './mcp-move-chooser.tools.js';
import {
  isAiCaller,
  requireConfirm,
  requirePersonDecision,
  type McpActor,
} from './mcp-tool.util.js';

const NAMES = new Set(MCP_MOVE_CHOOSER_TOOLS.map((t) => t.name));
const PERSON_ONLY = new Set([
  'update_move_chooser_settings',
  'group_move_alternatives',
  'update_move_alternatives',
  'resume_move_alternative',
  'promote_move_alternative',
]);
const str = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'string' && a[k].trim() ? a[k].trim() : undefined;
const num = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'number' && Number.isFinite(a[k]) ? a[k] : undefined;
const bool = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'boolean' ? a[k] : undefined;
const ids = (a: Record<string, unknown>, k: string) =>
  Array.isArray(a[k])
    ? (a[k] as unknown[]).filter((x): x is string => typeof x === 'string')
    : undefined;
const need = (a: Record<string, unknown>, k: string) => {
  const v = str(a, k);
  if (!v) throw new BadRequestException(`${k} is required`);
  return v;
};

/** Move chooser over MCP. Services reached through ModuleRef (strict: false). */
@Injectable()
export class McpMoveChooserExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  static actorOf(actor: McpActor, ai: boolean): MoveChooserActor {
    return {
      organizationId: actor.organizationId,
      userId: actor.userId ?? null,
      role: actor.role,
      kind: ai ? 'ai' : actor.role === 'owner' ? 'owner' : 'staff',
      via: 'mcp',
    };
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (PERSON_ONLY.has(name)) requirePersonDecision(name);
    const ctx = currentMcpCallContext();
    const personTapped = !!(ctx?.approvedHoldId || ctx?.humanActionBy);
    const who = McpMoveChooserExecutor.actorOf(
      actor,
      isAiCaller() && !personTapped,
    );
    const org = actor.organizationId;
    const chooser = this.moduleRef.get(MoveChooserService, { strict: false });
    switch (name) {
      case 'get_move_chooser_settings':
        return chooser.settings.get(org);
      case 'update_move_chooser_settings':
        return chooser.settings.update(
          who,
          definedOnly({
            enabled: bool(args, 'enabled'),
            explorationCapPercent: num(args, 'explorationCapPercent'),
            halfLifeDays: num(args, 'halfLifeDays'),
            minPerArm: num(args, 'minPerArm'),
            pauseAfterHarms: num(args, 'pauseAfterHarms'),
            fastWindowHours: num(args, 'fastWindowHours'),
            slowWindowDays: num(args, 'slowWindowDays'),
          }),
        );
      case 'list_move_alternatives': {
        const status = str(args, 'status');
        return chooser.listGroups(org, status ? [status] : undefined);
      }
      case 'group_move_alternatives':
        return chooser.createGroup(who, {
          name: need(args, 'name'),
          note: str(args, 'note') ?? null,
          itemIds: ids(args, 'itemIds') ?? [],
          defaultItemId: str(args, 'defaultItemId') ?? null,
        });
      case 'update_move_alternatives':
        return chooser.updateGroup(
          who,
          need(args, 'groupId'),
          definedOnly({
            name: str(args, 'name'),
            note: str(args, 'note'),
            addItemIds: ids(args, 'addItemIds'),
            removeItemIds: ids(args, 'removeItemIds'),
            defaultItemId: str(args, 'defaultItemId'),
            archive: bool(args, 'archive'),
          }),
        );
      case 'get_move_chooser_report':
        return chooser.report(org, str(args, 'groupId') ?? null);
      case 'resume_move_alternative':
        return chooser.resumeArm(
          who,
          need(args, 'groupId'),
          need(args, 'itemId'),
        );
      case 'promote_move_alternative':
        requireConfirm(args, name);
        return chooser.promote(
          who,
          need(args, 'groupId'),
          need(args, 'winnerItemId'),
          str(args, 'reason') ?? null,
        );
      case 'recompute_move_chooser_results':
        return this.moduleRef
          .get(MoveChooserRewardsService, { strict: false })
          .runNow(who);
    }
    throw new BadRequestException('Unknown tool');
  }
}
