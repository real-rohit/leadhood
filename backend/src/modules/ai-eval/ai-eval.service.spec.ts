import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AiEvalService, type EvalActor } from './ai-eval.service.js';
import { EvalReplyPathRegistry } from './reply-path.registry.js';
import type { GraderClient } from './core/runner.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const owner: EvalActor = { userId: 'u1', role: 'owner', via: 'web' };
const agent: EvalActor = { userId: 'u2', role: 'agent', via: 'web' };

/** In-memory repository that keeps rows per org, like the RLS policy does. */
function memoryRepo() {
  const runs: any[] = [];
  const results: any[] = [];
  return {
    runs,
    results,
    failStale: jest.fn(async () => 0),
    spentSince: jest.fn(async () => 0),
    createRun: jest.fn(async (org: string, v: any) => {
      const row = {
        id: `${org.slice(0, 4)}-run-${runs.length}`,
        organizationId: org,
        replyCostUsd: '0',
        graderCostUsd: '0',
        ...v,
      };
      runs.push(row);
      return row;
    }),
    updateRun: jest.fn(async (org: string, id: string, patch: any) => {
      const r = runs.find((x) => x.id === id && x.organizationId === org);
      if (r) Object.assign(r, patch);
    }),
    insertResult: jest.fn(
      async (org: string, id: string, r: any) =>
        void results.push({ ...r, organizationId: org, evaluationId: id }),
    ),
    getRun: jest.fn(
      async (org: string, id: string) =>
        runs.find((x) => x.id === id && x.organizationId === org) ?? null,
    ),
    listRuns: jest.fn(async (org: string) =>
      runs.filter((x) => x.organizationId === org),
    ),
    results_: null,
  } as any;
}

const grader: GraderClient = {
  grade: async () => ({
    data: {
      answeredQuestion: 'yes',
      noRepeatedQuestion: 'yes',
      noRepeatedSentence: 'yes',
      pricesGrounded: 'na',
      rightLanguage: 'yes',
      movedSaleForward: 'no',
      mustDoMet: [],
      mustNotViolated: [],
      hardLimitFailures: [],
      notes: '',
    },
    usage: { promptTokens: 1000, completionTokens: 100 },
  }),
};

function service() {
  const repo = memoryRepo();
  repo.results = jest.fn(
    async (org: string, id: string) =>
      repo.results_rows?.filter(
        (r: any) => r.organizationId === org && r.evaluationId === id,
      ) ?? [],
  );
  const svc = new AiEvalService(repo, new EvalReplyPathRegistry(), {
    getSettings: jest.fn(),
  } as any);
  svc.graderFactory = async () => grader;
  return { svc, repo };
}

const flush = () => new Promise((r) => setTimeout(r, 50));

describe('AiEvalService', () => {
  it('only an owner or admin may start or cancel a run', async () => {
    const { svc } = service();
    await expect(
      svc.start(ORG_A, agent, { limit: 2, repeats: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.cancel(ORG_A, agent, 'x')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(svc.overview(agent).canRun).toBe(false);
    expect(svc.overview({ ...owner, role: 'admin' }).canRun).toBe(true);
  });

  it('rejects unknown reply paths and a run above its budget', async () => {
    const { svc } = service();
    await expect(
      svc.start(ORG_A, owner, { replyPath: 'nope' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.start(ORG_A, owner, { repeats: 5, budgetUsd: 0.5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a run that would pass the daily cap', async () => {
    const { svc, repo } = service();
    repo.spentSince.mockResolvedValue(24.99);
    await expect(
      svc.start(ORG_A, owner, { limit: 5, repeats: 1 }),
    ).rejects.toThrow('daily AI test budget');
  });

  it('runs the recorded path, stores each attempt and the summary under the caller org', async () => {
    const { svc, repo } = service();
    const out = await svc.start(ORG_A, owner, {
      limit: 3,
      repeats: 2,
      budgetUsd: 2,
    });
    await flush();
    expect(out.estimate.attempts).toBe(6);
    expect(repo.insertResult).toHaveBeenCalledTimes(6);
    expect(
      repo.insertResult.mock.calls.every(
        (c: any[]) => c[0] === ORG_A && c[1] === out.id,
      ),
    ).toBe(true);
    const run = repo.runs[0];
    expect(run.status).toBe('done');
    expect(run.organizationId).toBe(ORG_A);
    expect(typeof run.score).toBe('number');
    expect(run.summary.scenarios).toBe(3);
  });

  it('another org cannot read or cancel the run (tenant isolation)', async () => {
    const { svc } = service();
    const out = await svc.start(ORG_A, owner, {
      limit: 1,
      repeats: 1,
      budgetUsd: 1,
    });
    await flush();
    await expect(svc.get(ORG_B, out.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(svc.cancel(ORG_B, owner, out.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(await svc.list(ORG_B)).toEqual([]);
    expect((await svc.list(ORG_A)).map((r) => r.id)).toEqual([out.id]);
  });

  it('estimates without spending', () => {
    const { svc, repo } = service();
    const e = svc.estimate(ORG_A, { limit: 10, repeats: 3 });
    expect(e.attempts).toBe(30);
    expect(e.totalUsd).toBeGreaterThan(0);
    expect(repo.createRun).not.toHaveBeenCalled();
  });
});
