import { CatalogKnowledgeLookupService } from './catalog-knowledge-lookup.service.js';
import { CatalogKnowledgeRefreshService } from './catalog-knowledge-refresh.service.js';
import type { ItemKind, MissGroup } from './catalog-knowledge.repository.js';
import {
  CatalogKnowledgeService,
  type CatalogKnowledgeActor,
} from './catalog-knowledge.service.js';

/**
 * Service + lookup against an in-memory repository that keeps rows per org. Proves: drafts and
 * rejected rows never reach the AI lookup (even if a query returned them), approvals are owner /
 * admin only, edits by others send approved rows back to draft, one org never sees another's rows,
 * and the refresh job drafts repeated misses once.
 */
const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const P_GREY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P_BLACK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const P_B_ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

let seq = 0;
const uuid = () => `dddddddd-dddd-4ddd-8ddd-${String(++seq).padStart(12, '0')}`;

function memRepo(opts: { leakyApprovedIndex?: boolean } = {}) {
  const rows: Record<ItemKind, any[]> = { entry: [], alias: [], fit_rule: [] };
  const audit: any[] = [];
  const productsByOrg: Record<string, any[]> = {
    [ORG_A]: [
      { id: P_GREY, name: 'Steel Grey', varietyKey: 'steelgrey' },
      { id: P_BLACK, name: 'Rajasthan Black', varietyKey: 'rajasthanblack' },
    ],
    [ORG_B]: [{ id: P_B_ORG, name: 'Other Org Stone', varietyKey: 'other' }],
  };
  const misses: Record<string, MissGroup[]> = {};
  const repo = {
    rows,
    audit,
    misses,
    list: async (org: string, kind: ItemKind, status?: string) =>
      rows[kind].filter(
        (r) => r.organizationId === org && (!status || r.status === status),
      ),
    get: async (org: string, kind: ItemKind, id: string) =>
      rows[kind].find((r) => r.organizationId === org && r.id === id) ?? null,
    insert: async (org: string, kind: ItemKind, values: any, a: any) => {
      const row = {
        id: uuid(),
        substituteProductIds: [],
        ...values,
        organizationId: org,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      rows[kind].push(row);
      audit.push({ org, kind, action: 'create', ...a });
      return row;
    },
    update: async (
      org: string,
      kind: ItemKind,
      id: string,
      patch: any,
      a: any,
    ) => {
      const row = rows[kind].find(
        (r) => r.organizationId === org && r.id === id,
      );
      if (!row) return null;
      Object.assign(row, patch, { updatedAt: new Date() });
      audit.push({ org, kind, ...a });
      return row;
    },
    remove: async (org: string, kind: ItemKind, id: string) => {
      const i = rows[kind].findIndex(
        (r) => r.organizationId === org && r.id === id,
      );
      if (i < 0) return false;
      rows[kind].splice(i, 1);
      return true;
    },
    approvedIndex: async (org: string) => ({
      entries: rows.entry.filter(
        (r) =>
          r.organizationId === org &&
          (opts.leakyApprovedIndex || r.status === 'approved'),
      ),
      aliases: rows.alias.filter(
        (r) =>
          r.organizationId === org &&
          (opts.leakyApprovedIndex || r.status === 'approved'),
      ),
    }),
    previewIndex: async (org: string) => ({
      entries: rows.entry.filter(
        (r) => r.organizationId === org && r.status !== 'rejected',
      ),
      aliases: rows.alias.filter(
        (r) => r.organizationId === org && r.status !== 'rejected',
      ),
    }),
    liveProducts: async (org: string, ids: string[]) =>
      (productsByOrg[org] || []).filter((p) => ids.includes(p.id)),
    varietyProducts: async (org: string, key: string) =>
      (productsByOrg[org] || []).filter((p) => p.varietyKey === key),
    productInOrg: async (org: string, id: string) =>
      (productsByOrg[org] || []).some((p) => p.id === id),
    category: async () => null,
    counts: async () => [],
    missGroups: async (org: string) => misses[org] || [],
    searchProducts: async () => [],
    history: async () => [],
  };
  return repo;
}

const owner: CatalogKnowledgeActor = {
  userId: 'u-owner',
  role: 'owner',
  via: 'web',
};
/** A manager with the per-member product grant (managers do not manage products by role). */
const manager: CatalogKnowledgeActor = {
  userId: 'u-mgr',
  role: 'manager',
  grantedPermissions: ['manage_products'],
  via: 'web',
};
const agent: CatalogKnowledgeActor = {
  userId: 'u-agent',
  role: 'agent',
  via: 'mcp',
};

function setup(opts: { leakyApprovedIndex?: boolean } = {}) {
  const repo = memRepo(opts);
  const service = new CatalogKnowledgeService(repo as any);
  const lookup = new CatalogKnowledgeLookupService(repo as any, service);
  const refresh = new CatalogKnowledgeRefreshService(repo as any, service);
  return { repo, service, lookup, refresh };
}

describe('catalog knowledge: approval gating', () => {
  it('a draft entry never reaches the lookup; approved does', async () => {
    const { service, lookup } = setup();
    const e = await service.createEntry(ORG_A, owner, {
      name: 'Kota',
      whatItIs: 'A blue-grey limestone',
    });
    expect(e.status).toBe('draft');
    expect((await lookup.lookup(ORG_A, 'kota stone rate')).kind).toBe('none');

    await service.review(ORG_A, owner, 'entry', e.id, 'approve');
    const r = await lookup.lookup(ORG_A, 'kota stone rate');
    expect(r.kind).toBe('not_stocked');
    expect(r.notStocked[0].parts.statement).toBe('We do not have Kota.');
    expect(r.preview).toBe('We do not have Kota.');
    expect(r.includesDrafts).toBe(false);
  });

  it('second wall: even if the index query returned drafts, the AI lookup drops them', async () => {
    const { service, lookup } = setup({ leakyApprovedIndex: true });
    await service.createEntry(ORG_A, owner, { name: 'Katni' });
    const r = await lookup.lookup(ORG_A, 'katni marble');
    expect(r.kind).toBe('none');
  });

  it('rejected rows are not in the lookup, not even in the drafts preview', async () => {
    const { service, lookup } = setup();
    const e = await service.createEntry(ORG_A, owner, { name: 'Tiles' });
    expect(
      (await lookup.lookup(ORG_A, 'tiles', { includeDrafts: true })).kind,
    ).toBe('not_stocked');
    await service.review(ORG_A, owner, 'entry', e.id, 'reject');
    expect(
      (await lookup.lookup(ORG_A, 'tiles', { includeDrafts: true })).kind,
    ).toBe('none');
  });

  it('includeDrafts is a labelled preview and does not change the AI cache', async () => {
    const { service, lookup } = setup();
    await service.createEntry(ORG_A, owner, { name: 'Thassos' });
    const preview = await lookup.lookup(ORG_A, 'thasos', {
      includeDrafts: true,
    });
    expect(preview.kind).toBe('not_stocked');
    expect(preview.includesDrafts).toBe(true);
    expect(preview.notStocked[0].standing).toBe('draft');
    expect((await lookup.lookup(ORG_A, 'thasos')).kind).toBe('none');
  });

  it('only owner / admin may approve or reject', async () => {
    const { service } = setup();
    const e = await service.createEntry(ORG_A, manager, { name: 'Makrana' });
    await expect(
      service.review(ORG_A, manager, 'entry', e.id, 'approve'),
    ).rejects.toThrow('Only the owner or an admin');
    await expect(
      service.review(ORG_A, agent, 'entry', e.id, 'approve'),
    ).rejects.toThrow();
    const admin = { ...manager, role: 'admin' };
    const ok = await service.review(ORG_A, admin, 'entry', e.id, 'approve');
    expect(ok?.status).toBe('approved');
    expect(ok?.approvedById).toBe('u-mgr');
  });

  it('an agent without manage rights cannot draft', async () => {
    const { service } = setup();
    await expect(
      service.createEntry(ORG_A, agent, { name: 'Kota' }),
    ).rejects.toThrow('cannot change');
  });

  it('an edit by a non-approver sends an approved row back to draft (and out of the lookup)', async () => {
    const { service, lookup } = setup();
    const e = await service.createEntry(ORG_A, owner, { name: 'Kota' });
    await service.review(ORG_A, owner, 'entry', e.id, 'approve');
    expect((await lookup.lookup(ORG_A, 'kota')).kind).toBe('not_stocked');
    const edited = await service.updateEntry(ORG_A, manager, e.id, {
      answerMode: 'can_source',
    });
    expect(edited?.status).toBe('draft');
    expect((await lookup.lookup(ORG_A, 'kota')).kind).toBe('none');
  });

  it('a substitute is offered only in the approved substitute mode, with the difference', async () => {
    const { service, lookup } = setup();
    const e = await service.createEntry(ORG_A, owner, {
      name: 'Kota',
      substituteProductIds: [P_GREY],
      difference: 'ours is a granite, harder',
    });
    await service.review(ORG_A, owner, 'entry', e.id, 'approve');
    // Default mode: do_not_have, so the suggested substitute is NOT offered.
    let r = await lookup.lookup(ORG_A, 'kota');
    expect(r.notStocked[0].parts.substitute).toBeNull();
    await service.updateEntry(ORG_A, owner, e.id, {
      answerMode: 'do_not_have_offer_substitute',
    });
    r = await lookup.lookup(ORG_A, 'kota');
    expect(r.preview).toBe(
      'We do not have Kota. The closest look we have is Steel Grey. The difference: ours is a granite, harder.',
    );
  });

  it('an alias to a not-stocked name needs the entry approved first', async () => {
    const { service, lookup } = setup();
    const e = await service.createEntry(ORG_A, owner, {
      name: 'Makrana White',
    });
    const a = await service.createAlias(ORG_A, owner, {
      alias: 'Makrana Safed',
      targetKind: 'not_stocked',
      targetEntryId: e.id,
      form: 'hinglish',
    });
    await expect(
      service.review(ORG_A, owner, 'alias', a.id, 'approve'),
    ).rejects.toThrow('Approve the not-stocked entry');
    await service.review(ORG_A, owner, 'entry', e.id, 'approve');
    await service.review(ORG_A, owner, 'alias', a.id, 'approve');
    const r = await lookup.lookup(ORG_A, 'makrana safed chahiye');
    expect(r.kind).toBe('not_stocked');
    expect(r.notStocked[0]).toMatchObject({
      name: 'Makrana White',
      matchedBy: 'alias',
      alias: 'Makrana Safed',
    });
  });

  it('alias resolution: a spelling maps to a stocked variety', async () => {
    const { service, lookup } = setup();
    const a = await service.createAlias(ORG_A, owner, {
      alias: 'Steel Gray',
      targetKind: 'variety',
      targetVarietyName: 'Steel Grey',
    });
    await service.review(ORG_A, owner, 'alias', a.id, 'approve');
    const r = await lookup.lookup(ORG_A, 'steel gray granite');
    expect(r.kind).toBe('alias');
    expect(r.aliases[0].means.productIds).toEqual([P_GREY]);
    expect(r.preview).toBeNull();
  });

  it('one meaning per name: an alias cannot reuse an entry name', async () => {
    const { service } = setup();
    await service.createEntry(ORG_A, owner, { name: 'Kota' });
    await expect(
      service.createAlias(ORG_A, owner, {
        alias: 'kota',
        targetKind: 'variety',
        targetVarietyName: 'Steel Grey',
      }),
    ).rejects.toThrow('already a not-stocked entry');
  });
});

describe('catalog knowledge: tenant isolation', () => {
  it("one org's approved entries never answer another org's customers", async () => {
    const { service, lookup } = setup();
    const e = await service.createEntry(ORG_A, owner, { name: 'Kota' });
    await service.review(ORG_A, owner, 'entry', e.id, 'approve');
    expect((await lookup.lookup(ORG_A, 'kota')).kind).toBe('not_stocked');
    expect((await lookup.lookup(ORG_B, 'kota')).kind).toBe('none');
    expect((await service.list(ORG_B, owner)).entries).toHaveLength(0);
  });

  it('cannot approve, edit or delete another org row by id', async () => {
    const { service } = setup();
    const e = await service.createEntry(ORG_A, owner, { name: 'Kota' });
    await expect(
      service.review(ORG_B, owner, 'entry', e.id, 'approve'),
    ).rejects.toThrow('not found');
    await expect(
      service.updateEntry(ORG_B, owner, e.id, { name: 'X' }),
    ).rejects.toThrow('not found');
    await expect(service.remove(ORG_B, owner, 'entry', e.id)).rejects.toThrow(
      'not found',
    );
  });

  it("a substitute must be the org's own live product", async () => {
    const { service } = setup();
    await expect(
      service.createEntry(ORG_A, owner, {
        name: 'Kota',
        substituteProductIds: [P_B_ORG],
      }),
    ).rejects.toThrow('live product of this business');
  });
});

describe('catalog knowledge: refresh job', () => {
  it('drafts repeated misses once, skips known and rejected names and one-off asks', async () => {
    const { repo, service, refresh } = setup();
    const rejected = await service.createEntry(ORG_A, owner, {
      name: 'Bluetooth',
    });
    await service.review(ORG_A, owner, 'entry', rejected.id, 'reject');
    const g = (name: string, asks: number, customers: number): MissGroup => ({
      nameKey: name.toLowerCase(),
      name,
      asks,
      customers,
      lastAsked: '2026-11-23T00:00:00.000Z',
      queries: [name],
    });
    repo.misses[ORG_A] = [
      g('Makrana', 10, 10),
      g('Kotta', 3, 1), // 3 asks
      g('Bluetooth', 4, 3), // rejected before
      g('Charkal', 1, 1), // one-off
    ];
    const jobActor: CatalogKnowledgeActor = {
      userId: null,
      role: 'system',
      via: 'job',
    };
    const r1 = await refresh.draftFromMisses(ORG_A, jobActor);
    expect(r1.created.map((c) => c.name)).toEqual(['Makrana', 'Kotta']);
    expect(r1.alreadyKnown).toBe(1);
    expect(r1.belowThreshold).toBe(1);
    const made = repo.rows.entry.find((x) => x.name === 'Makrana');
    expect(made).toMatchObject({ status: 'draft', source: 'learned' });
    expect(made.evidence).toMatchObject({ asks: 10, customers: 10 });
    const r2 = await refresh.draftFromMisses(ORG_A, jobActor);
    expect(r2.created).toHaveLength(0);
    // Nothing for the other org.
    expect(repo.rows.entry.every((x) => x.organizationId === ORG_A)).toBe(true);
  });
});
