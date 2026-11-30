import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants.js';
import { DEFAULT_TASK_ENGINE_SETTINGS } from './task-engine-settings.service.js';
import { canAccess } from './utils/access.util.js';
import { TE_ACCESS_KEY } from './task-engine-access.guard.js';
import { TaskEngineController } from './task-engine.controller.js';
import { MCP_TASK_ENGINE_TOOLS } from '../mcp/mcp-task-engine.tools.js';
import { MCP_TE_ACCESS } from '../mcp/mcp-task-engine.executor.js';
import { PERMISSIONS_KEY } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import {
  TASK_ENGINE_ACCESS_AREAS,
  type TaskEngineAccessArea,
} from '../../core/database/schema/task_engine.js';

const access = DEFAULT_TASK_ENGINE_SETTINGS.access;
const PC = 'pc-user';
const can = (area: TaskEngineAccessArea, role: string, userId = 'u1') =>
  canAccess(access, area, { userId, role, pcUserIds: [PC] });

describe('Permissions (groups plan G1): defaults = who could act before', () => {
  it('setup areas: owner and admin, as manage_operations was', () => {
    for (const area of [
      'chains',
      'groups',
      'settings',
      'forms',
      'health',
    ] as const) {
      expect([can(area, 'owner'), can(area, 'admin')]).toEqual([true, true]);
      expect([can(area, 'manager'), can(area, 'agent')]).toEqual([
        false,
        false,
      ]);
      expect(can(area, 'agent', PC)).toBe(false);
    }
  });

  it('checklists: owner / admin / PC / manager (managers before start, in the service)', () => {
    expect(can('checklists', 'admin')).toBe(true);
    expect(can('checklists', 'manager')).toBe(true);
    expect(can('checklists', 'agent', PC)).toBe(true);
    expect(can('checklists', 'agent')).toBe(false);
  });

  it('delegate and followUp: owner / admin / manager / PC, as isTaskManager || PC was', () => {
    for (const area of ['delegate', 'followUp'] as const) {
      expect(can(area, 'manager')).toBe(true);
      expect(can(area, 'agent', PC)).toBe(true);
      expect(can(area, 'agent')).toBe(false);
    }
  });

  it('reassign: owner / admin / manager, as assign_operations was', () => {
    expect(can('reassign', 'manager')).toBe(true);
    expect(can('reassign', 'agent', PC)).toBe(false);
  });

  it('the owner and platform staff always may; a named person is let in', () => {
    const none = Object.fromEntries(
      TASK_ENGINE_ACCESS_AREAS.map((a) => [a, { roles: [], userIds: [] }]),
    ) as unknown as typeof access;
    expect(
      canAccess(none, 'chains', { userId: 'x', role: 'owner', pcUserIds: [] }),
    ).toBe(true);
    expect(
      canAccess(none, 'chains', {
        userId: 'x',
        role: 'super_admin',
        pcUserIds: [],
      }),
    ).toBe(true);
    expect(
      canAccess(
        { ...none, chains: { roles: [], userIds: ['agent-1'] } },
        'chains',
        { userId: 'agent-1', role: 'agent', pcUserIds: [] },
      ),
    ).toBe(true);
    expect(
      canAccess(none, 'chains', { userId: 'x', role: 'admin', pcUserIds: [] }),
    ).toBe(false);
  });
});

/** Writes anyone with the work may do — each checks its own rule in the service. */
const DAILY_ROUTES = new Set([
  // Worker fills the task's form: task people / fill powers checked in the service.
  'submitTaskForm',
  'setKitting',
  'skipTask',
  'decideNextStep',
  // Worker questions: asker / receiver / "questions" permission checked in the service.
  'askQuestion',
  'replyQuestion',
  'closeQuestion',
  // Planners (or owner / admin / manager) are checked per step in the service.
  'planItems',
  'planOpenTasks',
  'createTeam',
  'createTeamRole',
  'updateTeamRole',
  'deleteTeamRole',
  'updateTeam',
  'deleteTeam',
  'createPlanEntry',
  'updatePlanEntry',
  'deletePlanEntry',
  'setUrgent',
  'replanTask',
  'unplanTask',
  'claimTask',
  'unclaimTask',
  // Owner / admin only, checked in the service.
  'takeOpenIntoPlanning',
  'moveBlock',
  // Ask for a piece of a block not cut yet: sends the block to its split step.
  'requestSplit',
  // Pick-up steps and a step's data from the journey: the chain's own rules in the service.
  'pickUpItem',
  'submitFill',
  'editSlip',
  'decideNotRequired',
  'blockTask',
  'holdTask',
  'releaseHeldTask',
  'raiseHelpSlip',
  'answerHelpSlip',
  'resolveHelpSlip',
  'setLanguage',
  'signCommitment',
  'remindOverdue',
  'changeDue',
  'createDelegation',
  'createDelegations',
  'updateDelegation',
  'cancelDelegation',
  // Delegation flow: doer / giver checked in the service.
  'delegationDone',
  'checkDelegation',
  'askDelegationTime',
  'decideDelegationTime',
  'delegationProgress',
  'createChecklist',
  'updateChecklist',
  'removeChecklist',
  'checklistAction',
  'checklistBulk',
  // Owner-only, checked in the missing-info service (not an owner-set area).
  'setMissingInfoRule',
  'missingInfoPreview',
  'missingInfoTasks',
]);

describe('every setup write route carries an owner permission', () => {
  const proto = TaskEngineController.prototype as unknown as Record<
    string,
    unknown
  >;
  const handlers = Object.getOwnPropertyNames(proto).filter(
    (n) =>
      n !== 'constructor' &&
      typeof proto[n] === 'function' &&
      Reflect.getMetadata(METHOD_METADATA, proto[n] as object) !== undefined,
  );

  it('no route still asks for manage_operations or assign_operations', () => {
    for (const name of handlers) {
      const perms =
        (Reflect.getMetadata(PERMISSIONS_KEY, proto[name] as object) as
          Permission[] | undefined) ?? [];
      expect([name, perms.includes(Permission.MANAGE_OPERATIONS)]).toEqual([
        name,
        false,
      ]);
      expect([name, perms.includes(Permission.ASSIGN_OPERATIONS)]).toEqual([
        name,
        false,
      ]);
    }
  });

  it('every write is either daily work or has @TeAccess', () => {
    const missing = handlers.filter((name) => {
      const method = Reflect.getMetadata(
        METHOD_METADATA,
        proto[name] as object,
      ) as RequestMethod;
      if (method === RequestMethod.GET) return false;
      const areas = Reflect.getMetadata(TE_ACCESS_KEY, proto[name] as object);
      return !areas?.length && !DAILY_ROUTES.has(name);
    });
    expect(missing).toEqual([]);
  });
});

/** MCP writes anyone with the work may do — checked in the services. */
const DAILY_TOOLS = new Set([
  'skip_factory_task',
  'block_factory_task',
  'hold_factory_task',
  'release_held_task',
  'resolve_help_slip',
  'set_task_kitting',
  'decide_next_step',
  'plan_items',
  'plan_open_tasks',
  'save_team',
  'save_team_role',
  'delete_team',
  'save_plan_entry',
  'delete_plan_entry',
  'replan_task',
  'unplan_task',
  'claim_factory_task',
  'take_open_into_planning',
  'move_block_to_step',
  'request_block_split',
  // Pick-up steps and a step's data from the journey: the chain's rules in the service.
  'pick_up_block',
  'fill_block_step',
  'edit_block_step_slip',
  'decide_not_required',
  'create_delegation',
  'change_task_due',
  'remind_overdue',
  'update_delegation',
  'cancel_delegation',
  'check_delegation',
  'decide_delegation_time',
  'save_checklist',
  'delete_checklist',
  'checklist_action',
  'raise_help_slip',
  'answer_help_slip',
  // Worker questions: asker / receiver / "questions" permission checked in the service.
  'answer_question',
  'close_question',
  'ask_question',
  // Doer side of a delegation: "only the doer" is checked in the delegation flow service.
  'mark_delegation_done',
  'ask_delegation_time',
  'add_delegation_progress',
  // Task drawer form and Planning urgent: the planner / doer rules are checked in the services.
  'submit_task_form',
  'set_task_urgent',
  'sign_commitment',
  'set_task_engine_language',
  'rewrite_task_briefs',
  'set_task_brief_language',
  'update_task_remarks',
  // Owner-only, checked in the missing-info service.
  'set_missing_info_rule',
  'create_missing_info_tasks',
  // Any member presses a button the owner showed them; the button's audience is checked.
  'press_action_button',
]);

describe('every MCP setup tool carries an owner permission', () => {
  it('each operations.write tool is daily work or mapped to an area', () => {
    const missing = MCP_TASK_ENGINE_TOOLS.filter(
      (t) =>
        t.scope === 'operations.write' &&
        !MCP_TE_ACCESS[t.name] &&
        !DAILY_TOOLS.has(t.name),
    ).map((t) => t.name);
    expect(missing).toEqual([]);
  });
});

describe('History access (docs/my-done-work-plan.md)', () => {
  it('own History: owner / admin / manager by default, workers only when given', () => {
    expect([can('history', 'owner'), can('history', 'admin'), can('history', 'manager')]).toEqual([true, true, true]);
    expect(can('history', 'agent')).toBe(false);
    expect(can('historyAll', 'manager')).toBe(false);
    expect(can('historyAll', 'admin')).toBe(true);
  });

  it('a member template can be given an area', () => {
    const given = { ...access, history: { roles: [], userIds: [], templateIds: ['tpl-fms'] } };
    const person = { userId: 'w1', role: 'agent', pcUserIds: [] as string[] };
    expect(canAccess(given, 'history', { ...person, templateId: 'tpl-fms' })).toBe(true);
    expect(canAccess(given, 'history', { ...person, templateId: 'tpl-sales' })).toBe(false);
    expect(canAccess(given, 'history', person)).toBe(false);
  });
});
