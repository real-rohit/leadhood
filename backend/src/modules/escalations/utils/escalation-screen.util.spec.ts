import { PgDialect } from 'drizzle-orm/pg-core';
import {
  carriesEscalationData,
  notApiFailure,
  notLostAgentAutoResume,
  notOptedOut,
} from './escalation-screen.util.js';

const render = (fragment: ReturnType<typeof notApiFailure>) =>
  new PgDialect().sqlToQuery(fragment).sql;

describe('escalation-screen.util', () => {
  it.each([
    ['notApiFailure', notApiFailure],
    ['notOptedOut', notOptedOut],
    ['notLostAgentAutoResume', notLostAgentAutoResume],
  ])('%s is NULL-safe (NOT COALESCE(..., false))', (_name, build) => {
    const text = render(build());
    expect(text).toContain('NOT COALESCE(');
    expect(text).toContain(', false)');
  });

  it('notApiFailure screens the api_failure category and provider pauses', () => {
    const text = render(notApiFailure());
    expect(text).toContain("'api_failure'");
    expect(text).toContain("'AI provider unavailable%'");
  });

  it('notLostAgentAutoResume only drops the bare agent-reply pause', () => {
    const text = render(notLostAgentAutoResume());
    expect(text).toContain("'Agent replied — AI auto-resumes%'");
    expect(text).toContain('"escalation_category" IS NULL');
    expect(text).toContain('"escalated_at" IS NULL');
  });

  it('carriesEscalationData requires one of the three escalation columns', () => {
    const text = render(carriesEscalationData());
    expect(text).toContain('"escalated_at" IS NOT NULL');
    expect(text).toContain('"escalation_category" IS NOT NULL');
    expect(text).toContain('"ai_pause_reason" IS NOT NULL');
    expect(text).not.toContain('NOT COALESCE');
  });
});
