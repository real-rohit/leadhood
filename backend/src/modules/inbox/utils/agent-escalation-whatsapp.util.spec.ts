import { buildAgentEscalationWhatsAppPayload } from './agent-escalation-whatsapp.util.js';

const base = {
  leadName: 'Lead',
  actionCardUrl: 'https://crm.test/a/1',
  pauseReason: 'Customer asked for a person',
};

describe('buildAgentEscalationWhatsAppPayload', () => {
  it('uses the Lead Fields details (by column / role) before fuzzy label matching', () => {
    const msg = buildAgentEscalationWhatsAppPayload({
      ...base,
      leadDetails: {
        name: 'Ravi',
        phone: '9876543210',
        city: 'Jaipur',
        timeline: '2 months',
        quantity: '2000 sqft',
        budget: '5 lac',
      },
      labeledSummary: [{ label: 'City', value: 'Old City' }],
    });
    expect(msg).toContain('1. Full Name: Ravi');
    expect(msg).toContain('2. Contact Number: 9876543210');
    expect(msg).toContain('3. City: Jaipur');
    expect(msg).toContain('4. Timeline: 2 months');
    expect(msg).toContain('5. Quantity/Budget: 2000 sqft · 5 lac');
  });

  it('falls back to the labelled summary when the org has no such field', () => {
    const msg = buildAgentEscalationWhatsAppPayload({
      ...base,
      leadDetails: { name: null, city: null },
      labeledSummary: [{ label: 'Customer City', value: 'Delhi' }],
    });
    expect(msg).toContain('3. City: Delhi');
  });
});

describe('AI Agent brief inside the escalation card (spec §3.9: the card is the content of the existing notification)', () => {
  it('adds the two-line brief + suggested reply and the "Open with AI" deep link', () => {
    const msg = buildAgentEscalationWhatsAppPayload({
      ...base,
      brief: { customerSaid: 'Wants 2000 sqft at a lower rate', agentShould: 'Call and offer the volume rate', suggestedReply: 'Sharma ji, 2000 sqft par…' },
      agentDeepLink: 'https://crm.test/dashboard/inbox?conversation=c1&agent=1',
    });
    expect(msg).toContain('*AI brief:*');
    expect(msg).toContain('Customer said: Wants 2000 sqft at a lower rate');
    expect(msg).toContain('You should: Call and offer the volume rate');
    expect(msg).toContain('Suggested reply: Sharma ji, 2000 sqft par…');
    expect(msg).toContain('Open with AI:\nhttps://crm.test/dashboard/inbox?conversation=c1&agent=1');
    // the brief comes before the lead details, the Action Card stays
    expect(msg.indexOf('*AI brief:*')).toBeLessThan(msg.indexOf('*Quick lead details:*'));
    expect(msg).toContain('Action Card:\nhttps://crm.test/a/1');
  });

  it('rule-only brief (no model yet) and no deep link when the member has no AI Agent', () => {
    const msg = buildAgentEscalationWhatsAppPayload({
      ...base,
      brief: { customerSaid: 'Rate kitna hai?', agentShould: 'Read the last message and reply yourself', suggestedReply: null },
      agentDeepLink: null,
    });
    expect(msg).toContain('Customer said: Rate kitna hai?');
    expect(msg).not.toContain('Suggested reply:');
    expect(msg).not.toContain('Open with AI');
  });

  it('no brief fields → the card is exactly as before', () => {
    const plain = buildAgentEscalationWhatsAppPayload(base);
    expect(buildAgentEscalationWhatsAppPayload({ ...base, brief: null })).toBe(plain);
    expect(buildAgentEscalationWhatsAppPayload({ ...base, brief: { customerSaid: '', agentShould: null } })).toBe(plain);
    expect(plain).not.toContain('AI brief');
  });
});
