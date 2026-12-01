import {
  buildCollectModePromptBlock,
  buildCollectModeValidationRule,
  collectModeAllowsTool,
  isSellMode,
  normalizeAiPurpose,
  resolveReplyMode,
  supportModeAllowsTool,
  buildSupportModePromptBlock,
  normalizeCustomerTypeMode,
} from './customer-type-mode.util.js';

describe('customer type mode', () => {
  it('defaults anything unknown to sell', () => {
    expect(normalizeCustomerTypeMode(undefined)).toBe('sell');
    expect(normalizeCustomerTypeMode(null)).toBe('sell');
    expect(normalizeCustomerTypeMode('SELL')).toBe('sell');
    expect(normalizeCustomerTypeMode('procurement')).toBe('sell');
    expect(normalizeCustomerTypeMode(' collect ')).toBe('collect');
    expect(normalizeCustomerTypeMode('ignore')).toBe('ignore');
  });

  it('isSellMode is true only for sell', () => {
    expect(isSellMode('sell')).toBe(true);
    expect(isSellMode(undefined)).toBe(true);
    expect(isSellMode('collect')).toBe(false);
    expect(isSellMode('ignore')).toBe(false);
  });

  it('collect mode keeps only non-sales tools', () => {
    for (const t of ['update_lead_info', 'save_lead_memory', 'record_vendor_offering', 'escalate_to_human', 'schedule_task']) {
      expect(collectModeAllowsTool(t)).toBe(true);
    }
    for (const t of ['search_products', 'draft_proforma', 'draft_product_enquiry', 'schedule_followup', 'park_for_later', 'share_marketing_material']) {
      expect(collectModeAllowsTool(t)).toBe(false);
    }
  });

  it('prompt block names the type and company and forbids selling', () => {
    const block = buildCollectModePromptBlock({ typeLabel: 'Vendor / Supplier', companyName: 'Stone eXpert' });
    expect(block).toContain('"Vendor / Supplier"');
    expect(block).toContain('Stone eXpert');
    expect(block).toContain('Never call search_products');
    expect(block).toContain('record_vendor_offering');
  });

  it('validation rule includes the script when present', () => {
    const r = buildCollectModeValidationRule({ typeLabel: 'Vendor / Supplier', script: 'Koi quote mat do.' });
    expect(r.ruleName).toContain('collect mode');
    expect(r.content).toContain('Koi quote mat do.');
    expect(buildCollectModeValidationRule({ typeLabel: 'V', script: null }).content).not.toContain("type's own script");
  });

  it('support org turns sell / untyped chats into support, explicit types keep their mode', () => {
    expect(resolveReplyMode('sell', 'support')).toBe('support');
    expect(resolveReplyMode('collect', 'support')).toBe('collect');
    expect(resolveReplyMode('ignore', 'support')).toBe('ignore');
    expect(resolveReplyMode('sell', 'sales')).toBe('sell');
    expect(resolveReplyMode('support', 'sales')).toBe('support');
    expect(isSellMode('support')).toBe(false);
    expect(normalizeCustomerTypeMode('support')).toBe('support');
  });
  it('reads the AI purpose, defaulting to sales', () => {
    expect(normalizeAiPurpose('support')).toBe('support');
    expect(normalizeAiPurpose(' Support ')).toBe('support');
    expect(normalizeAiPurpose(null)).toBe('sales');
    expect(normalizeAiPurpose('helpdesk')).toBe('sales');
  });
  it('support mode keeps no sales tools', () => {
    expect(supportModeAllowsTool('schedule_task')).toBe(true);
    expect(supportModeAllowsTool('escalate_to_human')).toBe(true);
    for (const tool of ['search_products', 'draft_proforma', 'share_marketing_material', 'schedule_followup', 'draft_product_enquiry', 'record_vendor_offering']) {
      expect(supportModeAllowsTool(tool)).toBe(false);
    }
    expect(buildSupportModePromptBlock({ companyName: 'Aditya Mill Colony' })).toContain('Never call search_products');
  });
});
