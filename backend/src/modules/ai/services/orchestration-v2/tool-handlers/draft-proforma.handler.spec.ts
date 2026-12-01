import { executeDraftProforma, parseDraftProformaArgs } from './draft-proforma.handler.js';

const ctx = { organizationId: 'org-1', leadId: 'lead-1', conversationId: 'conv-1', assignedUserId: 'user-1', leadName: 'Ravi' };

function deps(pi: Record<string, unknown> | Error) {
  return {
    proformas: {
      createAiDraft: jest.fn(pi instanceof Error ? () => Promise.reject(pi) : () => Promise.resolve(pi)),
    },
    tasks: { createAiInitiatedTask: jest.fn().mockResolvedValue({ id: 'task-1' }) },
  };
}

describe('draft_proforma tool', () => {
  it('keeps only items with a productId and drops bad quantities', () => {
    expect(
      parseDraftProformaArgs(
        JSON.stringify({ items: [{ productId: ' p1 ', quantity: 200, unit: 'sq ft' }, { quantity: 3 }, { productId: 'p2', quantity: -1 }], note: 'polished' }),
      ),
    ).toEqual({
      items: [
        { productId: 'p1', quantity: 200, unit: 'sq ft' },
        { productId: 'p2', quantity: undefined, unit: undefined },
      ],
      note: 'polished',
    });
  });

  it('makes a draft and gives the lead owner a task; never says it was sent', async () => {
    const d = deps({ created: true, id: 'pi-1', number: null, status: 'draft', grandTotal: '42000.00', currency: 'INR' });
    const res = await executeDraftProforma(d as any, ctx, JSON.stringify({ items: [{ productId: 'p1', quantity: 200 }] }));
    expect(d.proformas.createAiDraft).toHaveBeenCalledWith('org-1', 'lead-1', [{ productId: 'p1', quantity: 200, unit: undefined }]);
    expect(d.tasks.createAiInitiatedTask).toHaveBeenCalledWith(
      expect.objectContaining({ assignedUserId: 'user-1', leadId: 'lead-1', title: 'Check and send the draft PI to Ravi' }),
    );
    expect(res).toEqual({ success: true, message: expect.stringContaining('Do not say it was sent') });
  });

  it('reuses an open PI without a new task', async () => {
    const d = deps({ created: false, id: 'pi-0', number: 'PI-0042', status: 'sent', grandTotal: '1', currency: 'INR' });
    const res = await executeDraftProforma(d as any, ctx, '{"items":[]}');
    expect(d.tasks.createAiInitiatedTask).not.toHaveBeenCalled();
    expect(res).toEqual({ success: true, message: expect.stringContaining('already has PI PI-0042 (sent)') });
  });

  it('returns the error when no catalog product is known', async () => {
    const d = deps(new Error('No catalog product for this PI yet.'));
    expect(await executeDraftProforma(d as any, ctx, '{}')).toEqual({ success: false, error: 'No catalog product for this PI yet.' });
  });
});
