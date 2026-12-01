import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { addNewName, applyMasterRules, mergeMasterSetting, readMasterSetting, removeNewName } from './master-form.util.js';

const fields: OpsFieldDefinition[] = [
  { key: 'name', label: 'Quality', type: 'text' },
  { key: 'category', label: 'Category', type: 'select', options: ['A', 'B'] },
];

describe('master form rules', () => {
  it('reads only a usable setup', () => {
    expect(readMasterSetting({ master: { nameKey: ' name ' } })).toEqual({ nameKey: 'name' });
    expect(readMasterSetting({ master: { nameKey: '' } })).toBeNull();
    expect(readMasterSetting({ master: null })).toBeNull();
    expect(readMasterSetting(null)).toBeNull();
  });

  it('makes the name question unique and required', () => {
    const out = applyMasterRules(fields, { nameKey: 'name' });
    expect(out.error).toBeUndefined();
    expect(out.fields[0]).toMatchObject({ unique: true, required: true });
    expect(out.fields[1].unique).toBeUndefined();
  });

  it('adds an Also called question once', () => {
    const out = applyMasterRules(fields, { nameKey: 'name' });
    expect(out.fields.at(-1)).toMatchObject({ key: 'also_called', type: 'textarea' });
    const again = applyMasterRules(out.fields, { nameKey: 'name' });
    expect(again.fields.filter((f) => f.key === 'also_called')).toHaveLength(1);
    expect(applyMasterRules(fields, { nameKey: 'name', aliasKey: 'nope' }).error).toMatch(/Also called/);
  });

  it('keeps the new-names list when the setup is saved again', () => {
    const prev = { nameKey: 'name', aliasKey: 'also_called', newNames: [{ name: 'X', count: 1, lastSeenAt: 'now' }] };
    expect(mergeMasterSetting(prev, { nameKey: 'name' })).toEqual(prev);
    expect(mergeMasterSetting(prev, null)).toBeNull();
  });

  it('counts a repeated new name once in the list', () => {
    const now = new Date('2026-11-05T10:00:00Z');
    let list = addNewName(undefined, ' Roma  Blue ', now, 'mcp');
    list = addNewName(list, 'roma blue', now);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Roma Blue', count: 2, source: 'mcp' });
    expect(removeNewName(list, (n) => n === 'Roma Blue')).toEqual([]);
  });

  it('refuses a missing or non-text name question', () => {
    expect(applyMasterRules(fields, { nameKey: 'nope' }).error).toMatch(/top level/);
    expect(applyMasterRules(fields, { nameKey: 'category' }).error).toMatch(/short text/);
  });

  it('leaves fields alone when the form is not a master', () => {
    expect(applyMasterRules(fields, null).fields).toBe(fields);
  });
});
