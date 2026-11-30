import { normalizeTaskEngineSettings } from '../task-engine-settings.service.js';
import { CASCADE_SETTING_KEYS } from '../../../core/database/schema/task_engine.js';

describe('settings.workerButtons', () => {
  it('defaults: built-in names, nothing hidden, new date off, not pinned', () => {
    const wb = normalizeTaskEngineSettings({}).workerButtons;
    expect(wb).toEqual({
      labels: { done: '', notRequired: '', helpSlip: '', ask: '', newDate: '' },
      hidden: [],
      newDate: false,
      pinTop: false,
      listGroupBy: null,
    });
  });

  it('keeps the owner names (trimmed, max 40) and drops unknown keys', () => {
    const wb = normalizeTaskEngineSettings({
      workerButtons: {
        labels: {
          helpSlip: '  Stuck  ',
          newDate: 'x'.repeat(60),
          bogus: 'no',
          ask: 5,
        },
        hidden: ['notRequired', 'done', 'nope', 'ask'],
        newDate: true,
        pinTop: 'yes',
      },
    }).workerButtons;
    expect(wb.labels.helpSlip).toBe('Stuck');
    expect(wb.labels.newDate).toHaveLength(40);
    expect(wb.labels.ask).toBe('');
    expect(wb.labels).not.toHaveProperty('bogus');
    // "done" can never be hidden.
    expect(wb.hidden).toEqual(['notRequired', 'ask']);
    expect(wb.newDate).toBe(true);
    expect(wb.pinTop).toBe(false);
  });

  it('can differ per group / chain', () => {
    expect(CASCADE_SETTING_KEYS).toContain('workerButtons');
  });

  it('keeps a known list group-by and drops anything else', () => {
    const of = (listGroupBy: unknown) =>
      normalizeTaskEngineSettings({ workerButtons: { listGroupBy } })
        .workerButtons.listGroupBy;
    expect(of('person')).toBe('person');
    expect(of('colour')).toBeNull();
    expect(
      normalizeTaskEngineSettings({}).workerButtons.listGroupBy,
    ).toBeNull();
  });
});
