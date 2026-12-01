import { McpAiEvalExecutor } from './mcp-ai-eval.executor.js';
import { MCP_AI_EVAL_TOOLS } from './mcp-ai-eval.tools.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';

const actor = {
  organizationId: 'org-a',
  userId: 'u1',
  role: 'owner',
  scopes: ['*'],
  apiKeyId: 'k',
};

function evalsMock() {
  return {
    overview: jest.fn(() => ({ canRun: true })),
    estimate: jest.fn(() => ({ totalUsd: 1 })),
    start: jest.fn(async () => ({ id: 'run-1' })),
    list: jest.fn(async () => []),
    get: jest.fn(async () => ({ id: 'run-1' })),
    cancel: jest.fn(async () => ({ id: 'run-1', status: 'cancelling' })),
  };
}

describe('MCP AI test results tools', () => {
  it('are in the catalogue with read / write scopes', () => {
    for (const t of MCP_AI_EVAL_TOOLS)
      expect(MCP_TOOLS.find((x) => x.name === t.name)?.scope).toBe(t.scope);
    expect(
      MCP_AI_EVAL_TOOLS.find((t) => t.name === 'start_ai_eval_run')?.scope,
    ).toBe('ai.write');
    expect(
      MCP_AI_EVAL_TOOLS.find((t) => t.name === 'list_ai_eval_runs')?.scope,
    ).toBe('ai.read');
  });

  it('start needs confirm=true and passes the caller org and role', async () => {
    const evals = evalsMock();
    const ex = new McpAiEvalExecutor(evals as any, {} as any);
    await expect(
      ex.dispatch(actor, 'start_ai_eval_run', { limit: 5 }),
    ).rejects.toThrow('confirm');
    await ex.dispatch(actor, 'start_ai_eval_run', {
      limit: 5,
      repeats: 3,
      patterns: ['repeat_reply'],
      confirm: true,
    });
    expect(evals.start).toHaveBeenCalledWith(
      'org-a',
      { userId: 'u1', role: 'owner', via: 'mcp' },
      expect.objectContaining({
        limit: 5,
        repeats: 3,
        patterns: ['repeat_reply'],
      }),
    );
  });

  it('reads are scoped to the caller org', async () => {
    const evals = evalsMock();
    const ex = new McpAiEvalExecutor(evals as any, {} as any);
    await ex.dispatch(actor, 'get_ai_eval_run', {
      id: 'run-1',
      pattern: 'repeat_reply',
    });
    expect(evals.get).toHaveBeenCalledWith('org-a', 'run-1', {
      pattern: 'repeat_reply',
      includeResults: true,
    });
    await ex.dispatch(actor, 'list_ai_eval_runs', {});
    expect(evals.list).toHaveBeenCalledWith('org-a', undefined);
    await expect(ex.dispatch(actor, 'get_ai_eval_run', {})).rejects.toThrow(
      'id is required',
    );
  });

  it('product search test tools go to the discovery service, scoped to the caller org', async () => {
    const discovery = {
      overview: jest.fn(() => ({ canRun: true })),
      estimate: jest.fn(() => ({ totalUsd: 0.2 })),
      start: jest.fn(async () => ({ id: 'run-d' })),
      list: jest.fn(async () => []),
      get: jest.fn(async () => ({ id: 'run-d' })),
      cancel: jest.fn(async () => ({ id: 'run-d', status: 'cancelling' })),
    };
    const evals = evalsMock();
    const ex = new McpAiEvalExecutor(evals as any, discovery as any);
    for (const name of [
      'get_product_search_test_overview',
      'estimate_product_search_test_run',
      'start_product_search_test_run',
      'list_product_search_test_runs',
      'get_product_search_test_run',
      'cancel_product_search_test_run',
    ]) {
      expect(ex.handles(name)).toBe(true);
      expect(MCP_TOOLS.find((t) => t.name === name)).toBeTruthy();
    }
    await expect(
      ex.dispatch(actor, 'start_product_search_test_run', { limit: 5 }),
    ).rejects.toThrow();
    expect(discovery.start).not.toHaveBeenCalled();
    await ex.dispatch(actor, 'start_product_search_test_run', {
      limit: 5,
      families: ['photo'],
      confirm: true,
    });
    expect(discovery.start).toHaveBeenCalledWith(
      'org-a',
      { userId: 'u1', role: 'owner', via: 'mcp' },
      expect.objectContaining({ limit: 5, families: ['photo'] }),
    );
    await ex.dispatch(actor, 'get_product_search_test_run', {
      id: 'run-d',
      onlyFailed: true,
    });
    expect(discovery.get).toHaveBeenCalledWith('org-a', 'run-d', {
      family: undefined,
      onlyFailed: true,
      includeResults: true,
    });
    await ex.dispatch(actor, 'list_product_search_test_runs', {});
    expect(discovery.list).toHaveBeenCalledWith('org-a', undefined);
    expect(evals.list).not.toHaveBeenCalled();
    expect(
      MCP_AI_EVAL_TOOLS.find((t) => t.name === 'start_product_search_test_run')
        ?.scope,
    ).toBe('ai.write');
  });
});
