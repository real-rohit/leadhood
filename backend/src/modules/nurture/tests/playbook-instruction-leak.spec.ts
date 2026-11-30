import {
  looksLikePlaybookInstructionLeak,
  safePlaybookCustomerFallback,
} from '../utils/playbook-instruction-leak.util.js';

describe('looksLikePlaybookInstructionLeak', () => {
  it('detects the Home Buyer waiting_customer caption_hint', () => {
    expect(
      looksLikePlaybookInstructionLeak(
        'Do option do - factory visit ya video call. Choice do, force mat karo. Unke sqft ka lot ek jagah ready hai ye batao.',
      ),
    ).toBe(true);
  });

  it('detects nurturing hint', () => {
    expect(
      looksLikePlaybookInstructionLeak(
        'Matching slab select karna zaroori hai - unke poore sqft ka lot ek saath dikha denge. Is week ya agle week poocho.',
      ),
    ).toBe(true);
  });

  it('detects photoSilent hint with material_type', () => {
    expect(
      looksLikePlaybookInstructionLeak(
        'Same material_type ka installed-in-home real photo bhejo. Unke sqft mein kitni slab lagegi wo batao.',
      ),
    ).toBe(true);
  });

  it('allows clean customer-facing English', () => {
    expect(
      looksLikePlaybookInstructionLeak(
        'Would you like to schedule a factory visit or a video call? No pressure, just let us know what works best for you. We have a lot of sqft ready for you.',
      ),
    ).toBe(false);
  });

  it('allows normal soft check-in', () => {
    expect(
      looksLikePlaybookInstructionLeak(
        'Hi Haja Shaik! Just checking in about Italian Marble — any questions I can help with?',
      ),
    ).toBe(false);
  });

  it('safe fallback is customer-facing', () => {
    const fb = safePlaybookCustomerFallback('Italian Marble');
    expect(looksLikePlaybookInstructionLeak(fb)).toBe(false);
    expect(fb).toMatch(/factory visit|video call/i);
  });
});
