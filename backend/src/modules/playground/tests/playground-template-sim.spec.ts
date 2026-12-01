import {
  extractDoubleTickTemplateBodyText,
  extractDoubleTickTemplateHeaderText,
} from '../../evolution/providers/doubletick-api.client.js';
import { buildLastOutboundTemplateContext } from '../../ai/utils/outbound-template-context.util.js';
import {
  applyBroadcastMaterialSeed,
  seedBroadcastMaterialFacts,
} from '../../ai/utils/broadcast-memory-seed.util.js';

describe('DoubleTick template library body parse', () => {
  it('extracts BODY component text from Meta-style components', () => {
    const item = {
      name: 'breccia',
      language: 'en',
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Breccia Offer' },
        {
          type: 'BODY',
          text: 'Italian Marble Breccia available at ₹295 / special ₹245',
        },
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Interested' }] },
      ],
    };
    expect(extractDoubleTickTemplateBodyText(item)).toContain('₹245');
    expect(extractDoubleTickTemplateHeaderText(item)).toBe('Breccia Offer');
  });

  it('returns null when BODY is missing', () => {
    expect(
      extractDoubleTickTemplateBodyText({
        name: 'x',
        components: [{ type: 'BUTTONS', buttons: [] }],
      }),
    ).toBeNull();
  });
});

describe('playground simulateTemplate body precedence', () => {
  it('bodyText override wins over raw payload', () => {
    const ctx = buildLastOutboundTemplateContext({
      templateName: 'breccia',
      templateLanguage: 'en',
      bodyText: 'OVERRIDE Italian Marble Breccia special offer',
      raw: {
        message: {
          templateMessage: {
            body: { text: 'OLD BODY from last send' },
          },
        },
      },
    });
    expect(ctx.bodyText).toContain('OVERRIDE');
    expect(ctx.bodyText).not.toContain('OLD BODY');
  });

  it('seeds material facts from simulated template body', () => {
    const template = buildLastOutboundTemplateContext({
      templateName: 'breccia',
      bodyText: 'Italian Marble Breccia stock offer ₹245/sqft',
    });
    const seed = seedBroadcastMaterialFacts({
      extractedData: {},
      template,
    });
    expect(seed.changed).toBe(true);
    const extracted = applyBroadcastMaterialSeed({}, seed);
    expect(extracted.product_type).toBe('marble');
    expect(extracted.marbleOrigin).toBe('Italian');
    expect(String(extracted.materialName)).toMatch(/Breccia/i);
  });
});
