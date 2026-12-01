import { CatalogKnowledgeService } from '../products/catalog-knowledge/catalog-knowledge.service.js';
import { McpCatalogKnowledgeExecutor } from './mcp-catalog-knowledge.executor.js';
import { MCP_CATALOG_KNOWLEDGE_TOOLS } from './mcp-catalog-knowledge.tools.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { TOOL_TIERS } from '../ai-employees/policy/tool-tiers.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const ID = '33333333-3333-4333-8333-333333333333';
const actor = (role: string) => ({
  organizationId: ORG,
  userId: 'u1',
  role,
  scopes: ['*'],
  apiKeyId: 'k',
});

function mocks() {
  const real = new CatalogKnowledgeService({} as any);
  const knowledge = {
    assertCanRead: jest.fn(),
    assertCanApprove: jest.fn((a: any) => real.assertCanApprove(a)),
    list: jest.fn(async () => ({ entries: [] })),
    summary: jest.fn(async () => ({
      drafts: 0,
      knownNameKeys: { kota: 'draft' },
    })),
    createEntry: jest.fn(async () => ({ id: ID })),
    updateEntry: jest.fn(async () => ({ id: ID })),
    createAlias: jest.fn(async () => ({ id: ID })),
    updateAlias: jest.fn(async () => ({ id: ID })),
    createFitRule: jest.fn(async () => ({ id: ID })),
    updateFitRule: jest.fn(async () => ({ id: ID })),
    review: jest.fn(async () => ({ id: ID, status: 'approved' })),
    remove: jest.fn(async () => ({ deleted: true })),
  };
  const lookup = { lookup: jest.fn(async () => ({ kind: 'none' })) };
  const refresh = { draftFromMisses: jest.fn(async () => ({ created: [] })) };
  return {
    knowledge,
    lookup,
    refresh,
    ex: new McpCatalogKnowledgeExecutor(
      knowledge as any,
      lookup as any,
      refresh as any,
    ),
  };
}

describe('MCP catalog knowledge tools', () => {
  it('are in the catalogue and tiered for AI employees', () => {
    for (const t of MCP_CATALOG_KNOWLEDGE_TOOLS) {
      expect(MCP_TOOLS.find((x) => x.name === t.name)?.scope).toBe(t.scope);
      expect(TOOL_TIERS[t.name]).toBeDefined();
    }
  });

  it('every tool is handled', async () => {
    const { ex } = mocks();
    for (const t of MCP_CATALOG_KNOWLEDGE_TOOLS)
      expect(ex.handles(t.name)).toBe(true);
    expect(ex.handles('get_product')).toBe(false);
  });

  it('review is owner / admin only and needs confirm', async () => {
    const { ex, knowledge } = mocks();
    const args = { kind: 'entry', id: ID, decision: 'approve' };
    await expect(
      ex.dispatch(actor('manager'), 'review_catalog_knowledge', {
        ...args,
        confirm: true,
      }),
    ).rejects.toThrow('Only the owner or an admin');
    await expect(
      ex.dispatch(actor('owner'), 'review_catalog_knowledge', args),
    ).rejects.toThrow();
    await ex.dispatch(actor('owner'), 'review_catalog_knowledge', {
      ...args,
      confirm: true,
    });
    expect(knowledge.review).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({ via: 'mcp', role: 'owner' }),
      'entry',
      ID,
      'approve',
    );
  });

  it('save without id creates, with id updates only the sent fields', async () => {
    const { ex, knowledge } = mocks();
    await ex.dispatch(actor('owner'), 'save_catalog_knowledge_entry', {
      name: 'Kota',
    });
    expect(knowledge.createEntry).toHaveBeenCalledWith(ORG, expect.anything(), {
      name: 'Kota',
    });
    await ex.dispatch(actor('owner'), 'save_catalog_knowledge_entry', {
      id: ID,
      difference: 'x',
    });
    expect(knowledge.updateEntry).toHaveBeenCalledWith(
      ORG,
      expect.anything(),
      ID,
      { difference: 'x' },
    );
  });

  it('the phrase test uses approved rows unless drafts are asked for', async () => {
    const { ex, lookup } = mocks();
    await ex.dispatch(actor('agent'), 'test_catalog_knowledge_phrase', {
      phrase: 'kota',
    });
    expect(lookup.lookup).toHaveBeenCalledWith(ORG, 'kota', {
      includeDrafts: false,
    });
  });

  it('delete needs confirm', async () => {
    const { ex, knowledge } = mocks();
    await expect(
      ex.dispatch(actor('owner'), 'delete_catalog_knowledge_item', {
        kind: 'alias',
        id: ID,
      }),
    ).rejects.toThrow();
    await ex.dispatch(actor('owner'), 'delete_catalog_knowledge_item', {
      kind: 'alias',
      id: ID,
      confirm: true,
    });
    expect(knowledge.remove).toHaveBeenCalled();
  });
});
