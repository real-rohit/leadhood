import { McpTaskEngineExecutor } from './mcp-task-engine.executor.js';

const actor = {
  organizationId: 'org',
  userId: 'u',
  role: 'owner',
  permissions: ['*'],
} as any;

const template = {
  id: 't1',
  steps: [
    {
      id: 's1',
      key: 'cutting',
      name: 'Cutting',
      assigneeUserIds: [],
      nextRules: [],
    },
    {
      id: 's2',
      key: 'polish',
      name: 'Polish',
      assigneeUserIds: [],
      nextRules: [],
    },
  ],
};

function make(effects: unknown[] = []) {
  const templates = {
    getTemplate: jest.fn().mockResolvedValue(template),
    stepImpact: jest
      .fn()
      .mockResolvedValue({ openTasks: effects.length ? 3 : 0, effects }),
    updateStep: jest.fn().mockResolvedValue(template),
    deleteStep: jest.fn().mockResolvedValue({ steps: [template.steps[1]] }),
    deleteStepPreview: jest
      .fn()
      .mockResolvedValue({ openTasks: 3, canDelete: true }),
  };
  const ex = Object.create(McpTaskEngineExecutor.prototype);
  ex.templates = templates;
  ex.settings = {
    can: jest.fn().mockResolvedValue(true),
    assertCan: jest.fn(),
  };
  ex.requirePermission = jest.fn();
  return { ex: ex as McpTaskEngineExecutor, templates };
}

const deadlineEffect = { kind: 'deadline', count: 3, detail: 'x', choices: [] };

describe('safe-change previews (C5)', () => {
  it('update_process_step: a change hitting open tasks returns the preview without confirm', async () => {
    const { ex, templates } = make([deadlineEffect]);
    const r: any = await ex.dispatch(actor, 'update_process_step', {
      templateId: 't1',
      stepKey: 'cutting',
      slaDays: 3,
    });
    expect(r.dryRun).toBe(true);
    expect(r.impact.openTasks).toBe(3);
    expect(templates.updateStep).not.toHaveBeenCalled();
  });

  it('update_process_step: confirm=true saves', async () => {
    const { ex, templates } = make([deadlineEffect]);
    await ex.dispatch(actor, 'update_process_step', {
      templateId: 't1',
      stepKey: 'cutting',
      slaDays: 3,
      confirm: true,
    });
    expect(templates.updateStep).toHaveBeenCalled();
  });

  it('update_process_step: a change that hits nothing saves at once', async () => {
    const { ex, templates } = make([]);
    await ex.dispatch(actor, 'update_process_step', {
      templateId: 't1',
      stepKey: 'cutting',
      name: 'Cut',
    });
    expect(templates.updateStep).toHaveBeenCalled();
  });

  it('update_process_step: dryRun never saves', async () => {
    const { ex, templates } = make([]);
    const r: any = await ex.dispatch(actor, 'update_process_step', {
      templateId: 't1',
      stepKey: 'cutting',
      name: 'Cut',
      dryRun: true,
      confirm: true,
    });
    expect(r.dryRun).toBe(true);
    expect(templates.updateStep).not.toHaveBeenCalled();
  });

  it('delete_process_step: without confirm returns the preview', async () => {
    const { ex, templates } = make();
    const r: any = await ex.dispatch(actor, 'delete_process_step', {
      templateId: 't1',
      stepKey: 'cutting',
      moveTasksToStepKey: 'polish',
    });
    expect(r.dryRun).toBe(true);
    expect(templates.deleteStepPreview).toHaveBeenCalledWith(
      'org',
      't1',
      's1',
      's2',
    );
    expect(templates.deleteStep).not.toHaveBeenCalled();
  });

  it('delete_process_step: confirm=true deletes and moves tasks', async () => {
    const { ex, templates } = make();
    await ex.dispatch(actor, 'delete_process_step', {
      templateId: 't1',
      stepKey: 'cutting',
      moveTasksToStepKey: 'polish',
      confirm: true,
    });
    expect(templates.deleteStep).toHaveBeenCalledWith(
      'org',
      't1',
      's1',
      expect.objectContaining({ moveTasksToStepId: 's2' }),
    );
  });
});
