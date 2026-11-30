import { buildEscalationHoldingMessage } from './escalation-holding-message.util.js';
import { buildLeadProfile } from '../../leads/utils/lead-profile.util.js';

describe('buildEscalationHoldingMessage', () => {
  it('names a product only when the customer stated it (AI / agent saved), not a seeded guess', () => {
    // productTypeInterest / materialName in extracted_data can be template / routing seeds.
    expect(
      buildEscalationHoldingMessage({
        extractedData: { contact_name: 'Ravi', materialName: 'Statuario' },
        escalationReason: 'human requested',
      }),
    ).toBe(
      "Hi Ravi, I've noted your request to speak with our team. Someone from our team will connect with you shortly. We appreciate your patience!",
    );
    expect(
      buildEscalationHoldingMessage({
        profile: buildLeadProfile({ facts: { name: 'Ravi', materialType: 'Statuario' } }),
      }),
    ).toBe(
      "Hi Ravi, I've noted your request for statuario. Someone from our team will connect with you shortly. We appreciate your patience!",
    );
  });

  it('prefers the lead name passed in, then the profile (lead_states.facts beat extracted_data)', () => {
    const profile = buildLeadProfile({
      facts: { name: 'Sunita', material: 'Granite' },
      extractedData: { customer_name: 'Old Name', productTypeInterest: 'Marble' },
    });
    expect(
      buildEscalationHoldingMessage({ profile, agentName: 'Amit' }),
    ).toBe(
      "Hi Sunita, I've noted your request for granite. Amit from our team will connect with you shortly to help with the details.",
    );
    expect(
      buildEscalationHoldingMessage({ customerName: 'Vikas', profile }),
    ).toMatch(/^Hi Vikas,/);
  });

  it('ignores a declined material and falls back to the reason', () => {
    const msg = buildEscalationHoldingMessage({
      profile: buildLeadProfile({ facts: { material: '__DECLINED__' } }),
      escalationReason: 'angry customer',
    });
    expect(msg).toContain('your concern');
  });
});
