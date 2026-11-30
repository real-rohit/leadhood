import {
  DROPPED_TEMPLATE_VALUE,
  fillNamePlaceholder,
  fillTemplateBody,
  renderTemplateValues,
  resolveProductFallback,
  unsafeTemplateTextReason,
  variableSourcesForOrg,
  unsafeTemplateValuesReason,
  usableCustomerName,
} from './whatsapp-template.util.js';

/** Real approved bodies (Stone eXpert, 31 Oct 2026). */
const CALLBACK = 'Namaste {{customer_name}} ji,\nAapki {{product}} requirement {{agent_name}} ko di gayi hai, wo aapse jaldi sampark karenge.';
const REQ_CHECK = 'Namaste {{customer_name}} ji,\nAapne {{product}} ke liye enquiry ki thi. Sahi options bhejne ke liye bata dijiye ki material kis kaam ke liye chahiye?';
const INTL = 'Hello {{customer_name}},\nRegarding your {{product}} enquiry, please share the required quantity.';
const NEW_MATERIAL = 'Hello,\nReply to this message for a quotation based on your requirement.';

const vars = (body: string) => [...new Set([...body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))];

function render(body: string, ctx: Record<string, string | null>) {
  const v = vars(body);
  const { values } = renderTemplateValues(v, {}, ctx, body);
  return { values, text: fillTemplateBody(body, v, values) };
}

describe('template variable fallback (31 Oct 2026)', () => {
  it.each([
    ['9829012345'],
    ['+91 98290 12345'],
    ['Lead 1234'],
    ['lead #88'],
    ['WhatsApp Contact'],
    ['WhatsApp User'],
    ['Customer 12'],
    ['New Lead'],
    ['Sir/Madam'],
    ['[Name]'],
    ['🙏'],
    ['~ 98290 12345'],
  ])('"%s" is not a usable name', (name) => {
    expect(usableCustomerName(name)).toBeNull();
  });

  it('keeps real names', () => {
    expect(usableCustomerName('Rahul Mehta')).toBe('Rahul Mehta');
    expect(usableCustomerName('Shree Ram Stones')).toBe('Shree Ram Stones');
    expect(usableCustomerName('Leadership Interiors')).toBe('Leadership Interiors');
  });

  it('drops a missing name: "Namaste ji," not "Namaste Sir/Madam ji,"', () => {
    const out = render(REQ_CHECK, { customer_name: 'Lead 1234', product: 'Alaska Gold Granite' });
    expect(out.values[0]).toBe(DROPPED_TEMPLATE_VALUE);
    expect(out.text.startsWith('Namaste ji,\n')).toBe(true);
    expect(out.text).toContain('Aapne Alaska Gold Granite ke liye');
    expect(unsafeTemplateTextReason(out.text, REQ_CHECK)).toBeNull();
  });

  it('empty product, no org text → "product" where the sentence needs a word', () => {
    const out = render(REQ_CHECK, { customer_name: 'Rahul', product: null });
    expect(out.text).toContain('Namaste Rahul ji,');
    expect(out.text).toContain('Aapne product ke liye enquiry ki thi');
  });

  it('empty product, no org text, before "enquiry" → dropped: "Regarding your enquiry"', () => {
    const out = render(INTL, { customer_name: 'John', product: null });
    expect(out.text).toContain('Regarding your enquiry');
  });

  it('empty product before "requirement" is dropped: "Aapki requirement Priya ko di gayi"', () => {
    const out = render(CALLBACK, { customer_name: null, product: null, agent_name: 'Priya' });
    expect(out.values[1]).toBe(DROPPED_TEMPLATE_VALUE);
    expect(out.text).toContain('Namaste ji,');
    expect(out.text).toContain('Aapki requirement Priya ko di gayi hai');
    expect(out.text).not.toMatch(/your requirement|requirement requirement|Sir\/Madam/);
    expect(unsafeTemplateTextReason(out.text, CALLBACK)).toBeNull();
  });

  it('English greeting without a name has no stray space', () => {
    const out = render(INTL, { customer_name: '', product: '' });
    expect(out.text.startsWith('Hello,\n')).toBe(true);
    expect(out.text).toContain('Regarding your enquiry');
  });

  it('every value sent to Meta is non-empty', () => {
    const out = render(CALLBACK, { customer_name: null, product: null, agent_name: null });
    expect(out.values.every((v) => v.length > 0)).toBe(true);
  });

  describe('final guard', () => {
    it('blocks phrases the values put in', () => {
      expect(unsafeTemplateTextReason('Aapki your requirement requirement Priya ko', CALLBACK)).toBe('your requirement');
      expect(unsafeTemplateTextReason('Aapki Granite requirement requirement', CALLBACK)).toBe('requirement requirement');
      expect(unsafeTemplateTextReason('Namaste [Name] ji,', REQ_CHECK)).toBe('[Name]');
      expect(unsafeTemplateTextReason('Size nullxnull ready', REQ_CHECK)).toBe('nullxnull');
      expect(unsafeTemplateTextReason('Namaste Sir/Madam ji,', REQ_CHECK)).toBe('Sir/Madam ji');
    });

    it('does not block an approved body that already says "your requirement"', () => {
      expect(unsafeTemplateTextReason(NEW_MATERIAL, NEW_MATERIAL)).toBeNull();
    });

    it('checks bare broadcast values', () => {
      expect(unsafeTemplateValuesReason(['Rahul', 'your requirement'])).toBe('your requirement');
      expect(unsafeTemplateValuesReason(['Rahul', 'Alaska White'])).toBeNull();
    });
  });

  it('broadcast {name} placeholder drops a missing name', () => {
    expect(fillNamePlaceholder('{name}', 'Rahul')).toBe('Rahul');
    expect(fillNamePlaceholder('{name}', '')).toBe(DROPPED_TEMPLATE_VALUE);
    expect(fillNamePlaceholder('{name} ji', '')).toBe('ji');
    expect(fillNamePlaceholder('Dear {name},', '')).toBe('Dear,');
  });

  describe('product fallback per org', () => {
    it('saved text → else top category → else none', () => {
      expect(resolveProductFallback({ templateProductFallback: ' Sofa  sets ' }, 'Tiles')).toEqual({ productFallback: 'Sofa sets', source: 'setting' });
      expect(resolveProductFallback({}, 'Tiles')).toEqual({ productFallback: 'Tiles', source: 'category' });
      expect(resolveProductFallback({ templateProductFallback: 'your requirement' }, 'Tiles')).toEqual({ productFallback: 'Tiles', source: 'category' });
      expect(resolveProductFallback({ templateProductFallback: '  ' }, null)).toEqual({ productFallback: null, source: 'none' });
      expect(resolveProductFallback({}, '1234')).toEqual({ productFallback: null, source: 'none' });
    });

    it("an empty product uses the org's text, and still drops before \"requirement\"", () => {
      const v = vars(REQ_CHECK);
      const { values } = renderTemplateValues(v, {}, { customer_name: 'Rahul', product: null }, REQ_CHECK, 'Tiles');
      expect(fillTemplateBody(REQ_CHECK, v, values)).toContain('Aapne Tiles ke liye enquiry ki thi');
      const c = vars(CALLBACK);
      const cb = renderTemplateValues(c, {}, { product: null, agent_name: 'Priya' }, CALLBACK, 'Tiles');
      expect(cb.values[1]).toBe(DROPPED_TEMPLATE_VALUE);
    });

    it("the lead's own product wins over the org text", () => {
      const v = vars(REQ_CHECK);
      const { values } = renderTemplateValues(v, {}, { product: 'Alaska Gold Granite' }, REQ_CHECK, 'Tiles');
      expect(values).toContain('Alaska Gold Granite');
    });

    it('template screens show the org text as the product fallback', () => {
      expect(variableSourcesForOrg('Tiles').find((s) => s.key === 'product')?.fallback).toBe('Tiles');
      expect(variableSourcesForOrg(null).find((s) => s.key === 'product')?.fallback).toBe('');
    });
  });
});
