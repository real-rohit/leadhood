import { BadRequestException } from '@nestjs/common';
import { SQL } from 'drizzle-orm';
import { AiMistakesService } from './ai-mistakes.service.js';

function build(row: Record<string, unknown> | null = { id: 'm1', status: 'needs_review' }) {
  const sets: Record<string, unknown>[] = [];
  const db: any = {
    update: jest.fn(() => ({
      set: (s: Record<string, unknown>) => {
        sets.push(s);
        return { where: () => ({ returning: async () => (row ? [{ ...row, ...s }] : []) }) };
      },
    })),
  };
  return { service: new AiMistakesService({ db } as any), sets };
}

describe('AiMistakesService.review (AI Tune-up labels)', () => {
  it('sets review_verdict / reviewed_at / reviewed_by and opens a needs_review row on confirmed', async () => {
    const { service, sets } = build();
    const before = Date.now();
    await service.review('org-1', 'm1', 'confirmed', 'u-owner');
    expect(sets[0]).toMatchObject({ reviewVerdict: 'confirmed', reviewedBy: 'u-owner' });
    expect((sets[0].reviewedAt as Date).getTime()).toBeGreaterThanOrEqual(before);
    // status is a CASE expression: needs_review → open, anything else unchanged (never wont_fix).
    expect(sets[0].status).toBeInstanceOf(SQL);
    const text = (sets[0].status as SQL).queryChunks.map((c: any) => (Array.isArray(c?.value) ? c.value.join('') : '')).join('');
    expect(text).toMatch(/CASE WHEN .* = 'needs_review' THEN 'open' ELSE .* END/);
    expect(text).not.toMatch(/wont_fix/);
  });

  it('false_positive and unsure leave status untouched', async () => {
    const { service, sets } = build({ id: 'm1', status: 'open' });
    await service.review('org-1', 'm1', 'false_positive', null);
    await service.review('org-1', 'm1', 'unsure', 'u2');
    expect(sets[0]).toMatchObject({ reviewVerdict: 'false_positive', reviewedBy: null });
    expect(sets[0]).not.toHaveProperty('status');
    expect(sets[1]).toMatchObject({ reviewVerdict: 'unsure', reviewedBy: 'u2' });
    expect(sets[1]).not.toHaveProperty('status');
  });

  it('rejects unknown verdicts (wont_fix is a status, not a label) and missing rows', async () => {
    const { service } = build();
    await expect(service.review('org-1', 'm1', 'wont_fix', null)).rejects.toThrow(BadRequestException);
    await expect(service.review('org-1', 'm1', '', null)).rejects.toThrow('reviewVerdict is required');
    const { service: none } = build(null);
    await expect(none.review('org-1', 'missing', 'confirmed', null)).rejects.toThrow('AI mistake not found');
  });

  it('update() routes a reviewVerdict through review() and still applies the other fields', async () => {
    const { service, sets } = build({ id: 'm1', status: 'open' });
    await service.update('org-1', 'm1', { reviewVerdict: 'confirmed', reviewedBy: 'u1', clusterKey: 'promise:x' });
    expect(sets).toHaveLength(2);
    expect(sets[0]).toMatchObject({ reviewVerdict: 'confirmed', reviewedBy: 'u1' });
    expect(sets[1]).toMatchObject({ clusterKey: 'promise:x' });
    expect(sets[1]).not.toHaveProperty('reviewVerdict');
  });
});
