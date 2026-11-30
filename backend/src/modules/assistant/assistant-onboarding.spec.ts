import { agentOnboardingOpen, onboardingPrompt, onboardingStepLines, ONBOARDING_AUTO_TOOLS, signupAnswersNote } from './assistant-onboarding.js';
import { actionPolicy } from './assistant-tools.js';

describe('agent-led onboarding', () => {
  const now = new Date('2026-11-12T10:00:00Z');

  it('is open for a young org until finish_onboarding stamps agentDoneAt', () => {
    expect(agentOnboardingOpen('2026-11-12T08:00:00Z', {}, now)).toBe(true);
    expect(agentOnboardingOpen('2026-11-12T08:00:00Z', { onboarding: { agentDoneAt: '2026-11-12T09:00:00Z' } }, now)).toBe(false);
    // The required checklist being done (completedAt) does not end the guided setup.
    expect(agentOnboardingOpen('2026-11-12T08:00:00Z', { onboarding: { completedAt: '2026-11-12T09:00:00Z' } }, now)).toBe(true);
    // Old orgs (created before the 14-day window) never enter it.
    expect(agentOnboardingOpen('2026-10-01T08:00:00Z', {}, now)).toBe(false);
    expect(agentOnboardingOpen(null, {}, now)).toBe(false);
  });

  it('lists the steps WhatsApp first and leaves out web-only ones', () => {
    const lines = onboardingStepLines([
      { id: 'products', title: 'Products', done: false },
      { id: 'mcp_connected', title: 'MCP', done: false },
      { id: 'whatsapp_connected', title: 'WhatsApp', done: true },
    ]);
    expect(lines.split('\n')).toEqual(['- [done] whatsapp_connected: WhatsApp', '- [todo] products: Products']);
    expect(onboardingPrompt(lines)).toContain('show_whatsapp_qr');
  });

  it('new workspaces (checklist v2): status lines come in the same groups as the Setup page, hidden steps left out', () => {
    const lines = onboardingStepLines([
      { id: 'company_profile', title: 'Business name and time zone', done: true, stage: 'basics', minutes: 1 },
      { id: 'products', title: 'Add your products', done: false, stage: 'today', minutes: 10 },
      { id: 'followups', title: 'Follow-up reminders', done: false, stage: 'this_week', minutes: 3 },
      { id: 'ai_key', title: 'Use your own AI key', done: true, stage: 'later', minutes: 2, hidden: true },
      { id: 'mcp_connected', title: 'AI helper', done: false, stage: 'later', minutes: 5 },
    ]);
    expect(lines.split('\n')).toEqual([
      'From your answers (1/1 done):',
      '- [done] company_profile: Business name and time zone (~1 min)',
      'Today (0/1 done):',
      '- [todo] products: Add your products (~10 min)',
      'This week (0/1 done):',
      '- [todo] followups: Follow-up reminders (~3 min)',
    ]);
  });

  it('setup tools held for Confirm normally are the ones onboarding runs at once; invites and sends are not', () => {
    const def = { scope: 'settings.write', annotations: {} } as any;
    expect(actionPolicy('update_business_identity', def)).toBe('confirm');
    expect(ONBOARDING_AUTO_TOOLS.has('update_business_identity')).toBe(true);
    expect(ONBOARDING_AUTO_TOOLS.has('create_product')).toBe(true);
    for (const held of ['invite_team_member', 'send_message', 'send_whatsapp_template', 'delete_product']) {
      expect(ONBOARDING_AUTO_TOOLS.has(held)).toBe(false);
    }
  });

  it('tells Veda what was answered at sign-up and what was left for later', () => {
    expect(signupAnswersNote('', [])).toBe('');
    const note = signupAnswersNote('- Hours: 10-7', [{ key: 'pricePolicy', question: 'How do you share prices?' }]);
    expect(note).toContain('Do not ask them again');
    expect(note).toContain('- Hours: 10-7');
    expect(note).toContain('answer_signup_question');
    expect(note).toContain('[key pricePolicy] How do you share prices?');
    expect(onboardingPrompt('- [todo] products: Products', '', [{ key: 'hours', question: 'Working hours?' }])).toContain('[key hours] Working hours?');
    expect(ONBOARDING_AUTO_TOOLS.has('answer_signup_question')).toBe(true);
  });
});
