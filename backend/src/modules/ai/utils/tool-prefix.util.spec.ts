import { stableToolsHash } from './tool-prefix.util.js';

describe('stableToolsHash (R1 KPI)', () => {
  it('is null without tools, equal for equal arrays and differs when a schema changes', () => {
    expect(stableToolsHash(undefined)).toBeNull();
    expect(stableToolsHash([])).toBeNull();
    const a = [{ type: 'function', function: { name: 'x', description: 'd', parameters: { type: 'object' } } }];
    expect(stableToolsHash(a)).toBe(stableToolsHash(JSON.parse(JSON.stringify(a))));
    expect(stableToolsHash(a)).toHaveLength(32);
    expect(stableToolsHash([{ ...a[0], function: { ...a[0].function, description: 'e' } }])).not.toBe(stableToolsHash(a));
  });
});
