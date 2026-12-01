import 'reflect-metadata';
import {
  ImportLeadsDto,
  resolveImportPriority,
} from '../leads/dto/import-leads.dto.js';
import { CreateBroadcastDto } from '../broadcasts/dto/broadcast.dto.js';
import {
  IMPORT_LEADS_DESCRIPTION,
  IMPORT_LEADS_SCHEMA,
  validateImportExtraFields,
  validateMcpDto,
} from './mcp-upload.schemas.js';
const instance = '11111111-1111-4111-8111-111111111111';
describe('MCP upload and broadcast validation', () => {
  it('accepts a 70000-row import across bounded requests, preserving every row and field', async () => {
    let validated = 0;
    for (let offset = 0; offset < 70000; offset += 1000) {
      const rows = Array.from({ length: 1000 }, (_, i) => ({
        phone: String(919000000000 + offset + i),
        name: `Lead ${offset + i}`,
        leadType: 'Dealer',
        extraFields: { district: 'Jaipur' },
      }));
      const dto = await validateMcpDto(ImportLeadsDto, { rows, dryRun: true });
      expect(dto.rows[999]).toEqual(rows[999]);
      validated += dto.rows.length;
    }
    expect(validated).toBe(70000);
  });
  it('rejects empty, oversized and invalid imports before service mutation', async () => {
    await expect(
      validateMcpDto(ImportLeadsDto, { rows: [] }),
    ).rejects.toThrow();
    await expect(
      validateMcpDto(ImportLeadsDto, {
        rows: Array.from({ length: 10001 }, () => ({ phone: '919000000000' })),
      }),
    ).rejects.toThrow();
    await expect(
      validateMcpDto(ImportLeadsDto, { rows: [{ phone: 123 }] }),
    ).rejects.toThrow();
    await expect(
      validateMcpDto(ImportLeadsDto, {
        rows: [{ phone: '123' }],
        assignedUserId: 'wrong',
      }),
    ).rejects.toThrow();
  });
  it('documents every supported field, mapping boundaries, mixed types and duplicate behavior', () => {
    for (const field of Object.values(IMPORT_LEADS_SCHEMA.properties))
      expect(field.description.length).toBeGreaterThan(20);
    for (const field of Object.values(
      IMPORT_LEADS_SCHEMA.properties.rows.items.properties,
    ))
      expect(field.description.length).toBeGreaterThan(20);
    expect(IMPORT_LEADS_DESCRIPTION).toContain('SaaS prospect');
    expect(IMPORT_LEADS_DESCRIPTION).toContain('extraFields');
    expect(IMPORT_LEADS_DESCRIPTION).toContain('not updated');
    expect(
      IMPORT_LEADS_SCHEMA.properties.reassignDuplicates.description,
    ).toContain('CLEARS');
  });
  it('rejects custom fields that the importer would otherwise truncate or flatten silently', () => {
    expect(() =>
      validateImportExtraFields([
        {
          extraFields: {
            Budget: '₹5 lakh',
            Notes: 'Call later',
            Requirements: '{"seats":25}',
          },
        },
      ]),
    ).not.toThrow();
    for (const extraFields of [
      Object.fromEntries(
        Array.from({ length: 41 }, (_, i) => [`Field ${i}`, 'value']),
      ),
      { ['x'.repeat(81)]: 'value' },
      { Notes: 'x'.repeat(2001) },
      { Notes: { hidden: 'would become [object Object]' } },
      { Budget: 50000 },
    ])
      expect(() => validateImportExtraFields([{ extraFields }])).toThrow();
  });
  it('accepts native per-row priority overrides and validates the fixed CRM choices', async () => {
    const dto = await validateMcpDto(ImportLeadsDto, {
      priority: 'high',
      rows: [
        { phone: '919876543210', priority: 'urgent' },
        { phone: '919876543211' },
      ],
    });
    expect(resolveImportPriority(dto.rows[0].priority, dto.priority)).toBe(
      'urgent',
    );
    expect(resolveImportPriority(dto.rows[1].priority, dto.priority)).toBe(
      'high',
    );
    expect(resolveImportPriority()).toBe('medium');
    await expect(
      validateMcpDto(ImportLeadsDto, {
        rows: [{ phone: '919876543210', priority: 'hot' }],
      }),
    ).rejects.toThrow();
    await expect(
      validateMcpDto(ImportLeadsDto, {
        priority: 'critical',
        rows: [{ phone: '919876543210' }],
      }),
    ).rejects.toThrow();
  });
  it('preserves full broadcast configuration and rejects unsafe quota values', async () => {
    const args = {
      name: 'Stock',
      messageBody: 'New stock',
      channels: [
        {
          whatsappInstanceId: instance,
          startTime: '09:00',
          endTime: '18:00',
          gapMinSeconds: 20,
          gapMaxSeconds: 40,
          maxPerDay: 500,
        },
      ],
      productIds: [instance],
      leadQuery: { tag: 'dealer' },
      messageMode: 'variants',
      variants: [{ body: 'See our stock', productId: instance }],
      timezoneMode: 'strict',
      strictTimezone: 'Asia/Kolkata',
      allowOverflow: true,
    };
    expect(await validateMcpDto(CreateBroadcastDto, args)).toMatchObject(args);
    await expect(
      validateMcpDto(CreateBroadcastDto, {
        ...args,
        channels: [{ whatsappInstanceId: instance, maxPerDay: 50001 }],
      }),
    ).rejects.toThrow();
    await expect(
      validateMcpDto(CreateBroadcastDto, { name: 'Stock', messageBody: 'Hi' }),
    ).rejects.toThrow();
  });
});
