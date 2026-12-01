import { GroupActionService } from './group-action.service.js';
import type { FormFieldDef } from './group-action-flow.util.js';

const attach = (fields: FormFieldDef[], payload: Record<string, unknown>) =>
  (GroupActionService.prototype as any).attachFiles.call({}, fields,
    [{ key: 'ops/a.jpg', mimeType: 'image/jpeg', fileName: 'a.jpg', messageId: 'm1' }], payload);

describe('group bot photos go to a photo question that applies', () => {
  const fields: FormFieldDef[] = [
    { key: 'entry_type', label: 'Entry type', type: 'select', options: ['Polished slabs', 'Old stock'] },
    { key: 'slab_photos', label: 'Polished slab photos', type: 'file', accept: 'image', showIf: { field: 'entry_type', op: 'eq', value: 'Polished slabs' } },
    { key: 'stock_photos', label: 'Photos', type: 'file', accept: 'image', showIf: { field: 'entry_type', op: 'eq', value: 'Old stock' } },
  ];

  it('old stock photos land in the old-stock photo question', () => {
    const payload: Record<string, unknown> = { entry_type: 'Old stock' };
    attach(fields, payload);
    expect(payload.slab_photos).toBeUndefined();
    expect(payload.stock_photos).toEqual([expect.objectContaining({ storageKey: 'ops/a.jpg' })]);
  });

  it('polished photos land in the polished photo question', () => {
    const payload: Record<string, unknown> = { entry_type: 'Polished slabs' };
    attach(fields, payload);
    expect(payload.slab_photos).toHaveLength(1);
    expect(payload.stock_photos).toBeUndefined();
  });
});
