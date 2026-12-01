import { BadRequestException } from '@nestjs/common';
import { FollowupsService } from './followups.service.js';

function build(count: number, sample: Array<{ id: string; name: string }>) {
  const execute = jest
    .fn()
    .mockResolvedValueOnce([{ n: count }])
    .mockResolvedValueOnce(sample);
  const svc = Object.create(FollowupsService.prototype) as FollowupsService;
  Object.assign(svc, { db: { db: { execute } } });
  return { svc, execute };
}

/** Flattens a drizzle sql`` chunk tree into its text, to see which filter was built. */
const text = (q: any): string =>
  (q?.queryChunks ?? [])
    .map((c: any) =>
      typeof c === 'string'
        ? c
        : Array.isArray(c?.value)
          ? c.value.join('')
          : c?.queryChunks
            ? text(c)
            : '',
    )
    .join('');

describe('FollowupsService.testRule (follow-up rule preview)', () => {
  it('counts the open leads the trigger matches and returns a sample', async () => {
    const { svc } = build(3, [{ id: 'l1', name: 'Ravi' }]);
    await expect(svc.testRule('org-1', 'proposal_sent', {})).resolves.toEqual({
      count: 3,
      condition: 'proposal_sent',
      sample: [{ id: 'l1', name: 'Ravi' }],
    });
  });

  it('leaves custom_ai to the AI agent (nothing counted, no query)', async () => {
    const { svc, execute } = build(3, []);
    const r = await svc.testRule('org-1', 'custom_ai', {});
    expect(r.count).toBe(0);
    expect(execute).not.toHaveBeenCalled();
  });

  it('builds a real filter per trigger, only over open leads', async () => {
    const cases: Array<[string, string]> = [
      ['no_reply', 'sender_type'],
      ['proposal_sent', 'proforma_invoices'],
      ['buying_signal', 'buying_signals'],
      ['stage_change', 'lead_activities'],
    ];
    for (const [condition, needle] of cases) {
      const { svc, execute } = build(0, []);
      await svc.testRule('org-1', condition, {}, 48);
      const q = text(execute.mock.calls[0][0]);
      expect(q).toContain(needle);
      expect(q).toContain('is_open = true');
      expect(q).toContain("s.kind = 'open'");
      // Leads whose next touch is already planned are left out, as the engine does.
      expect(q).toContain("f.type <> 'ai_initiated'");
    }
  });

  it('filters by the given stage for stage_change', async () => {
    const { svc, execute } = build(0, []);
    await svc.testRule('org-1', 'stage_change', {
      stageId: '11111111-1111-1111-1111-111111111111',
    });
    expect(text(execute.mock.calls[0][0])).toContain('l.stage_id =');
  });

  it('refuses an unknown trigger', async () => {
    const { svc } = build(0, []);
    await expect(svc.testRule('org-1', 'whatever', {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
