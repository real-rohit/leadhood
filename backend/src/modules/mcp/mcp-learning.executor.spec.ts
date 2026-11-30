import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { MCP_LEARNING_TOOLS } from './mcp-learning.tools.js';
import { McpLearningExecutor } from './mcp-learning.executor.js';
import {
  mcpCallContextFor,
  runWithMcpCallContext,
  withHumanAction,
} from './mcp-call-context.js';
import { LearningCandidatesService } from '../learning/learning-candidates.service.js';
import { LearningVersionsService } from '../learning/learning-versions.service.js';
import { TOOL_TIERS } from '../ai-employees/policy/tool-tiers.js';

const OWNER = {
  organizationId: 'org',
  userId: 'u1',
  role: 'owner',
  scopes: ['*'],
  apiKeyId: 'k',
};

function executor() {
  const calls: Array<{ fn: string; actor: any; args: any[] }> = [];
  const fake =
    (fn: string) =>
    (actor: any, ...args: any[]) => {
      calls.push({ fn, actor, args });
      return { ok: true };
    };
  const candidates = {
    approve: fake('approve'),
    teach: fake('teach'),
    reject: fake('reject'),
  };
  const versions = { rollback: fake('rollback') };
  const moduleRef = {
    get: (cls: any) =>
      cls === LearningCandidatesService
        ? candidates
        : cls === LearningVersionsService
          ? versions
          : {},
  } as any;
  return { ex: new McpLearningExecutor(moduleRef), calls };
}

describe('learning MCP tools', () => {
  it('are in the catalogue (so list_capabilities shows them) and tiered; decisions are tier 8', () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const t of MCP_LEARNING_TOOLS) {
      expect(names.has(t.name)).toBe(true);
      expect(TOOL_TIERS[t.name]).toBeDefined();
    }
    for (const n of [
      'approve_learning_candidate',
      'reject_learning_candidate',
      'rollback_agent_version',
      'resolve_learning_conflict',
    ])
      expect(TOOL_TIERS[n][0]).toBe(8);
  });

  it('an AI caller is refused on approve / reject / rollback, even with an owner key', async () => {
    const { ex, calls } = executor();
    for (const name of [
      'approve_learning_candidate',
      'reject_learning_candidate',
      'rollback_agent_version',
    ]) {
      await expect(
        runWithMcpCallContext(
          mcpCallContextFor({ ...OWNER, kind: 'webmcp' } as any, name),
          () =>
            ex.dispatch(OWNER as any, name, {
              candidateId: 'c',
              versionId: 'v',
            }),
        ),
      ).rejects.toThrow("is the owner's decision");
    }
    expect(calls).toHaveLength(0);
  });

  it('an AI may propose (teach_ai) and is passed on as kind ai', async () => {
    const { ex, calls } = executor();
    await runWithMcpCallContext(
      mcpCallContextFor({ ...OWNER, kind: 'assistant' } as any, 'teach_ai'),
      () =>
        ex.dispatch(OWNER as any, 'teach_ai', {
          inputKind: 'instruction',
          text: 'Use the name',
        }),
    );
    expect(calls[0].fn).toBe('teach');
    expect(calls[0].actor.kind).toBe('ai');
  });

  it("a person (or a recorded person's tap) decides as a person", async () => {
    const { ex, calls } = executor();
    await runWithMcpCallContext(
      mcpCallContextFor(
        { ...OWNER, kind: 'human' } as any,
        'approve_learning_candidate',
      ),
      () =>
        ex.dispatch(OWNER as any, 'approve_learning_candidate', {
          candidateId: 'c',
          rollout: 10,
        }),
    );
    expect(calls[0].actor).toMatchObject({ kind: 'owner', userId: 'u1' });
    expect(calls[0].args[1]).toMatchObject({ rollout: 10 });
    await withHumanAction('u1', () =>
      runWithMcpCallContext(
        mcpCallContextFor(
          { ...OWNER, kind: 'webmcp' } as any,
          'reject_learning_candidate',
        ),
        () =>
          ex.dispatch(OWNER as any, 'reject_learning_candidate', {
            candidateId: 'c',
          }),
      ),
    );
    expect(calls[1].actor.kind).toBe('owner');
  });
});
