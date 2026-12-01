import { AssistantContextService } from './assistant-context.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const U1 = '22222222-2222-4222-8222-222222222222';
const U2 = '33333333-3333-4333-8333-333333333333';
const L1 = '44444444-4444-4444-8444-444444444444';
const L2 = '55555555-5555-4555-8555-555555555555';

function makeService(rows: unknown[]) {
  const execute = jest.fn().mockResolvedValue(rows);
  const database = { db: { execute } } as never;
  const svc = new AssistantContextService(database, {} as never);
  return { svc, execute };
}

describe('AssistantContextService.touchedLeadsByUser', () => {
  it('returns an empty map without a query when no valid lead ids are given', async () => {
    const { svc, execute } = makeService([]);
    const out = await svc.touchedLeadsByUser(ORG, ['not-a-uuid', ''], new Date());
    expect(out.size).toBe(0);
    expect(execute).not.toHaveBeenCalled();
  });

  it('groups rows per member: leads set + call / message / stage counts summed', async () => {
    const { svc, execute } = makeService([
      { user_id: U1, lead_id: L1, calls: 2, messages: 1, stage_moves: 0 },
      { user_id: U1, lead_id: L2, calls: 0, messages: 3, stage_moves: 1 },
      { user_id: U2, lead_id: L1, calls: 1, messages: 0, stage_moves: 1 },
    ]);
    const out = await svc.touchedLeadsByUser(ORG, [L1, L2, L1], new Date('2026-11-01T00:00:00Z'));
    expect(execute).toHaveBeenCalledTimes(1);
    expect([...out.keys()].sort()).toEqual([U1, U2].sort());
    const a = out.get(U1)!;
    expect([...a.leads].sort()).toEqual([L1, L2].sort());
    expect(a).toMatchObject({ calls: 2, messages: 4, stageMoves: 1 });
    // Two members touching the same lead → two entries.
    const b = out.get(U2)!;
    expect([...b.leads]).toEqual([L1]);
    expect(b).toMatchObject({ calls: 1, messages: 0, stageMoves: 1 });
  });

  it('treats missing / non-numeric counts as zero', async () => {
    const { svc } = makeService([{ user_id: U1, lead_id: L1, calls: null, messages: undefined, stage_moves: 'x' }]);
    const out = await svc.touchedLeadsByUser(ORG, [L1], new Date());
    expect(out.get(U1)).toMatchObject({ calls: 0, messages: 0, stageMoves: 0 });
    expect(out.get(U1)!.leads.size).toBe(1);
  });
});

describe('AssistantContextService.touchDetails', () => {
  it('skips the query for a bad member id and maps unknown kinds to other', async () => {
    const { svc, execute } = makeService([
      { lead_id: L1, lead_name: 'Sharma ji', kind: 'stage', stage: 'Visit' },
      { lead_id: L2, lead_name: null, kind: 'weird', stage: null },
    ]);
    expect(await svc.touchDetails(ORG, 'nope', [L1], new Date())).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
    const out = await svc.touchDetails(ORG, U1, [L1, L2], new Date());
    expect(out).toEqual([
      { leadId: L1, leadName: 'Sharma ji', kind: 'stage', stage: 'Visit' },
      { leadId: L2, leadName: '', kind: 'other', stage: null },
    ]);
  });
});
