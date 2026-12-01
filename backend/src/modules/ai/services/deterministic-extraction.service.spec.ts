import {
  DeterministicExtractionService,
  EXTRACTION_SOURCE_RULES,
} from './deterministic-extraction.service';

/**
 * Facts agreed on a call or recorded in a team note count (G13): both extraction prompts carry
 * the SOURCES rules and the user prompt lists every line with its role.
 */
describe('DeterministicExtractionService prompts (sources: chat, calls, team notes)', () => {
  const make = () => {
    const calls: unknown[][] = [];
    const aiCore = {
      generateStructured: jest.fn(async (...args: unknown[]) => {
        calls.push(args);
        return {
          budget: null,
          budget_confidence: 0,
          location: null,
          location_confidence: 0,
          timeline: null,
          timeline_confidence: 0,
          property_type: null,
          property_type_confidence: 0,
          contact_name: null,
          contact_name_confidence: 0,
          intent: 'GENERAL_INQUIRY',
          intent_confidence: 1,
        };
      }),
    };
    return { svc: new DeterministicExtractionService(aiCore as any), calls };
  };
  const strings = (args: unknown[]) => args.filter((a): a is string => typeof a === 'string');
  const lines = [
    { role: 'customer', content: 'Rate batao' },
    { role: 'call_log', content: 'Phone call (outbound, 3 min): agreed ₹230 for 2000 sqft, Jaipur' },
  ];

  it('extractData: system prompt carries the source rules, user prompt lists the call_log line', async () => {
    const { svc, calls } = make();
    await svc.extractData('org', {}, lines);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    const all = strings(calls[0]).join('\n');
    expect(all).toContain(EXTRACTION_SOURCE_RULES);
    expect(all).toContain('call_log: Phone call (outbound, 3 min): agreed ₹230');
    expect(all).not.toContain('from the customer\'s latest message');
  });

  it('extractGoalFields: same rules, lines under CONVERSATION LINES', async () => {
    const { svc, calls } = make();
    await svc.extractGoalFields('org', {}, lines, {
      type: 'object',
      properties: { budget: { type: 'string' }, city: { type: 'string' } },
    });
    const all = strings(calls[0]).join('\n');
    expect(all).toContain(EXTRACTION_SOURCE_RULES);
    expect(all).toContain('CONVERSATION LINES (role: text):');
    expect(all).toContain('call_log: Phone call (outbound, 3 min)');
    expect(all).not.toContain('CUSTOMER MESSAGES:');
  });
});
