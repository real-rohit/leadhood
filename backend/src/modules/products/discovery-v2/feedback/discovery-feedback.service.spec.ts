import { ForbiddenException } from '@nestjs/common';
import { CatalogKnowledgeService } from '../../catalog-knowledge/catalog-knowledge.service.js';
import { TruthCardService } from '../../truth-card/truth-card.service.js';
import { DiscoveryV2Repository } from '../discovery-v2.repository.js';
import { DiscoveryV2Service } from '../discovery-v2.service.js';
import type {
  DiscoveryV2Input,
  DiscoveryV2Result,
  ResultLot,
} from '../discovery-v2.types.js';
import {
  DiscoveryFeedbackEngineHook,
  wrapEngine,
} from './discovery-feedback-engine.hook.js';
import {
  DiscoveryFeedbackService,
  type FeedbackActor,
} from './discovery-feedback.service.js';
import { photoVerdictPort } from './photo-verdict.port.js';
import { requestKey } from './request-key.util.js';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ORG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CONV = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const owner: FeedbackActor = {
  userId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  role: 'owner',
  via: 'web',
};
const agent: FeedbackActor = {
  userId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  role: 'agent',
  via: 'web',
};
const manager: FeedbackActor = {
  userId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  role: 'manager',
  via: 'web',
};

let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

/** In-memory stand-in for DiscoveryFeedbackRepository (rows keyed by org like the real one). */
class FakeRepo {
  settings: Record<string, any> = {};
  searches: any[] = [];
  feedback: any[] = [];
  pairs: any[] = [];
  proposals: any[] = [];
  cases: any[] = [];
  audits: any[] = [];
  live = new Set([A, B, C]);
  async orgSettings(org: string) {
    return this.settings[org] ?? {};
  }
  async saveSettings(org: string, v: any) {
    this.settings[org] = {
      ...(this.settings[org] || {}),
      discoveryFeedback: v,
    };
  }
  async insertSearch(org: string, row: any) {
    const r = { ...row, id: id(), organizationId: org, createdAt: new Date() };
    this.searches.push(r);
    return r;
  }
  async getSearch(org: string, sid: string) {
    return (
      this.searches.find((s) => s.organizationId === org && s.id === sid) ??
      null
    );
  }
  async liveProductIds(_org: string, ids: string[]) {
    return new Set(ids.filter((x) => this.live.has(x)));
  }
  async productNames(_org: string, ids: string[]) {
    return new Map(ids.map((x) => [x, `Lot ${x.slice(0, 1)}`]));
  }
  async insertFeedback(org: string, row: any) {
    const r = {
      ...row,
      id: id(),
      organizationId: org,
      createdAt: new Date(),
      undoneAt: null,
    };
    this.feedback.push(r);
    return r;
  }
  async getFeedback(org: string, fid: string) {
    return (
      this.feedback.find((f) => f.organizationId === org && f.id === fid) ??
      null
    );
  }
  async updateFeedback(org: string, fid: string, patch: any) {
    Object.assign(
      this.feedback.find((f) => f.id === fid && f.organizationId === org),
      patch,
    );
  }
  async insertPairs(org: string, rows: any[]) {
    const out = rows.map((r) => ({
      ...r,
      id: id(),
      organizationId: org,
      createdAt: new Date(),
      updatedAt: new Date(),
      approvedAt: r.approvedAt ?? null,
    }));
    this.pairs.push(...out);
    return out;
  }
  async setPairProposal(_org: string, ids: string[], pid: string) {
    for (const p of this.pairs) if (ids.includes(p.id)) p.proposalId = pid;
  }
  async setPairStatus(
    org: string,
    ids: string[],
    status: string,
    approver?: any,
  ) {
    for (const p of this.pairs)
      if (p.organizationId === org && ids.includes(p.id)) {
        p.status = status;
        if (status === 'active' && approver)
          Object.assign(p, {
            approvedBy: approver.userId,
            approvedRole: approver.role,
            approvedAt: new Date(),
          });
      }
  }
  async pairsByIds(org: string, ids: string[]) {
    return this.pairs.filter(
      (p) => p.organizationId === org && ids.includes(p.id),
    );
  }
  async pairsOfFeedback(org: string, fid: string) {
    return this.pairs.filter(
      (p) => p.organizationId === org && p.feedbackId === fid,
    );
  }
  async activePairs(org: string) {
    return this.pairs.filter(
      (p) => p.organizationId === org && p.status === 'active',
    );
  }
  async insertProposal(org: string, row: any) {
    if (
      row.dedupeKey &&
      this.proposals.some(
        (p) => p.organizationId === org && p.dedupeKey === row.dedupeKey,
      )
    )
      return null;
    const r = {
      status: 'pending',
      payload: {},
      evidence: {},
      effect: {},
      ...row,
      id: id(),
      organizationId: org,
      createdAt: new Date(),
      updatedAt: new Date(),
      decidedAt: row.decidedAt ?? null,
    };
    this.proposals.push(r);
    return r;
  }
  async getProposal(org: string, pid: string) {
    return (
      this.proposals.find((p) => p.organizationId === org && p.id === pid) ??
      null
    );
  }
  async updateProposal(org: string, pid: string, patch: any) {
    const p = this.proposals.find(
      (x) => x.organizationId === org && x.id === pid,
    );
    Object.assign(p, patch);
    return p;
  }
  async proposalsOfFeedback(org: string, fid: string) {
    return this.proposals.filter(
      (p) => p.organizationId === org && p.feedbackId === fid,
    );
  }
  async insertCase(org: string, row: any) {
    if (
      this.cases.some(
        (c) => c.organizationId === org && c.caseId === row.caseId,
      )
    )
      return null;
    const r = { ...row, id: id(), organizationId: org, exportedVersion: null };
    this.cases.push(r);
    return r;
  }
  async removeUnexportedCases(org: string, by: any) {
    this.cases = this.cases.filter(
      (c) =>
        !(
          c.organizationId === org &&
          !c.exportedVersion &&
          c.feedbackId === by.feedbackId
        ),
    );
  }
  async stepCount() {
    return 0;
  }
  async audit(org: string, a: any) {
    this.audits.push({ org, ...a });
  }
  async chatBefore() {
    return [];
  }
}

function setup(opts: { v2?: boolean; fb?: Record<string, unknown> } = {}) {
  const repo = new FakeRepo();
  repo.settings[ORG] = {
    discoveryV2: { enabled: opts.v2 ?? true },
    discoveryFeedback: opts.fb ?? {},
  };
  repo.settings[OTHER_ORG] = { discoveryV2: { enabled: true } };
  const knowledge = {
    createAlias: jest.fn(async () => ({ id: id() })),
    createEntry: jest.fn(async () => ({ id: id() })),
    review: jest.fn(async () => ({})),
    remove: jest.fn(async () => ({})),
    updateAlias: jest.fn(),
    updateEntry: jest.fn(),
  };
  const truth = {
    setValue: jest.fn(async () => ({})),
    confirm: jest.fn(async () => ({})),
    dismissReview: jest.fn(async () => ({})),
  };
  const v2repo = {
    loadLots: jest.fn(async () => [
      { productId: B, facets: { colour: 'beige' } },
    ]),
  };
  const engine = { search: jest.fn() };
  const moduleRef = {
    get: (cls: any) => {
      if (cls === CatalogKnowledgeService) return knowledge;
      if (cls === TruthCardService) return truth;
      if (cls === DiscoveryV2Repository) return v2repo;
      if (cls === DiscoveryV2Service) return engine;
      throw new Error('not found');
    },
  };
  const svc = new DiscoveryFeedbackService(
    repo as any,
    { db: {} } as any,
    moduleRef as any,
  );
  // Chat access is checked against the database; these tests are about what feedback changes.
  jest.spyOn(svc, 'assertCanSeeConversation').mockResolvedValue(undefined);
  return { repo, svc, knowledge, truth, v2repo, engine };
}

async function seedSearch(
  repo: FakeRepo,
  org = ORG,
  terms: string[] = ['Blue Dot'],
) {
  return repo.insertSearch(org, {
    conversationId: CONV,
    query: 'blue dot 18mm white',
    askedFor: 'blue dot 18mm white',
    requestKey: requestKey('blue dot 18mm white'),
    requirement: [],
    terms,
    musts: [{ key: 'colour', values: ['white'] }],
    answerType: 'fits_with_difference',
    shownIds: [A, C],
    shown: [],
    context: [{ who: 'customer', text: 'blue dot 18mm white?' }],
    step: null,
  });
}

describe('DiscoveryFeedbackService', () => {
  it('owner "wrong, it is this one": pairs active, alias approved, card mismatch proposed, test case made', async () => {
    const { repo, svc, knowledge } = setup();
    const s = await seedSearch(repo);
    const r = await svc.give(ORG, owner, {
      searchId: s.id,
      verdict: 'wrong',
      correctProductId: B,
    });
    expect(r.appliedAtOnce).toBe(true);
    const pairs = repo.pairs;
    expect(
      pairs.filter((p) => p.polarity === 'positive').map((p) => p.productId),
    ).toEqual([B]);
    expect(
      pairs
        .filter((p) => p.polarity === 'negative')
        .map((p) => p.productId)
        .sort(),
    ).toEqual([A, C].sort());
    expect(pairs.every((p) => p.status === 'active')).toBe(true);
    expect(knowledge.createAlias).toHaveBeenCalled();
    expect(knowledge.review).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({ role: 'owner' }),
      'alias',
      expect.any(String),
      'approve',
    );
    const truth = repo.proposals.find((p) => p.kind === 'truth_value');
    expect(truth?.status).toBe('pending');
    expect(truth?.payload).toMatchObject({
      productId: B,
      key: 'colour',
      value: 'white',
      current: 'beige',
    });
    expect(repo.cases).toHaveLength(1);
    expect(repo.cases[0].caseJson.expected).toMatchObject({
      kind: 'exact',
      productIds: [B],
    });
  });

  it('agent feedback waits for approval: pending pairs, D2 draft only, no test case', async () => {
    const { repo, svc, knowledge } = setup();
    const s = await seedSearch(repo);
    const r = await svc.give(ORG, agent, {
      searchId: s.id,
      verdict: 'wrong',
      correctProductId: B,
    });
    expect(r.appliedAtOnce).toBe(false);
    expect(repo.pairs.every((p) => p.status === 'pending')).toBe(true);
    expect(knowledge.createAlias).toHaveBeenCalled();
    expect(knowledge.review).not.toHaveBeenCalled();
    expect(repo.cases).toHaveLength(0);
    expect(await svc.stepPairs(ORG)).toEqual([]);
    expect(repo.proposals.filter((p) => p.kind === 'pair')[0].status).toBe(
      'pending',
    );
  });

  it('owner approval of the agent proposal activates it and makes the test case', async () => {
    const { repo, svc } = setup();
    const s = await seedSearch(repo, ORG, []);
    await svc.give(ORG, agent, {
      searchId: s.id,
      verdict: 'wrong',
      correctProductId: B,
    });
    const p = repo.proposals.find((x) => x.kind === 'pair');
    await expect(
      svc.decide(ORG, manager, p.id, { decision: 'approve' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.decide(ORG, { ...owner, via: 'job' }, p.id, { decision: 'approve' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await svc.decide(ORG, owner, p.id, { decision: 'approve' });
    expect(repo.pairs.every((x) => x.status === 'active')).toBe(true);
    expect(repo.cases).toHaveLength(1);
    expect((await svc.stepPairs(ORG)).length).toBe(3);
  });

  it('"we do not have this" makes a not-stocked draft and negative pairs', async () => {
    const { repo, svc, knowledge } = setup();
    const s = await seedSearch(repo, ORG, ['Kota']);
    await svc.give(ORG, agent, { searchId: s.id, verdict: 'not_have' });
    expect(knowledge.createEntry).toHaveBeenCalledWith(
      ORG,
      expect.anything(),
      expect.objectContaining({ name: 'Kota', answerMode: 'do_not_have' }),
      expect.anything(),
    );
    expect(repo.pairs.map((p) => p.polarity)).toEqual(['negative', 'negative']);
    expect(repo.proposals.find((p) => p.kind === 'not_stocked')?.status).toBe(
      'pending',
    );
  });

  it('"right" stores a positive pair for a shown lot only', async () => {
    const { repo, svc } = setup();
    const s = await seedSearch(repo);
    await svc.give(ORG, owner, { searchId: s.id, verdict: 'right' });
    expect(repo.pairs).toEqual([
      expect.objectContaining({
        productId: A,
        polarity: 'positive',
        status: 'active',
      }),
    ]);
    await expect(
      svc.give(ORG, owner, {
        searchId: s.id,
        verdict: 'right',
        correctProductId: B,
      }),
    ).rejects.toThrow('Pick one of the products that were shown');
  });

  it('who may give follows the setting; teaching needs a manager or above', async () => {
    const { repo, svc } = setup({ fb: { whoMayGive: 'owner_admin' } });
    const s = await seedSearch(repo);
    await expect(
      svc.give(ORG, agent, { searchId: s.id, verdict: 'right' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.teach(ORG, agent, {
        mode: 'show',
        request: 'grey stone',
        productIds: [A],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const r = await svc.teach(ORG, manager, {
      mode: 'show',
      request: 'grey stone',
      productIds: [A],
    });
    expect(r.appliedAtOnce).toBe(false);
    expect(repo.pairs[0].status).toBe('pending');
  });

  it('automatic signals are only proposals: pending, never in the correction step', async () => {
    const { repo, svc } = setup();
    const s = await seedSearch(repo);
    const p = await svc.proposeSignal(ORG, s, {
      kind: 'pair',
      signal: 'staff_sent_other',
      title: 't',
      payload: { positiveProductId: B, negativeProductIds: [A] },
      evidence: {},
      dedupeKey: `staff:${s.id}`,
    });
    expect(p?.status).toBe('pending');
    expect(repo.pairs).toHaveLength(0);
    expect(await svc.stepPairs(ORG)).toEqual([]);
    expect(
      await svc.proposeSignal(ORG, s, {
        kind: 'pair',
        signal: 'staff_sent_other',
        title: 't',
        payload: {},
        evidence: {},
        dedupeKey: `staff:${s.id}`,
      }),
    ).toBeNull();
  });

  it('tenant isolation: a search of another org is not found', async () => {
    const { repo, svc } = setup();
    const s = await seedSearch(repo, OTHER_ORG);
    await expect(
      svc.give(ORG, owner, { searchId: s.id, verdict: 'right' }),
    ).rejects.toThrow('No product search found');
    await svc.give(OTHER_ORG, owner, { searchId: s.id, verdict: 'right' });
    expect(await svc.stepPairs(ORG)).toEqual([]);
    expect((await svc.stepPairs(OTHER_ORG)).length).toBe(1);
  });

  it('setting off (engine v2 off): no feedback, no buttons', async () => {
    const { repo, svc } = setup({ v2: false });
    const s = await seedSearch(repo);
    await expect(
      svc.give(ORG, owner, { searchId: s.id, verdict: 'right' }),
    ).rejects.toThrow('Search teaching is off');
    expect((await svc.suggestions(ORG, owner, CONV)).items).toEqual([]);
  });

  it('photo searches tell the D4 photo-verdict listeners (given, then undone)', async () => {
    const { repo, svc } = setup();
    const s = await seedSearch(repo);
    s.photoRef = { storageKey: 'media/abc.jpg' };
    const seen: any[] = [];
    const off = photoVerdictPort.register((e) => {
      seen.push(e);
    });
    try {
      const r = await svc.give(ORG, owner, {
        searchId: s.id,
        verdict: 'wrong',
        correctProductId: B,
      });
      await svc.undo(ORG, owner, r.feedback.id);
    } finally {
      off();
    }
    expect(seen.map((e) => e.phase)).toEqual(['given', 'undone']);
    expect(seen[0]).toMatchObject({
      photo: { storageKey: 'media/abc.jpg' },
      verdict: 'wrong',
      correctProductId: B,
      applied: true,
    });
  });

  it('undo takes back pairs, drafts and the test case', async () => {
    const { repo, svc, knowledge } = setup();
    const s = await seedSearch(repo);
    const r = await svc.give(ORG, owner, {
      searchId: s.id,
      verdict: 'wrong',
      correctProductId: B,
    });
    await svc.undo(ORG, owner, r.feedback.id);
    expect(repo.pairs.every((p) => p.status === 'undone')).toBe(true);
    expect(repo.cases).toHaveLength(0);
    expect(knowledge.review).toHaveBeenCalledWith(
      ORG,
      expect.anything(),
      'alias',
      expect.any(String),
      'reject',
    );
    await expect(svc.undo(ORG, agent, r.feedback.id)).resolves.toMatchObject({
      already: true,
    });
  });
});

const lotOf = (pid: string): ResultLot => ({
  productId: pid,
  name: `Lot ${pid.slice(0, 1)}`,
  categoryName: null,
  attributes: {},
  price: { amount: 1, currency: null, unit: null, onRequest: false },
  stock: { inStock: true, quantity: 1, lotsOfVariety: 1 },
  verdict: 'fits',
  difference: null,
  confidence: 0.8,
  photos: [],
  videos: [],
  description: null,
  promoted: false,
});
const res = (lots: ResultLot[]): DiscoveryV2Result => ({
  engine: 'v2',
  answerType: 'exact_match',
  askedFor: 'blue dot 18mm white',
  requirement: [],
  lots,
  notStocked: [],
  blockedBy: [],
  relaxations: [],
  question: null,
  guidance: '',
  trace: {
    requirement: { constraints: [], searchText: '', askedFor: '', summary: [] },
    stockCheck: { kind: 'none', names: [] },
    filters: [],
    filteredCount: 0,
    candidates: [],
    verdicts: [],
    reranker: null,
    timingsMs: {},
    costUsd: 0,
  },
});

describe('engine hook', () => {
  const input: DiscoveryV2Input = {
    organizationId: ORG,
    conversationId: CONV,
    query: 'blue dot 18mm white',
    source: 'ai_chat',
  };

  it('setting off = the engine result unchanged and nothing recorded', async () => {
    const { svc } = setup({ fb: { enabled: false } });
    const rec = jest.spyOn(svc, 'recordSearch');
    const hook = new DiscoveryFeedbackEngineHook(svc);
    const r = res([lotOf(A), lotOf(B)]);
    expect(await hook.after(input, r, jest.fn())).toBe(r);
    expect(rec).not.toHaveBeenCalled();
  });

  it('a corrected request gets the corrected lot first (fetched by name when missing) and the reason', async () => {
    const { repo, svc } = setup();
    const s = await seedSearch(repo, ORG, []);
    await svc.give(ORG, owner, {
      searchId: s.id,
      verdict: 'wrong',
      correctProductId: B,
    });
    const rec = jest.spyOn(svc, 'recordSearch').mockResolvedValue(null);
    const hook = new DiscoveryFeedbackEngineHook(svc);
    const original = jest.fn(async (_i: DiscoveryV2Input) => res([lotOf(B)]));
    const out = await hook.after(input, res([lotOf(A), lotOf(C)]), original);
    expect(out.lots[0].productId).toBe(B);
    expect((out as any).feedbackStep.lines[0]).toMatch(
      /shown first: corrected by the owner on \d{4}-\d{2}-\d{2}/,
    );
    expect(original).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'Lot 2',
        reranker: 'rules',
        source: 'test',
        preferredProductIds: [B],
      }),
    );
    expect(rec).toHaveBeenCalled();
    rec.mockClear();
    await hook.after({ ...input, source: 'test' }, res([lotOf(A)]), original);
    expect(rec).not.toHaveBeenCalled();
  });

  it('wrapEngine is idempotent and calls the original once', async () => {
    const engine = { search: jest.fn(async (_i: DiscoveryV2Input) => res([])) };
    const after = jest.fn(async (_i, r) => r);
    expect(wrapEngine(engine as any, after)).toBe(true);
    expect(wrapEngine(engine as any, after)).toBe(false);
    await engine.search(input);
    expect(after).toHaveBeenCalledTimes(1);
  });
});
