import { AiRulesService } from './ai-rules.service.js';

/** A rule proposal made by an AI (AI employee, AI Agent, WebMCP) is a draft only the owner approves. */
describe('AiRulesService.maybeAutoApprove: AI-made drafts', () => {
  it('never auto-approves a review marked ownerOnly, even with auto-approve on', async () => {
    const review = {
      id: 'r1',
      organizationId: 'org',
      status: 'pending',
      proposedRule: JSON.stringify({
        ruleType: 'behavior_rule',
        action: 'create',
        ownerOnly: true,
        proposedRule: 'x',
      }),
    };
    const update = jest.fn(() => ({
      set: () => ({ where: async () => undefined }),
    }));
    const db = {
      db: {
        query: {
          aiLearningReviews: { findFirst: jest.fn(async () => review) },
        },
        update,
      },
    };
    const aiCore = {
      getRuleImprovementSettings: jest.fn(async () => ({
        ruleAutoApprove: { enabled: true },
      })),
    };
    const svc = new AiRulesService(db as any, aiCore as any);
    const approve = jest.spyOn(svc, 'approveReview');
    const out = await svc.maybeAutoApprove('org', 'r1', {
      failTotal: 5,
      failFixed: 5,
      guardTotal: 10,
      guardRegressed: 0,
    });
    expect(out).toEqual({
      approve: false,
      reason: 'proposed by an AI: only the owner approves it',
    });
    expect(approve).not.toHaveBeenCalled();
  });
});
