import { BadRequestException } from '@nestjs/common';
import { FollowupsService } from '../followups.service.js';

function makeService(materialRows: any[]) {
  const service = Object.create(FollowupsService.prototype) as FollowupsService;
  let call = 0;
  const chain: any = {
    from: () => chain,
    where: () => chain,
    // 1st select = lead lookup, 2nd = marketing material lookup
    limit: jest.fn(async () => (call++ === 0 ? [{ conversationId: 'conv-1' }] : materialRows)),
  };
  (service as any).db = { db: { select: jest.fn(() => chain) } };
  (service as any).assertLeadOwnership = jest.fn().mockResolvedValue(undefined);
  const schedule = jest.fn().mockResolvedValue({ id: 'f-1' });
  (service as any).scheduleFollowupWithQueue = schedule;
  return { service, schedule };
}

describe('createFollowup with a marketing material (app + MCP)', () => {
  const base = { leadId: 'lead-1', dueAt: '2030-01-01T10:00:00Z' };

  it('defaults to an AI follow-up that pins the material', async () => {
    const { service, schedule } = makeService([{ id: 'mm-1', name: 'Showroom tour' }]);
    await service.createFollowup('org-1', { ...base, marketingMaterialId: 'mm-1' });
    expect(schedule).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({
        type: 'ai_initiated',
        marketingMaterialId: 'mm-1',
        subject: 'Share: Showroom tour',
        conversationId: 'conv-1',
      }),
    );
  });

  it("rejects another org's (or a deleted) material and unknown types", async () => {
    const { service, schedule } = makeService([]);
    await expect(
      service.createFollowup('org-1', { ...base, marketingMaterialId: 'mm-x' }),
    ).rejects.toThrow('Marketing material not found');
    await expect(
      service.createFollowup('org-1', { ...base, type: 'rule_triggered' }),
    ).rejects.toThrow(BadRequestException);
    expect(schedule).not.toHaveBeenCalled();
  });

  it('keeps the human_initiated default when no material is given', async () => {
    const { service, schedule } = makeService([]);
    await service.createFollowup('org-1', { ...base, subject: 'Call back' });
    expect(schedule).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ type: 'human_initiated', marketingMaterialId: null }),
    );
  });
});
