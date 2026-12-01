import { LeadRoutingService, ruleWatchesStage } from './lead-routing.service';
import { LEAD_ROUTING_TRIGGERS } from '../../../core/database/schema/lead_routing';

/**
 * stage_changed trigger: a person moves a lead to another stage and the routing
 * rules re-check it against the NEW stage.
 */
describe('LeadRoutingService.onStageChanged', () => {
  const lead = { id: 'lead-1', name: 'Naresh', conversationId: 'conv-1', assignedUserId: 'telecaller-1' };
  const rule = { id: 'rule-1', name: 'Visit Planned → Iliyas + Priyanka' };

  function make() {
    const svc = new LeadRoutingService({ db: {} } as never, {} as never, {
      emitToOrganization: jest.fn(),
    } as never);
    const s = svc as unknown as Record<string, jest.Mock>;
    s.loadLead = jest.fn().mockResolvedValue(lead);
    s.decide = jest.fn();
    s.apply = jest.fn().mockResolvedValue(undefined);
    return { svc, s };
  }

  it('is a valid trigger', () => {
    expect(LEAD_ROUTING_TRIGGERS).toContain('stage_changed');
  });

  it('checks only stage_changed rules and applies the pick', async () => {
    const { svc, s } = make();
    s.decide.mockResolvedValue({ rule, userId: 'iliyas', unchanged: false });

    await expect(svc.onStageChanged('org-1', 'lead-1')).resolves.toBe('iliyas');
    expect(s.decide).toHaveBeenCalledWith('org-1', lead, 'stage_changed');
    expect(s.apply).toHaveBeenCalledWith(
      'org-1',
      lead,
      { rule, userId: 'iliyas', unchanged: false },
      'stage_changed',
    );
  });

  it('does nothing when no rule matches or the owner already fits', async () => {
    const { svc, s } = make();
    s.decide.mockResolvedValueOnce(null);
    await expect(svc.onStageChanged('org-1', 'lead-1')).resolves.toBeNull();
    s.decide.mockResolvedValueOnce({ rule, userId: 'telecaller-1', unchanged: true });
    await expect(svc.onStageChanged('org-1', 'lead-1')).resolves.toBeNull();
    expect(s.apply).not.toHaveBeenCalled();
  });

  it('skips Won / Lost / Future leads', async () => {
    const { svc, s } = make();
    for (const stageKind of ['won', 'lost', 'future']) {
      s.loadLead.mockResolvedValueOnce({ ...lead, stageKind });
      await expect(svc.onStageChanged('org-1', 'lead-1')).resolves.toBeNull();
    }
    expect(s.decide).not.toHaveBeenCalled();
  });

  it('tells the new owner the lead moved to them', async () => {
    const notifyLeadAssigned = jest.fn().mockResolvedValue(undefined);
    const svc = new LeadRoutingService(
      { db: {} } as never,
      {} as never,
      { emitToOrganization: jest.fn() } as never,
      { notifyLeadAssigned } as never,
    );
    const s = svc as unknown as Record<string, jest.Mock>;
    s.loadLead = jest.fn().mockResolvedValue(lead);
    s.decide = jest.fn().mockResolvedValue({ rule, userId: 'iliyas', unchanged: false });
    s.apply = jest.fn().mockResolvedValue(undefined);

    await svc.onStageChanged('org-1', 'lead-1');
    expect(notifyLeadAssigned).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1', userId: 'iliyas', leadId: 'lead-1' }),
    );
  });

  it('never throws (the stage edit must not fail on routing)', async () => {
    const { svc, s } = make();
    s.loadLead.mockRejectedValue(new Error('db down'));
    await expect(svc.onStageChanged('org-1', 'lead-1')).resolves.toBeNull();
  });
});

describe('ruleWatchesStage', () => {
  it('re-runs only rules whose condition looks at the stage', () => {
    expect(ruleWatchesStage({ stageId: 'visit-planned' })).toBe(true);
    expect(ruleWatchesStage({ stageId: ['a', 'b'] })).toBe(true);
    expect(ruleWatchesStage({ filters: '{"filters":[{"field":"stage","op":"eq","value":"x"}],"logic":"AND"}' })).toBe(true);
    // "New lead on Iliyas's number → Iliyas": a stage change must not take the lead back.
    expect(ruleWatchesStage({ instanceId: 'org_e062_1791874648710' })).toBe(false);
    expect(ruleWatchesStage({})).toBe(false);
    expect(ruleWatchesStage(null)).toBe(false);
    expect(ruleWatchesStage({ stageId: '' })).toBe(false);
  });
});
