import { buildBrainTools } from './brain-v3-tools.js';
import {
  cleanVendorOfferingInput,
  decideTurnKind,
  exportBuyerBlock,
  exportMoneyIn,
  findUnsourcedExportMoney,
  toolAllowedInMode,
  vendorModeBlock,
} from './brain-v3-turn-mode.util.js';
import { oldAiFallbackOn } from './brain-v3-fallback.util.js';
import { runDefaultChecks } from './default-providers.js';
import { resolveSalesGuardSettings } from '../utils/sales-guards.util.js';
import { DEFAULT_EXPORT_PRICING } from '../../products/export-price.util.js';

const config: any = {
  briefing: 'x',
  handbook: [{ topic: 'freight', title: 'Freight', body: 'b' }],
  examples: [],
  hardPolicySummary: '',
};
const names = (kind: 'sell' | 'vendor' | 'support') =>
  buildBrainTools({
    config,
    draftProforma: true,
    catalogCards: true,
    marketing: true,
    categories: [],
    colors: [],
    negotiation: true,
    rateRequests: true,
    turnKind: kind,
  }).map((t) => t.name);

describe('F7 turn modes', () => {
  it('decides the kind: ignore > vendor > support > sell', () => {
    expect(
      decideTurnKind({
        typeMode: 'ignore',
        vendorLabel: true,
        vendorType: true,
      }),
    ).toBe('ignore');
    expect(
      decideTurnKind({
        typeMode: 'sell',
        vendorLabel: true,
        vendorType: false,
      }),
    ).toBe('vendor');
    expect(
      decideTurnKind({
        typeMode: 'sell',
        vendorLabel: false,
        vendorType: true,
      }),
    ).toBe('vendor');
    expect(
      decideTurnKind({
        typeMode: 'collect',
        vendorLabel: false,
        vendorType: false,
      }),
    ).toBe('vendor');
    expect(
      decideTurnKind({
        typeMode: 'support',
        vendorLabel: false,
        vendorType: false,
      }),
    ).toBe('support');
    expect(
      decideTurnKind({
        typeMode: 'sell',
        vendorLabel: false,
        vendorType: false,
      }),
    ).toBe('sell');
  });

  it('vendor and support turns get no product, price or sales tools', () => {
    const v = names('vendor');
    expect(v).toEqual(
      expect.arrayContaining([
        'update_lead_info',
        'save_lead_memory',
        'escalate_to_human',
        'record_vendor_offering',
        'send_reply',
      ]),
    );
    for (const t of [
      'search_products',
      'draft_proforma',
      'send_catalog_products',
      'share_marketing_material',
      'schedule_followup',
      'work_out_price_offer',
      'request_rate',
      'look_up_handbook',
    ])
      expect(v).not.toContain(t);
    const s = names('support');
    expect(s).toContain('look_up_handbook');
    expect(s).not.toContain('search_products');
    expect(s).not.toContain('record_vendor_offering');
    const sell = names('sell');
    expect(sell).toContain('search_products');
    expect(sell).not.toContain('record_vendor_offering');
    expect(toolAllowedInMode('send_reply', 'vendor')).toBe(true);
  });

  it('drops empty strings from a strict record_vendor_offering call', () => {
    expect(
      cleanVendorOfferingInput({
        company: '',
        city: 'Kishangarh',
        items: [{ name: 'Makrana', grade: '', rate: '₹120/sqft' }],
      }),
    ).toEqual({
      city: 'Kishangarh',
      items: [{ name: 'Makrana', rate: '₹120/sqft' }],
    });
  });

  it('blocks are generic (no business words) and name the export term', () => {
    expect(vendorModeBlock({ companyName: 'Acme Furniture' })).toContain(
      'they sell or supply to Acme Furniture',
    );
    const b = exportBuyerBlock({ ...DEFAULT_EXPORT_PRICING, enabled: true });
    expect(b).toContain('FOB USD per sqm');
  });

  it('finds export-currency figures and checks them against the search prices', () => {
    expect(
      exportMoneyIn('Rate is 27.86 USD/sqm FOB or $30', 'USD')
        .map((f) => f.value)
        .sort(),
    ).toEqual([27.86, 30]);
    const toolResults = [
      JSON.stringify({
        products: [
          {
            name: 'White',
            basePrice: '27.86',
            currency: 'USD',
            price: '27.86 USD/sqm FOB',
          },
        ],
      }),
    ];
    expect(
      findUnsourcedExportMoney(
        'White is 27.86 USD/sqm FOB',
        { toolResults, conversationText: '', promptText: '' },
        'USD',
      ),
    ).toEqual([]);
    expect(
      findUnsourcedExportMoney(
        'White is USD 25 per sqm',
        { toolResults, conversationText: '', promptText: '' },
        'USD',
      ),
    ).toEqual(['USD 25']);
  });

  it('gate: an export buyer never gets a home-currency figure', () => {
    const base = {
      organizationId: 'o',
      conversationId: 'c',
      customerText: 'price?',
      promptText: '',
      conversationText: 'Customer: price?',
      previousOutbound: [],
      agentName: 'Asha',
      companyName: 'Acme',
      exportBuyer: { currency: 'USD', unit: 'sqm', term: 'FOB' },
    };
    const toolResults = [
      JSON.stringify({
        products: [{ name: 'White', basePrice: '27.86', currency: 'USD' }],
      }),
    ];
    const guards = resolveSalesGuardSettings({});
    const home = runDefaultChecks(
      { ...base, messages: ['White is ₹185 per sq ft.'], toolResults },
      guards,
    );
    expect(home.map((c) => c.check)).toContain('export_home_currency');
    const ok = runDefaultChecks(
      { ...base, messages: ['White is 27.86 USD/sqm FOB.'], toolResults },
      guards,
    );
    expect(ok.filter((c) => c.outcome === 'block')).toEqual([]);
    const made = runDefaultChecks(
      { ...base, messages: ['White is 22 USD per sqm FOB.'], toolResults },
      guards,
    );
    expect(made.map((c) => c.check)).toContain('ungrounded_money');
  });

  it('old AI fallback is on unless switched off', () => {
    expect(oldAiFallbackOn({})).toBe(true);
    expect(oldAiFallbackOn(null)).toBe(true);
    expect(oldAiFallbackOn({ chatBrainV3OldAiFallback: false })).toBe(false);
    expect(oldAiFallbackOn({ chatBrainV3OldAiFallback: true })).toBe(true);
  });
});
