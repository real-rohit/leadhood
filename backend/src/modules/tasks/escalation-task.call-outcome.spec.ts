import { EscalationTaskService } from './escalation-task.service.js';

// A logged call outcome (after-call sheet) closes the lead's open follow-up task, as a note does.
describe('EscalationTaskService.onCallOutcomeLogged', () => {
  it('closes open lead tasks and due owner tasks as agent_called', async () => {
    const svc = Object.create(EscalationTaskService.prototype) as any;
    svc.completeOpenTask = jest.fn().mockResolvedValue(undefined);
    svc.completeDueOwnerLeadTasks = jest.fn().mockResolvedValue(0);
    svc.logger = { warn: jest.fn() };
    await svc.onCallOutcomeLogged({ organizationId: 'o1', leadId: 'l1' });
    expect(svc.completeOpenTask).toHaveBeenCalledWith('o1', 'l1', { reason: 'agent_called' });
    expect(svc.completeDueOwnerLeadTasks).toHaveBeenCalledWith('o1', 'l1', 'agent_called');
  });

  it('never throws into the call save', async () => {
    const svc = Object.create(EscalationTaskService.prototype) as any;
    svc.completeOpenTask = jest.fn().mockRejectedValue(new Error('db down'));
    svc.completeDueOwnerLeadTasks = jest.fn();
    svc.logger = { warn: jest.fn() };
    await expect(svc.onCallOutcomeLogged({ organizationId: 'o1', leadId: 'l1' })).resolves.toBeUndefined();
    expect(svc.logger.warn).toHaveBeenCalled();
  });
});
