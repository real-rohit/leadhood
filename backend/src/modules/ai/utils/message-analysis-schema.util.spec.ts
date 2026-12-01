import {
  FIXED_INTENTS,
  MAX_CUSTOM_INTENTS,
  buildMessageAnalysisSchema,
  customIntentsForAnalysis,
} from './message-analysis-schema.util.js';

describe('message-analysis-schema.util', () => {
  const base = { escalationTriggerIds: ['t1'], noEscalationTrigger: 'NONE', playbookEnum: ['NONE'] };

  it('adds custom intents to the intent enum after the fixed ones, deduped', () => {
    const s = buildMessageAnalysisSchema({
      ...base,
      customIntents: [{ intentName: 'SITE_VISIT' }, { intentName: 'PRICE_OBJECTION' }, { intentName: 'SITE_VISIT' }, { intentName: ' ' }],
    });
    expect(s.properties.intent.enum).toEqual([...FIXED_INTENTS, 'SITE_VISIT']);
    expect(s.properties.escalationTrigger.enum).toEqual(['t1', 'NONE']);
  });

  it('caps custom intents at 40 and reports the overflow', () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ intentName: `CI_${i}` }));
    const { intents, truncated } = customIntentsForAnalysis(many);
    expect(intents).toHaveLength(MAX_CUSTOM_INTENTS);
    expect(truncated).toBe(5);
    expect(buildMessageAnalysisSchema({ ...base, customIntents: many }).properties.intent.enum).toHaveLength(FIXED_INTENTS.length + 40);
  });

  it('states the confidence scales', () => {
    const s = buildMessageAnalysisSchema(base);
    expect(s.properties.intentConfidence.description).toContain('from 0 to 1');
    expect(s.properties.escalationConfidence.description).toContain('from 0 to 100');
  });
});
