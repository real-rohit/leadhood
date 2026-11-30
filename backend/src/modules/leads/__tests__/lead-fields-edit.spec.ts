import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { PgDialect } from 'drizzle-orm/pg-core';
import { LeadsService } from '../leads.service.js';
import {
  LeadFieldIndex,
  STARTER_LEAD_FIELDS,
} from '../utils/lead-fields.util.js';

const dialect = new PgDialect();
const render = (s: any) => dialect.sqlToQuery(s);

function setup(opts: { existingFacts?: Record<string, unknown> | null; index?: LeadFieldIndex } = {}) {
  const service = Object.create(LeadsService.prototype) as LeadsService;
  const inserts: { values: any; conflict?: any }[] = [];
  const selectChain: any = {
    from: () => selectChain,
    where: () => selectChain,
    limit: () =>
      Promise.resolve(opts.existingFacts === null ? [] : [{ facts: opts.existingFacts ?? {} }]),
  };
  (service as any).databaseService = {
    db: {
      select: jest.fn(() => selectChain),
      insert: jest.fn(() => ({
        values: (values: any) => {
          const entry: { values: any; conflict?: any } = { values };
          inserts.push(entry);
          const p: any = Promise.resolve(undefined);
          p.onConflictDoUpdate = (cfg: any) => {
            entry.conflict = cfg;
            return Promise.resolve(undefined);
          };
          return p;
        },
      })),
    },
  };
  (service as any).leadFields = {
    index: jest.fn().mockResolvedValue(opts.index ?? new LeadFieldIndex(STARTER_LEAD_FIELDS)),
  };
  (service as any).logger = { warn: jest.fn(), log: jest.fn() };
  (service as any).getLeadCore = jest.fn().mockResolvedValue({ id: 'lead-1' });
  (service as any).findOne = jest.fn().mockResolvedValue({ id: 'lead-1' });
  (service as any).update = jest.fn().mockResolvedValue({ id: 'lead-1' });
  (service as any).stageProgression = {
    reevaluateAfterLeadInfoChanged: jest.fn().mockResolvedValue(undefined),
  };
  // inserts[0] = lead_states upsert (when facts change), last = lead activity
  const factsUpsert = () => inserts.find((i) => i.conflict);
  return { service, inserts, factsUpsert };
}

describe('LeadsService.partitionLeadFields', () => {
  const partition = (service: LeadsService, values: Record<string, unknown>) =>
    (service as any).partitionLeadFields('org-1', values);

  it('rejects keys that are not Lead Fields (and signals) with a 400', async () => {
    const { service } = setup();
    await expect(partition(service, { favouriteColour2: 'red' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(partition(service, { price_shared: true })).rejects.toThrow(
      /Not in Lead Fields: price_shared/,
    );
  });

  it('maps aliases to org keys, column fields to columns, empty values to clear', async () => {
    const { service } = setup();
    const out = await partition(service, {
      contact_name: '  Ravi  ',
      emailId: 'r@x.in',
      location: ' Jaipur ',
      budget: '',
      requirementSqft: 1200,
    });
    expect(out.columns).toEqual({ name: 'Ravi', email: 'r@x.in' });
    expect(out.set).toEqual({ city: 'Jaipur', quantity_sqft: 1200 });
    expect(out.clear).toEqual(['budget']);
  });

  it('never clears name or phone, but clears email / company', async () => {
    const { service } = setup();
    const out = await partition(service, { name: '', phone: null, email: '', company: '  ' });
    expect(out.columns).toEqual({ email: null, company: null });
    expect(out.set).toEqual({});
    expect(out.clear).toEqual([]);
  });
});

describe('LeadsService.saveLeadFieldFacts', () => {
  it('sets facts and marks them human-confirmed, keeping existing marks', async () => {
    const { service, factsUpsert } = setup({
      existingFacts: { budget: '5L', human_confirmed_facts: ['budget'] },
    });
    await (service as any).saveLeadFieldFacts('lead-1', { city: 'Jaipur' }, [], 'user-1');
    const upsert = factsUpsert()!;
    expect(upsert.values.leadId).toBe('lead-1');
    expect(upsert.values.facts).toMatchObject({
      city: 'Jaipur',
      human_confirmed_by: 'user-1',
      human_confirmed_at: expect.any(String),
    });
    expect(upsert.values.facts.human_confirmed_facts.sort()).toEqual(['budget', 'city']);
    const { sql, params } = render(upsert.conflict.set.facts);
    expect(sql).toContain('||');
    expect(sql).not.toMatch(/ - \$\d+::text/);
    const json = params.find((p) => typeof p === 'string' && p.startsWith('{"')) as string;
    expect(JSON.parse(json)).toMatchObject({ city: 'Jaipur' });
    // R7: setting a field settles an open form/chat conflict on it.
    expect(params).toContain('{_field_conflicts,city}');
  });

  it('clearing removes the key and its confirmation mark', async () => {
    const { service, factsUpsert } = setup({
      existingFacts: { budget: '5L', city: 'Pune', human_confirmed_facts: ['budget', 'city'] },
    });
    await (service as any).saveLeadFieldFacts('lead-1', {}, ['budget'], null);
    const upsert = factsUpsert()!;
    expect(upsert.values.facts.human_confirmed_facts).toEqual(['city']);
    expect(upsert.values.facts).not.toHaveProperty('human_confirmed_by');
    const { sql, params } = render(upsert.conflict.set.facts);
    expect(sql).toMatch(/ - \$\d+::text/);
    expect(params).toContain('budget');
  });
});

describe('LeadsService.updateLeadFields', () => {
  it('400 when nothing is given', async () => {
    const { service } = setup();
    await expect(
      service.updateLeadFields('org-1', 'user-1', 'lead-1', {}),
    ).rejects.toThrow('No lead fields provided');
  });

  it('400 on an unknown key, before anything is written', async () => {
    const { service, inserts } = setup();
    await expect(
      service.updateLeadFields('org-1', 'user-1', 'lead-1', { city: 'Jaipur', nope: 'x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(inserts).toHaveLength(0);
    expect((service as any).update).not.toHaveBeenCalled();
  });

  it('column fields go through update(); facts are saved; activity is logged', async () => {
    const { service, inserts, factsUpsert } = setup();
    await service.updateLeadFields('org-1', 'user-1', 'lead-1', {
      contact_name: 'Ravi',
      company: 'Ravi Builders',
      location: 'Jaipur',
    });
    expect((service as any).update).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      'lead-1',
      { name: 'Ravi', company: 'Ravi Builders' },
      undefined,
    );
    expect(factsUpsert()!.values.facts).toMatchObject({ city: 'Jaipur' });
    expect(factsUpsert()!.values.facts).not.toHaveProperty('name');
    const activity = inserts[inserts.length - 1].values;
    expect(activity).toMatchObject({
      type: 'lead_updated',
      metadata: expect.objectContaining({
        source: 'lead_fields_edit',
        set: { city: 'Jaipur' },
        columns: { name: 'Ravi', company: 'Ravi Builders' },
      }),
    });
    expect((service as any).stageProgression.reevaluateAfterLeadInfoChanged).toHaveBeenCalledWith(
      'org-1',
      'lead-1',
    );
  });

  it('only column fields → no facts write', async () => {
    const { service, factsUpsert } = setup();
    await service.updateLeadFields('org-1', 'user-1', 'lead-1', { email: 'a@b.co' });
    expect(factsUpsert()).toBeUndefined();
    expect((service as any).update).toHaveBeenCalled();
  });
});

describe('LeadsService.hasBudgetCondition', () => {
  it('uses the budget-role field (key + aliases) across every store, plus deal value', async () => {
    const { service } = setup();
    const { sql, params } = render(await (service as any).hasBudgetCondition('org-1'));
    expect(sql).toContain('"lead_states"."facts"');
    expect(sql).toContain('"lead_states"."extracted_data"');
    expect(sql).toContain('"leads"."customer_data"');
    expect(sql).toContain('"leads"."ai_memory"');
    expect(sql).toContain('"leads"."value"');
    expect(params).toEqual(
      expect.arrayContaining(['budget', 'budgetRange', 'target_price', '__DECLINED__', '__NOT_RELEVANT__']),
    );
  });

  it('follows the org key when the budget field is renamed', async () => {
    const index = new LeadFieldIndex(
      STARTER_LEAD_FIELDS.map((f) =>
        f.role === 'budget' ? { ...f, key: 'deal_budget', aliases: ['budget'] } : f,
      ),
    );
    const { service } = setup({ index });
    const { params } = render(await (service as any).hasBudgetCondition('org-1'));
    expect(params).toEqual(expect.arrayContaining(['deal_budget', 'budget']));
    expect(params).not.toContain('budgetRange');
  });

  it('falls back to the old extracted_data / ai_memory check without a budget-role field', async () => {
    const index = new LeadFieldIndex(STARTER_LEAD_FIELDS.filter((f) => f.role !== 'budget'));
    const { service } = setup({ index });
    const { sql } = render(await (service as any).hasBudgetCondition('org-1'));
    expect(sql).toContain('jsonb_exists("lead_states"."extracted_data", \'budget\')');
    expect(sql).toContain('jsonb_exists("leads"."ai_memory", \'budget\')');
    expect(sql).not.toContain('"lead_states"."facts"');
  });
});

describe('LeadsService lead list free-text search', () => {
  it('searches lead_states.facts as well as extracted_data', async () => {
    const { service } = setup();
    const { conditions } = await service.collectLeadListConditions('org-1', {
      search: 'statuario',
    } as any);
    const rendered = conditions.map((c: any) => render(c).sql).join('\n');
    expect(rendered).toContain('ls.extracted_data::text ILIKE');
    expect(rendered).toContain('ls.facts::text ILIKE');
  });
});
