import {
  applyDefaults,
  brokenRules,
  checkFormSetup,
  duplicateKey,
  formCard,
  parseDate,
  parseFormValues,
  parseNumber,
  pickFormForText,
  validateFieldAiMeta,
  validateFormAiSettings,
} from './form-ai.util.js';
import { FORM_TEMPLATES } from './form-templates.js';
import { normalizeOpsAi } from './ops-ai-settings.js';
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

const fields: OpsFieldDefinition[] = [
  { key: 'item', label: 'Item', type: 'text', aliases: ['maal', 'particular'] },
  { key: 'qty', label: 'Quantity', type: 'number', unit: 'pcs' },
  { key: 'status', label: 'Status', type: 'select', options: ['Open', 'Final'], optionAliases: { Final: ['pakka', 'done'] } },
  { key: 'order_date', label: 'Order date', type: 'date' },
  { key: 'delivery_date', label: 'Delivery date', type: 'date' },
  { key: 'state', label: 'State', type: 'select', options: ['Gujarat', 'Rajasthan'] },
  { key: 'city', label: 'City', type: 'select', options: ['Surat', 'Jaipur'], optionsFrom: { field: 'state', map: { Gujarat: ['Surat'], Rajasthan: ['Jaipur'] } } },
];

describe('form-ai util', () => {
  it('reads loose numbers', () => {
    expect(parseNumber('12k')).toBe(12000);
    expect(parseNumber('1.5 lakh')).toBe(150000);
    expect(parseNumber('2 dzn')).toBe(24);
    expect(parseNumber('paanch')).toBe(5);
    expect(parseNumber('₹1,200')).toBe(1200);
    expect(parseNumber('abc')).toBeNull();
  });

  it('reads day-first dates', () => {
    expect(parseDate('24/11/2026')).toBe('2026-11-24');
    expect(parseDate('5-1-26')).toBe('2026-01-05');
    expect(parseDate('2026-11-24')).toBe('2026-11-24');
    expect(parseDate('32/1/2026')).toBeNull();
  });

  it('maps names, numbers and option words and marks guesses', () => {
    const r = parseFormValues(fields, { maal: 'Granite', Quantity: '2k', status: 'pakka', nope: 1 });
    expect(r.values).toEqual({ item: 'Granite', qty: 2000, status: 'Final' });
    expect(r.guessed).toEqual(expect.arrayContaining(['item', 'qty', 'status']));
    expect(r.problems).toEqual([{ key: 'nope', what: 'No question with this name' }]);
  });

  it('keeps dependent options to the parent answer', () => {
    expect(parseFormValues(fields, { state: 'Gujarat', city: 'Jaipur' }).problems).toEqual([
      { key: 'city', what: 'Not one of the options' },
    ]);
    expect(parseFormValues(fields, { state: 'Gujarat', city: 'surat' }).values.city).toBe('Surat');
  });

  it('checks rules across answers', () => {
    const rules = [{ left: 'delivery_date', op: 'gte' as const, right: '@order_date', message: 'Delivery before order' }];
    expect(brokenRules(rules, { order_date: '2026-11-24', delivery_date: '2026-11-20' })).toEqual(['Delivery before order']);
    expect(brokenRules(rules, { order_date: '2026-11-24', delivery_date: '2026-11-25' })).toEqual([]);
    expect(brokenRules([{ left: 'item', op: 'required_if', right: '@qty', message: 'Item needed' }], { qty: 3 })).toEqual(['Item needed']);
  });

  it('fills defaults only when empty', () => {
    const now = new Date('2026-11-24T10:00:00Z');
    const f: OpsFieldDefinition[] = [{ key: 'd', label: 'D', type: 'date', defaultValue: 'today' }];
    expect(applyDefaults(f, {}, now)).toEqual({ d: '2026-11-24' });
    expect(applyDefaults(f, { d: '2026-01-01' }, now)).toEqual({ d: '2026-01-01' });
  });

  it('builds a duplicate key', () => {
    expect(duplicateKey({ keys: ['item', 'qty'] }, { item: ' Granite ', qty: 2 })).toBe('granite|2');
    expect(duplicateKey({ keys: ['item'] }, {})).toBeNull();
  });

  it('validates AI metadata', () => {
    expect(() => validateFieldAiMeta(fields)).not.toThrow();
    expect(() => validateFieldAiMeta([{ key: 'a', label: 'A', type: 'select', options: ['x'], optionAliases: { y: ['z'] } }])).toThrow();
    expect(() => validateFormAiSettings({ rules: [{ left: 'nope', op: 'eq', right: 1, message: 'm' }] }, fields)).toThrow();
    expect(() => validateFormAiSettings({ duplicateCheck: { keys: ['item'], windowDays: 7 } }, fields)).not.toThrow();
  });

  it('makes a compact card and a setup to-do list', () => {
    const card = formCard({ id: 'f1', name: 'Orders', fields });
    expect(card.fields[0]).toEqual({ key: 'item', label: 'Item', type: 'text', names: ['maal', 'particular'] });
    const check = checkFormSetup({ name: 'Orders', fields: [{ key: 'd', label: 'Date', type: 'text' }] });
    expect(check.issues.some((i) => i.what.includes('date type'))).toBe(true);
    expect(check.score).toBeLessThan(100);
  });

  it('picks a form by keywords', () => {
    const forms = [
      { id: 'g', name: 'Gate pass', fields: [{ key: 'v', label: 'Vehicle number', type: 'text' as const }], settings: { aiPurpose: 'truck enters or leaves the gate' } },
      { id: 'q', name: 'Quality check', fields: [{ key: 'l', label: 'Lot', type: 'text' as const }] },
    ];
    const r = pickFormForText(forms, 'GJ01 truck left the gate, vehicle number GJ01AB1234');
    expect(r.best?.formId).toBe('g');
    expect(r.sure).toBe(true);
  });

  it('ships valid templates', () => {
    for (const t of FORM_TEMPLATES) {
      expect(() => validateFieldAiMeta(t.fields)).not.toThrow();
      expect(() => validateFormAiSettings(t.settings, t.fields)).not.toThrow();
    }
  });

  it('defaults the MCP tool list to full and ignores removed switches', () => {
    expect(normalizeOpsAi(undefined)).toEqual({ mcpToolMode: 'full' });
    expect(normalizeOpsAi({ mcpToolMode: 'compact', photoOcr: true })).toEqual({ mcpToolMode: 'compact' });
  });
});
