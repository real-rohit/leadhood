import { executeUpdateLeadInfo } from './update-lead-info.handler.js';
import { leadStates } from '../../../../../core/database/schema/leads.js';
import type { ResolvedRequiredField } from '../resolve-required-fields.util.js';

describe('executeUpdateLeadInfo', () => {
  function buildDeps(opts?: { evaluate?: jest.Mock; state?: { facts?: any; extractedData?: any } }) {
    const insertCalls: any[] = [];
    const onConflictCalls: any[] = [];
    const chain: any = {
      values: jest.fn((v: any) => {
        insertCalls.push(v);
        return chain;
      }),
      onConflictDoUpdate: jest.fn((c: any) => {
        onConflictCalls.push(c);
        return Promise.resolve(undefined);
      }),
    };
    // No lead_states row yet: nothing is locked (R7 guard reads facts / extracted_data first).
    const selectChain: any = {
      from: () => selectChain,
      where: () => selectChain,
      limit: () => Promise.resolve(opts?.state ? [opts.state] : []),
    };
    const updateCalls: any[] = [];
    const updateChain: any = {
      set: jest.fn((v: any) => {
        updateCalls.push(v);
        return updateChain;
      }),
      where: jest.fn(() => Promise.resolve(undefined)),
    };
    const dbInner: any = {
      insert: jest.fn(() => chain),
      select: jest.fn(() => selectChain),
      update: jest.fn(() => updateChain),
    };
    const stageProgression = {
      evaluate: opts?.evaluate ?? jest.fn().mockResolvedValue('skipped'),
    };
    const logger = { warn: jest.fn() };
    return {
      deps: { db: { db: dbInner }, stageProgression, logger },
      insertCalls,
      onConflictCalls,
      dbInner,
      stageProgression,
      logger,
      updateCalls,
    };
  }

  function ctxWith(requiredFields: ResolvedRequiredField[] = []) {
    return { organizationId: 'org-1', leadId: 'lead-1', requiredFields };
  }

  const ctx = ctxWith();

  it('rejects malformed args (missing or non-object data)', async () => {
    const { deps } = buildDeps();
    const result = await executeUpdateLeadInfo(deps, ctx, JSON.stringify({}));
    expect(result).toEqual({ success: false, error: expect.stringContaining('data') });
  });

  it('rejects args.data that is an array, not an object', async () => {
    const { deps } = buildDeps();
    const result = await executeUpdateLeadInfo(deps, ctx, JSON.stringify({ data: ['x'] }));
    expect(result.success).toBe(false);
  });

  it('treats missing/empty toolArgumentsJson as malformed rather than throwing', async () => {
    const { deps } = buildDeps();
    const result = await executeUpdateLeadInfo(deps, ctx, undefined);
    expect(result.success).toBe(false);
  });

  it('drops undefined/null/empty-string fields and writes nothing when none remain', async () => {
    const { deps, dbInner } = buildDeps();
    const result = await executeUpdateLeadInfo(
      deps,
      ctx,
      JSON.stringify({ data: { budget: undefined, location: null, city: '' } }),
    );
    expect(result).toEqual({ success: true, message: 'No fields with a real value to save.', updatedKeys: [], saved: {} });
    expect(dbInner.insert).not.toHaveBeenCalled();
  });

  it('merges real-valued fields into lead_states.facts via an atomic jsonb upsert', async () => {
    const { deps, dbInner, insertCalls, onConflictCalls } = buildDeps();
    const result = await executeUpdateLeadInfo(
      deps,
      ctx,
      JSON.stringify({ data: { budgetRange: '5-10 lac', city: null } }),
    );
    expect(result).toEqual({
      success: true,
      message: 'Saved: budgetRange',
      updatedKeys: ['budgetRange'],
      saved: { budgetRange: '5-10 lac' },
    });
    expect(dbInner.insert).toHaveBeenCalledWith(leadStates);
    expect(insertCalls[0]).toEqual({ leadId: 'lead-1', facts: { budgetRange: '5-10 lac' } });
    expect(onConflictCalls[0].target).toBe(leadStates.leadId);
    expect(onConflictCalls[0].set.updatedAt).toBeInstanceOf(Date);
  });

  it('triggers stage progression with the memory_qualified signal after a successful save', async () => {
    const { deps, stageProgression } = buildDeps();
    await executeUpdateLeadInfo(deps, ctx, JSON.stringify({ data: { budgetRange: '5-10 lac' } }));
    expect(stageProgression.evaluate).toHaveBeenCalledWith('org-1', 'lead-1', {
      trigger: 'memory_qualified',
    });
  });

  it('still returns success and logs a warning when stage progression itself throws', async () => {
    const evaluate = jest.fn().mockRejectedValue(new Error('boom'));
    const { deps, logger } = buildDeps({ evaluate });
    const result = await executeUpdateLeadInfo(
      deps,
      ctx,
      JSON.stringify({ data: { budgetRange: '5-10 lac' } }),
    );
    expect(result.success).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  // These 4 tests cover real data-hygiene logic carried over from the old inline handler
  // (sanitizeExtractionPayload) — NOT part of the Goal Engine redesign, and would have silently
  // regressed if this handler had just kept its original naive "drop empty values" filter.
  describe('sanitization reused from the old handler (field-extraction-validation.util.ts)', () => {
    it('normalizes a customer refusal phrase to the DECLINED sentinel instead of storing raw text', async () => {
      const { deps, insertCalls } = buildDeps();
      const result = await executeUpdateLeadInfo(
        deps,
        ctxWith([{ key: 'budgetRange', label: 'Budget', type: 'string', source: 'stage' }]),
        JSON.stringify({ data: { budgetRange: "I don't have a fixed budget" } }),
      );
      expect(result.success).toBe(true);
      expect(insertCalls[0].facts.budgetRange).toBe('__DECLINED__');
    });

    it('rejects a value not in the field\'s strict enum instead of storing a hallucinated option', async () => {
      const { deps, dbInner } = buildDeps();
      const result = await executeUpdateLeadInfo(
        deps,
        ctxWith([
          {
            key: 'budgetRange',
            label: 'Budget',
            type: 'enum',
            enumValues: ['< 5 lac', '5-10 lac'],
            source: 'segment',
          },
        ]),
        JSON.stringify({ data: { budgetRange: 'a gazillion dollars' } }),
      );
      expect(result).toEqual({ success: true, message: 'No fields with a real value to save.', updatedKeys: [], saved: {} });
      expect(dbInner.insert).not.toHaveBeenCalled();
    });

    it('accepts a value that matches the strict enum', async () => {
      const { deps, insertCalls } = buildDeps();
      const result = await executeUpdateLeadInfo(
        deps,
        ctxWith([
          {
            key: 'budgetRange',
            label: 'Budget',
            type: 'enum',
            enumValues: ['< 5 lac', '5-10 lac'],
            source: 'segment',
          },
        ]),
        JSON.stringify({ data: { budgetRange: '5-10 lac' } }),
      );
      expect(result.success).toBe(true);
      expect(insertCalls[0].facts.budgetRange).toBe('5-10 lac');
    });

    it('rejects non-monetary text (a timeline phrase) in a price/budget-named field', async () => {
      const { deps, dbInner } = buildDeps();
      const result = await executeUpdateLeadInfo(
        deps,
        ctxWith([{ key: 'targetPrice', label: 'Target price', type: 'string', source: 'stage' }]),
        JSON.stringify({ data: { targetPrice: 'within 2 weeks' } }),
      );
      expect(result).toEqual({ success: true, message: 'No fields with a real value to save.', updatedKeys: [], saved: {} });
      expect(dbInner.insert).not.toHaveBeenCalled();
    });
  });

  it('R7: never overwrites a form value; saves the conflict instead', async () => {
    const { deps, dbInner, updateCalls } = buildDeps({
      state: { facts: { quantity_sqft: '3000–5000 sq.ft', _form_facts: ['quantity_sqft'] }, extractedData: {} },
    });
    const result = await executeUpdateLeadInfo(
      deps,
      ctxWith([{ key: 'quantity_sqft', label: 'Quantity', type: 'string' } as any]),
      JSON.stringify({ data: { quantity_sqft: '10000' } }),
    );
    expect(result).toMatchObject({ success: true, updatedKeys: [] });
    expect(dbInner.insert).not.toHaveBeenCalled();
    expect(dbInner.update).toHaveBeenCalledTimes(1);
    expect(updateCalls[0].facts).toBeDefined();
  });
});
