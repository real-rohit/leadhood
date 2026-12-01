import { DeviceEventsListener } from './device-events.listener.js';
import { fakeDb } from './test-utils/fake-device-db.js';

function build(queue: unknown[]) {
  const { database, calls } = fakeDb(queue);
  const commands = { cancelFor: jest.fn().mockResolvedValue(['d1', 'd2']) };
  const panel = {
    endSessionsFor: jest.fn().mockResolvedValue(2),
    nudgeUser: jest.fn().mockResolvedValue(undefined),
  };
  const lookup = { pauseFor: jest.fn().mockResolvedValue(1) };
  const nudges = { nudgeMany: jest.fn().mockResolvedValue(undefined) };
  const channel = { isOnline: jest.fn().mockResolvedValue(true), wakeWaitingRuns: jest.fn().mockResolvedValue(1) };
  const listener = new DeviceEventsListener(database, commands as never, panel as never, lookup as never, nudges as never, channel as never);
  return { listener, calls, commands, panel, lookup, nudges, channel };
}

describe('DeviceEventsListener', () => {
  it('Stop all cancels commands, stops tasks, ends sessions, pauses lookups and nudges stop to every device', async () => {
    const t = build([[{ id: 't1' }, { id: 't2' }], [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }]]);
    const out = await t.listener.onStopAll({ organizationId: 'o1', by: { kind: 'human', userId: 'u1', name: 'Asha' } });
    expect(out).toEqual({ commands: 2, sessions: 2, tasks: 2, lookups: 1 });
    expect(t.commands.cancelFor).toHaveBeenCalledWith({ organizationId: 'o1' });
    expect(t.panel.endSessionsFor).toHaveBeenCalledWith({ organizationId: 'o1' }, 'stop_all');
    expect(t.lookup.pauseFor).toHaveBeenCalledWith({ organizationId: 'o1' }, 'person');
    expect(t.nudges.nudgeMany).toHaveBeenCalledWith(['d1', 'd2', 'd3'], 'stop', { scope: 'all', byName: 'Asha' });
    expect(t.calls.some((c) => c.op === 'set' && (c.args[0] as { status?: string }).status === 'stopped')).toBe(true);
  });

  it('pausing one employee touches only its runs', async () => {
    const t = build([[{ id: 'run-1' }], [{ id: 't1' }], [{ id: 'd1' }]]);
    const out = await t.listener.onStopAll({ organizationId: 'o1', employeeId: 'e1' });
    expect(t.commands.cancelFor).toHaveBeenCalledWith({ organizationId: 'o1', runIds: ['run-1'] });
    expect(t.panel.endSessionsFor).not.toHaveBeenCalled();
    expect(out.tasks).toBe(1);
    expect(t.nudges.nudgeMany).toHaveBeenCalledWith(['d1', 'd2'], 'stop', { scope: 'employee', byName: null });
  });

  it('a stopped run cancels its commands, stops its task and nudges stop', async () => {
    const t = build([[{ id: 'task-1', organizationId: 'o1', userId: 'u1', status: 'running' }], []]);
    await t.listener.onRunStopped({ runId: 'run-1' });
    expect(t.commands.cancelFor).toHaveBeenCalledWith({ organizationId: 'o1', runIds: ['run-1'] });
    expect(t.nudges.nudgeMany).toHaveBeenCalledWith(['d1', 'd2'], 'stop', { scope: 'run', taskId: 'task-1' });
  });

  it('HOLD_DECIDED nudges hold:update and task:update to the task’s browser', async () => {
    const t = build([[{ id: 'task-1', userId: 'u1', organizationId: 'o1' }]]);
    await t.listener.onHoldDecided({ organizationId: 'o1', holdId: 'h1', runId: 'run-1', status: 'approved' });
    expect(t.panel.nudgeUser).toHaveBeenCalledWith('o1', 'u1', 'hold:update', { holdId: 'h1', status: 'approved' });
    expect(t.panel.nudgeUser).toHaveBeenCalledWith('o1', 'u1', 'task:update', { taskId: 'task-1' });
  });

  it('a hold without a browser task does nothing', async () => {
    const t = build([[]]);
    await t.listener.onHoldDecided({ organizationId: 'o1', holdId: 'h1', runId: 'run-x', status: 'approved' });
    expect(t.panel.nudgeUser).not.toHaveBeenCalled();
  });

  it('a device online and attended wakes waiting runs', async () => {
    const t = build([]);
    await t.listener.onDeviceOnline({ organizationId: 'o1', userId: 'u1', deviceId: 'd1' });
    expect(t.channel.wakeWaitingRuns).toHaveBeenCalledWith('o1', 'u1');
  });
});
