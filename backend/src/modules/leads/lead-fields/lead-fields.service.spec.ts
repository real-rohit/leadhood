import { BadRequestException } from '@nestjs/common';
import { PgDialect } from 'drizzle-orm/pg-core';
import { LeadFieldsService, PRICE_PATTERN } from './lead-fields.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { leads } from '../../../core/database/schema/leads.js';
import { STARTER_LEAD_FIELDS } from '../utils/lead-fields.util.js';

const dialect = new PgDialect();

/** Drizzle-ish mock: every chain step returns itself and the chain resolves to the table's rows. */
function makeDb(opts: {
  settings?: Record<string, unknown> | null;
  leadRows?: unknown[];
  executeRows?: unknown[];
}) {
  const rowsFor = (table: unknown) =>
    table === organizations
      ? [{ settings: opts.settings ?? {} }]
      : table === leads
        ? (opts.leadRows ?? [])
        : [];
  const select = jest.fn(() => ({
    from: (table: unknown) => {
      const chain: any = {
        then: (resolve: any, reject: any) =>
          Promise.resolve(rowsFor(table)).then(resolve, reject),
      };
      for (const k of ['where', 'limit', 'leftJoin', 'orderBy']) chain[k] = () => chain;
      return chain;
    },
  }));
  const execute = jest.fn().mockResolvedValue({ rows: opts.executeRows ?? [] });
  return { db: { select, execute } };
}

const savedSettings = (fields = STARTER_LEAD_FIELDS) => ({
  leadFields: { fields, savedAt: '2026-10-01T00:00:00.000Z' },
});

describe('LeadFieldsService', () => {
  describe('signals', () => {
    it('one query: outbound (user/ai, non-internal, not deleted) messages since the lead was created + sent quotes', async () => {
      const db = makeDb({
        executeRows: [
          { first_reply_sent: true, product_shared: false, price_shared: true, quote_sent: null },
        ],
      });
      const service = new LeadFieldsService(db as any);

      const out = await service.signals('lead-1');

      expect(out).toEqual({
        first_reply_sent: true,
        product_shared: false,
        price_shared: true,
        quote_sent: false,
      });
      expect(db.db.execute).toHaveBeenCalledTimes(1);
      const { sql, params } = dialect.sqlToQuery(db.db.execute.mock.calls[0][0]);
      expect(params).toEqual(['lead-1', PRICE_PATTERN]);
      const flat = sql.replace(/\s+/g, ' ');
      expect(flat).toContain('m.created_at >= l.created_at');
      expect(flat).toContain('m.deleted_at IS NULL');
      expect(flat).toContain('m.is_internal = false');
      expect(flat).toContain("m.sender_type IN ('user', 'ai')");
      expect(flat).toContain("out.metadata->>'mediaType' IN ('image', 'video')");
      expect(flat).toMatch(/out\.content ~\* \$2/);
      expect(flat).toContain('proforma_invoices');
      expect(flat).toContain("p.status IN ('sent', 'viewed', 'accepted', 'rejected')");
      expect(flat).toContain('AS first_reply_sent');
      expect(flat).toContain('AS quote_sent');
    });

    it('no row → every signal false (drivers returning a bare array too)', async () => {
      const db = makeDb({});
      db.db.execute.mockResolvedValue([]);
      const service = new LeadFieldsService(db as any);
      expect(await service.signals('lead-1')).toEqual({
        first_reply_sent: false,
        product_shared: false,
        price_shared: false,
        quote_sent: false,
      });
    });
  });

  describe('roleValuesForLeads', () => {
    it('maps each lead to its role fields (label + display value) across stores, skipping declined / false', async () => {
      const db = makeDb({
        settings: savedSettings(),
        leadRows: [
          {
            id: 'lead-1',
            name: 'Ravi',
            customerData: { customerCity: 'Ajmer' },
            aiMemory: { budget: '5L' },
            facts: { city: 'Jaipur', quantity_sqft: 1200, timeline: '__DECLINED__' },
            extractedData: { property_type: 'Italian marble' },
          },
          { id: 'lead-2', name: 'Asha', facts: null, extractedData: null },
        ],
      });
      const service = new LeadFieldsService(db as any);

      const out = await service.roleValuesForLeads('org-1', ['lead-1', 'lead-2', 'lead-1', '']);

      expect(out.get('lead-1')).toEqual({
        city: { key: 'city', label: 'City', value: 'Jaipur' },
        quantity: { key: 'quantity_sqft', label: 'Quantity (sqft)', value: '1200' },
        material: { key: 'material', label: 'Material', value: 'Italian marble' },
        budget: { key: 'budget', label: 'Budget', value: '5L' },
      });
      expect(out.get('lead-2')).toEqual({});
    });

    it('no ids → no query', async () => {
      const db = makeDb({});
      const service = new LeadFieldsService(db as any);
      expect((await service.roleValuesForLeads('org-1', [])).size).toBe(0);
      expect(db.db.select).not.toHaveBeenCalled();
    });
  });

  describe('assertKnownKeys', () => {
    it('allows anything while the org has not saved a dictionary', async () => {
      const service = new LeadFieldsService(makeDb({ settings: {} }) as any);
      await expect(
        service.assertKnownKeys('org-1', ['totally_new_key']),
      ).resolves.toBeUndefined();
    });

    it('rejects unknown keys once the dictionary is saved', async () => {
      const service = new LeadFieldsService(makeDb({ settings: savedSettings() }) as any);
      await expect(
        service.assertKnownKeys('org-1', ['city', 'totally_new_key', 'totally_new_key']),
      ).rejects.toThrow(new BadRequestException(
        'Not in Lead Fields: totally_new_key. Add them in AI Orchestration → Lead Fields first, or use an existing field.',
      ).message);
    });

    it('accepts field keys, aliases (any case) and signals', async () => {
      const service = new LeadFieldsService(makeDb({ settings: savedSettings() }) as any);
      await expect(
        service.assertKnownKeys('org-1', ['city', 'customerCity', 'REQUIREMENTSQFT', 'price_shared', 'quote_sent']),
      ).resolves.toBeUndefined();
    });
  });
});
