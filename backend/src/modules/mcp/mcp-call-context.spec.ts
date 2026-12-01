import { ForbiddenException } from '@nestjs/common';
import {
  ACTOR_KINDS,
  AI_ACTOR_KINDS,
  type ActorKind,
} from '../ai-employees/contracts.js';
import {
  actorChannelFor,
  confirmSatisfied,
  currentMcpCallContext,
  mcpCallContextFor,
  pendingApprovalMarkers,
  runWithMcpCallContext,
  withApprovedHold,
  withHumanAction,
} from './mcp-call-context.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const actor = (kind: ActorKind, extra: Partial<McpActor> = {}): McpActor => ({
  organizationId: 'org',
  userId: 'u1',
  role: 'owner',
  scopes: ['*'],
  apiKeyId: '',
  kind,
  ...(kind === 'ai_employee'
    ? {
        employee: {
          id: 'e1',
          runId: 'r1',
          stepNo: 1,
          depth: 0,
          profile: 'trusted' as const,
        },
      }
    : {}),
  ...extra,
});

/** Runs requireConfirm the way McpExecutorService.call() does: inside the call's context. */
const confirmInCall = (
  a: McpActor,
  args: Record<string, unknown>,
  tool = 'delete_lead',
) =>
  runWithMcpCallContext(mcpCallContextFor(a, tool), () =>
    requireConfirm(args, tool),
  );

describe('requireConfirm by actor kind (AI Employees v2 plan §4)', () => {
  it.each(AI_ACTOR_KINDS as ActorKind[])(
    '%s: confirm: true from the AI does not approve',
    (kind) => {
      expect(() => confirmInCall(actor(kind), { confirm: true })).toThrow(
        ForbiddenException,
      );
      expect(() => confirmInCall(actor(kind), { confirm: true })).toThrow(
        /needs a person to approve/,
      );
    },
  );

  it.each(['human', 'super_admin', 'mcp_key'] as ActorKind[])(
    '%s: confirm: true approves, as today',
    (kind) => {
      expect(() => confirmInCall(actor(kind), { confirm: true })).not.toThrow();
      expect(() => confirmInCall(actor(kind), {})).toThrow(
        /requires confirm=true/,
      );
    },
  );

  it('system: no confirm needed', () => {
    expect(() => confirmInCall(actor('system'), {})).not.toThrow();
  });

  it('covers every actor kind', () => {
    const decided = new Set<ActorKind>([
      ...AI_ACTOR_KINDS,
      'human',
      'super_admin',
      'mcp_key',
      'system',
    ]);
    expect(ACTOR_KINDS.filter((k) => !decided.has(k))).toEqual([]);
  });

  it.each(AI_ACTOR_KINDS as ActorKind[])(
    '%s: an approved hold marker approves',
    (kind) => {
      withApprovedHold('hold-1', () => {
        expect(() => confirmInCall(actor(kind), {})).not.toThrow();
      });
    },
  );

  it.each(AI_ACTOR_KINDS as ActorKind[])(
    "%s: the member's own tap approves, only for that member",
    (kind) => {
      withHumanAction('u1', () => {
        expect(() => confirmInCall(actor(kind), {})).not.toThrow();
        // A tap by u1 never approves a call made as someone else.
        expect(() =>
          confirmInCall(actor(kind, { userId: 'u2' }), { confirm: true }),
        ).toThrow(ForbiddenException);
      });
    },
  );

  it('an unstamped caller with an AI client type is treated as that AI kind', () => {
    const legacy = {
      ...actor('mcp_key'),
      kind: undefined,
      clientType: 'webmcp',
    } as McpActor;
    expect(() => confirmInCall(legacy, { confirm: true })).toThrow(
      ForbiddenException,
    );
    const unknownKey = {
      ...actor('mcp_key'),
      kind: undefined,
      clientType: 'claude',
    } as McpActor;
    expect(() => confirmInCall(unknownKey, { confirm: true })).not.toThrow();
  });

  it('outside a call context keeps the old rule (executors used directly)', () => {
    expect(currentMcpCallContext()).toBeNull();
    expect(() => requireConfirm({ confirm: true }, 'x')).not.toThrow();
    expect(() => requireConfirm({}, 'x')).toThrow(ForbiddenException);
  });

  it('markers stay inside their wrapper and reach nested calls', async () => {
    expect(pendingApprovalMarkers()).toEqual({
      approvedHoldId: undefined,
      humanActionBy: undefined,
    });
    await withApprovedHold('h9', async () => {
      await Promise.resolve();
      const outer = mcpCallContextFor(actor('assistant'), 'go_live_apply');
      expect(outer.approvedHoldId).toBe('h9');
      await runWithMcpCallContext(outer, async () => {
        await Promise.resolve();
        const inner = mcpCallContextFor(actor('assistant'), 'update_lead');
        expect(inner.nested).toBe(true);
        expect(inner.approvedHoldId).toBe('h9');
      });
    });
    expect(pendingApprovalMarkers().approvedHoldId).toBeUndefined();
    expect(
      confirmSatisfied({}, mcpCallContextFor(actor('assistant'), 'x')),
    ).toBe(false);
  });

  it('a nested employee call carries the outer step and its tier', () => {
    const emp = actor('ai_employee');
    runWithMcpCallContext(mcpCallContextFor(emp, 'add_lead_note'), () => {
      const inner = mcpCallContextFor(emp, 'update_task');
      expect(inner.parentStep).toEqual({
        runId: 'r1',
        stepNo: 1,
        callIdx: 0,
        tier: 1,
      });
    });
  });

  it('refuses empty markers', () => {
    expect(() => withApprovedHold('', () => 1)).toThrow();
    expect(() => withHumanAction('', () => 1)).toThrow();
  });

  it('stamps rows written in an employee step with the employee and run', () => {
    expect(actorChannelFor(actor('ai_employee'))).toMatchObject({
      employeeId: 'e1',
      runId: 'r1',
      stepNo: 1,
      depth: 0,
    });
    expect(
      actorChannelFor({ ...actor('dashboard'), clientType: 'dashboard' }),
    ).toEqual({ via: 'dashboard', client: null });
    expect(
      actorChannelFor({ ...actor('webmcp'), clientType: 'webmcp' }),
    ).toEqual({ via: 'mcp', client: 'Browser AI' });
  });
});
