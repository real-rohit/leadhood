import { executeSaveLeadMemory } from './save-lead-memory.handler.js';
import { leadStates } from '../../../../../core/database/schema/leads.js';

describe('executeSaveLeadMemory', () => {
  function buildDeps() {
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
    const dbInner: any = { insert: jest.fn(() => chain) };
    return { deps: { db: { db: dbInner } }, insertCalls, onConflictCalls, dbInner };
  }

  const ctx = { leadId: 'lead-1' };

  it('rejects a missing/blank key', async () => {
    const { deps } = buildDeps();
    const result = await executeSaveLeadMemory(deps, ctx, JSON.stringify({ value: 'x' }));
    expect(result).toEqual({ success: false, error: expect.stringContaining('key') });
  });

  it('rejects a blank key (whitespace only)', async () => {
    const { deps } = buildDeps();
    const result = await executeSaveLeadMemory(deps, ctx, JSON.stringify({ key: '   ', value: 'x' }));
    expect(result.success).toBe(false);
  });

  it('skips (success, no write) a missing/null/empty value instead of erroring — matches the old handler', async () => {
    const { deps, dbInner } = buildDeps();
    for (const args of [
      { key: 'referral_source' },
      { key: 'referral_source', value: null },
      { key: 'referral_source', value: '' },
    ]) {
      const result = await executeSaveLeadMemory(deps, ctx, JSON.stringify(args));
      expect(result).toEqual({ success: true, message: 'Empty value skipped.', key: 'referral_source' });
    }
    expect(dbInner.insert).not.toHaveBeenCalled();
  });

  // Real data-hygiene logic reused from the old handler (sanitizeLeadMemoryValue) — would have
  // silently regressed without this, since it's not something the redesign decision touched.
  describe('sanitization reused from the old handler (field-extraction-validation.util.ts)', () => {
    it('drops an UNKNOWN/NOT_ASKED placeholder instead of storing it as a real fact', async () => {
      const { deps, dbInner } = buildDeps();
      const result = await executeSaveLeadMemory(
        deps,
        ctx,
        JSON.stringify({ key: 'referral_source', value: 'UNKNOWN' }),
      );
      expect(result).toEqual({ success: true, message: 'Empty value skipped.', key: 'referral_source' });
      expect(dbInner.insert).not.toHaveBeenCalled();
    });

    it('trims a string value before storing it', async () => {
      const { deps, insertCalls } = buildDeps();
      await executeSaveLeadMemory(
        deps,
        ctx,
        JSON.stringify({ key: 'warehouse_city', value: '  Kishangarh  ' }),
      );
      expect(insertCalls[0].facts.warehouse_city).toBe('Kishangarh');
    });

    it('filters empty entries out of an array value', async () => {
      const { deps, insertCalls } = buildDeps();
      await executeSaveLeadMemory(
        deps,
        ctx,
        JSON.stringify({ key: 'preferred_cities', value: ['Jaipur', '', '  ', 'Kishangarh'] }),
      );
      expect(insertCalls[0].facts.preferred_cities).toEqual(['Jaipur', 'Kishangarh']);
    });
  });

  it('writes a trimmed key/value pair into lead_states.facts via the same atomic jsonb upsert', async () => {
    const { deps, dbInner, insertCalls, onConflictCalls } = buildDeps();
    const result = await executeSaveLeadMemory(
      deps,
      ctx,
      JSON.stringify({ key: '  referral_source  ', value: 'Instagram ad' }),
    );
    expect(result).toEqual({ success: true, message: 'Saved referral_source.', key: 'referral_source' });
    expect(dbInner.insert).toHaveBeenCalledWith(leadStates);
    expect(insertCalls[0]).toEqual({ leadId: 'lead-1', facts: { referral_source: 'Instagram ad' } });
    expect(onConflictCalls[0].target).toBe(leadStates.leadId);
  });

  it('treats missing toolArgumentsJson as malformed rather than throwing', async () => {
    const { deps } = buildDeps();
    const result = await executeSaveLeadMemory(deps, ctx, undefined);
    expect(result.success).toBe(false);
  });
});
