import { ForbiddenException } from '@nestjs/common';
import { WhatsappGroupsController } from './whatsapp-groups.controller.js';
import { WhatsappGroupsService } from '../services/whatsapp-groups.service.js';

describe('manager-only group draft recovery and vocabulary', () => {
  it('refuses agents before loading or restoring a draft', async () => {
    const groups: any = Object.create(WhatsappGroupsService.prototype);
    groups.requireGroup = jest.fn();
    const actions: any = { resumeRun: jest.fn() };
    const controller = new WhatsappGroupsController(groups, actions);
    await expect(controller.resumeAction('org', 'agent-id', 'agent', 'group', 'run', {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(groups.requireGroup).not.toHaveBeenCalled();
    expect(actions.resumeRun).not.toHaveBeenCalled();
  });
  it('authorizes the exact org and group before passing a manager correction', async () => {
    const groups: any = { assertActionManager: jest.fn() };
    const actions: any = { resumeRun: jest.fn() };
    const controller = new WhatsappGroupsController(groups, actions);
    await controller.resumeAction('org', 'manager-id', 'manager', 'group', 'run', { correction: 'city Ajmer' });
    expect(groups.assertActionManager).toHaveBeenCalledWith('org', 'group', { userId: 'manager-id', role: 'manager' });
    expect(actions.resumeRun).toHaveBeenCalledWith('org', 'group', 'run', 'manager-id', 'city Ajmer');
  });
  it('does not accept vocabulary changes without an authenticated manager', async () => {
    const groups: any = Object.create(WhatsappGroupsService.prototype);
    groups.requireGroup = jest.fn();
    await expect(groups.updateActionConfig('org', 'group', { aliases: [{ term: 'party', meaning: 'vendor' }] })).rejects.toBeInstanceOf(ForbiddenException);
    expect(groups.requireGroup).not.toHaveBeenCalled();
  });
});
