import {
  buildLastOutboundTemplateContext,
  extractTemplateBodyFromRaw,
  formatCustomerReceivedPromptBlock,
} from './outbound-template-context.util.js';
import { buildContinuityPromptSections } from './conversation-continuity-prompt.util.js';
import {
  applyBroadcastMaterialSeed,
  seedBroadcastMaterialFacts,
} from './broadcast-memory-seed.util.js';
import {
  looksLikeInternalReasoningLeak,
  normalizeAiReplyText,
} from './normalize-ai-reply.util.js';

describe('outbound-template-context', () => {
  it('extracts body from DoubleTick SENT webhook shape', () => {
    const raw = {
      status: 'SENT',
      message: {
        templateName: 'breccia',
        templateMessage: {
          body: { type: 'text', text: 'Italian Marble Breccia offer ₹245' },
        },
      },
    };
    expect(extractTemplateBodyFromRaw(raw)).toContain('Breccia');
    const ctx = buildLastOutboundTemplateContext({
      templateName: 'breccia',
      templateLanguage: 'en',
      raw,
      sentAt: new Date('2026-07-19T12:00:00Z'),
      providerMessageId: 'abc',
    });
    expect(ctx.bodyText).toContain('₹245');
    const block = formatCustomerReceivedPromptBlock(ctx);
    expect(block).toContain('[CUSTOMER RECEIVED]');
    expect(block).toContain('Italian Marble Breccia');
  });
});

describe('conversation-continuity-prompt', () => {
  it('includes the template the customer received', () => {
    const block = buildContinuityPromptSections({
      runtimeContext: {
        lastOutboundTemplate: {
          templateName: 'breccia',
          bodyText: 'Stock update Breccia',
          templateLanguage: 'en',
          sentAt: null,
          providerMessageId: null,
        },
        completedPriorProcessName: 'brecia',
      },
    });
    expect(block).toContain('[CUSTOMER RECEIVED]');
    expect(block).not.toContain('PRIOR PROCESS');
  });
});

describe('broadcast-memory-seed', () => {
  it('seeds Breccia Italian marble facts from the template text', () => {
    const seed = seedBroadcastMaterialFacts({
      extractedData: {},
      template: {
        templateName: 'breccia',
        templateLanguage: 'en',
        bodyText: 'Italian Marble Breccia ready stock',
        sentAt: null,
        providerMessageId: null,
      },
    });
    expect(seed.changed).toBe(true);
    expect(seed.seeded.productTypeInterest).toBe('Marble');
    expect(seed.seeded.marbleOrigin).toBe('Italian');
    expect(String(seed.seeded.materialName)).toMatch(/Breccia/i);

    const merged = applyBroadcastMaterialSeed(
      { productTypeInterest: 'Granite' },
      seed,
    );
    // does not overwrite existing
    expect(merged.productTypeInterest).toBe('Granite');
    expect(merged.materialName).toMatch(/Breccia/i);
  });
});

describe('looksLikeInternalReasoningLeak', () => {
  it('detects CoT style leaks', () => {
    expect(
      looksLikeInternalReasoningLeak(
        'The user is asking for the size of the material. According to the VERIFIED STOCK INFORMATION in the GOAL CONTEXT, I need to respond. I have already updated customerIntent.',
      ),
    ).toBe(true);
  });

  it('allows normal customer replies', () => {
    expect(
      looksLikeInternalReasoningLeak(
        'Average slab size is approximately 114 × 45 Inches.',
      ),
    ).toBe(false);
  });

  it('normalizeAiReplyText clears CoT message', () => {
    const raw = JSON.stringify({
      message:
        'The user is asking for the size. According to the GOAL CONTEXT I need to respond. I have already updated customerIntent.',
      images: [],
    });
    const result = normalizeAiReplyText(raw);
    expect(result.message).toBe('');
    expect(result.recovered).toBe(true);
  });
});
