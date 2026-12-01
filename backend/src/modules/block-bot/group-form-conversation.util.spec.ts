import { normalizeFormIntent, selectListedRun } from './group-form-conversation.util.js';

describe('saved form list context', () => {
  const context = { runIds: ['one', 'two', 'three'], selectedId: 'one', messageId: 'list-a', createdAt: 1000 };
  it('maps 3rd to the exact displayed record id', () => expect(selectListedRun(context, 3, null, 2000)).toBe('three'));
  it('rejects a quote from an older list', () => expect(selectListedRun(context, 3, 'old-list', 2000)).toBeNull());
  it('rejects an expired list', () => expect(selectListedRun(context, 3, null, 1900000)).toBeNull());
  it('does not turn an invalid position into the previously selected entry', () => {
    const intent = normalizeFormIntent({ intent: 'edit', index: 21 });
    expect(selectListedRun(context, intent.index, null, 2000)).toBeNull();
    expect(selectListedRun(context, 4, null, 2000)).toBeNull();
  });
  it('keeps positions isolated by context', () => {
    expect(selectListedRun({ ...context, runIds: ['a', 'b', 'c'] }, 3, null, 2000)).toBe('c');
    expect(selectListedRun(context, 3, null, 2000)).toBe('three');
  });
  it('rejects malformed dates and unknown model actions', () => {
    expect(normalizeFormIntent({ intent: 'execute_sql', from: '2026-02-31', to: 'infinity' })).toEqual({ intent: 'collect', index: 0, from: '', to: '', search: '' });
  });
});
