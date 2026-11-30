import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CHECKLIST_V2_ORDER,
  CHECKLIST_V2_SINCE,
  CHECKLIST_V2_STEPS,
  aiSalespersonSet,
  checklistGroupLines,
  checklistGroups,
  checklistTrial,
  decorateChecklistV2,
  pipelineSet,
  teamSet,
  usesChecklistV2,
} from './checklist-v2.util.js';
import { DEFAULT_PIPELINE_STAGES } from '../leads/utils/stage-slug.util.js';

const DEFAULT_NAMES = DEFAULT_PIPELINE_STAGES.map((s) => s.name);
const step = (id: string, done = false) => ({
  id,
  done,
  title: `old ${id}`,
  description: `old desc ${id}`,
});

describe('checklist v2: which workspaces get it', () => {
  it('only workspaces created at or after the release', () => {
    const since = new Date(CHECKLIST_V2_SINCE).getTime();
    expect(usesChecklistV2(new Date(since - 1), {})).toBe(false);
    expect(usesChecklistV2(new Date(since), {})).toBe(true);
    expect(
      usesChecklistV2(new Date(since + 86_400_000).toISOString(), null),
    ).toBe(true);
    expect(usesChecklistV2('2025-01-01T00:00:00Z', {})).toBe(false);
    expect(usesChecklistV2(null, {})).toBe(false);
    expect(usesChecklistV2('not a date', {})).toBe(false);
  });

  it('settings.onboarding.checklist forces v1 or v2 either way', () => {
    expect(
      usesChecklistV2('2025-01-01', { onboarding: { checklist: 'v2' } }),
    ).toBe(true);
    expect(
      usesChecklistV2('2030-01-01', { onboarding: { checklist: 'v1' } }),
    ).toBe(false);
  });
});

describe('checklist v2: auto-ticks from real data', () => {
  it('customer steps tick only when they differ from the starting stages, or lead fields exist', () => {
    expect(pipelineSet(DEFAULT_NAMES, DEFAULT_NAMES, undefined)).toBe(false);
    // Same names, other order and case: still the defaults.
    expect(
      pipelineSet(
        [...DEFAULT_NAMES].reverse().map((n) => n.toUpperCase()),
        DEFAULT_NAMES,
        null,
      ),
    ).toBe(false);
    expect(
      pipelineSet(
        ['Enquiry', 'Site visit', 'Quote sent', 'Won', 'Lost'],
        DEFAULT_NAMES,
        null,
      ),
    ).toBe(true);
    expect(
      pipelineSet([...DEFAULT_NAMES, 'Sample sent'], DEFAULT_NAMES, null),
    ).toBe(true);
    expect(pipelineSet([], DEFAULT_NAMES, null)).toBe(false);
    expect(pipelineSet(DEFAULT_NAMES, DEFAULT_NAMES, { budget: {} })).toBe(
      true,
    );
  });

  it('AI salesperson ticks from saved instructions (the sign-up answers) or a rule', () => {
    expect(aiSalespersonSet(0, null)).toBe(false);
    expect(aiSalespersonSet(0, '   ')).toBe(false);
    expect(
      aiSalespersonSet(0, 'You are the sales assistant of Shree Ram Stone…'),
    ).toBe(true);
    expect(aiSalespersonSet(2, null)).toBe(true);
  });

  it('team ticks from any other member or any pending invite', () => {
    expect(teamSet(0, 0)).toBe(false);
    expect(teamSet(1, 0)).toBe(true);
    expect(teamSet(0, 1)).toBe(true);
  });
});

describe('checklist v2: groups, words and time', () => {
  it('puts the owner steps in the agreed groups', () => {
    const stageOf = (id: string) => CHECKLIST_V2_STEPS[id].stage;
    for (const id of ['whatsapp_connected', 'products', 'invite_team'])
      expect(stageOf(id)).toBe('today');
    for (const id of [
      'lead_sources',
      'import_leads',
      'followups',
      'escalations',
      'ai_training',
    ])
      expect(stageOf(id)).toBe('this_week');
    for (const id of ['operations', 'social_media', 'mcp_connected'])
      expect(stageOf(id)).toBe('later');
    for (const id of [
      'company_profile',
      'business_identity',
      'ai_salesperson',
      'pipeline',
    ])
      expect(stageOf(id)).toBe('basics');
  });

  it('covers all 17 checklist steps, each with a why line and a time', () => {
    expect(CHECKLIST_V2_ORDER).toHaveLength(17);
    for (const id of CHECKLIST_V2_ORDER) {
      const m = CHECKLIST_V2_STEPS[id];
      expect(m.why.length).toBeGreaterThan(10);
      expect(m.minutes).toBeGreaterThan(0);
      // Owner words: no jargon on the screen.
      expect(`${m.title} ${m.why}`).not.toMatch(
        /\b(CRM|MCP|pipeline|escalation|BYOK|API)\b/i,
      );
    }
  });

  it('decorates, sorts group by group and hides the own-key step only when asked', () => {
    const input = [
      'social_media',
      'ai_key',
      'products',
      'company_profile',
      'followups',
      'mcp_connected',
    ].map((id) => step(id));
    const out = decorateChecklistV2(input, { hideAiKey: true });
    expect(out.map((s) => s.id)).toEqual([
      'company_profile',
      'products',
      'followups',
      'social_media',
      'mcp_connected',
      'ai_key',
    ]);
    const products = out.find((s) => s.id === 'products')!;
    expect(products).toMatchObject({
      stage: 'today',
      minutes: 10,
      titleKey: 'onboardingChecklist.steps.products.title',
      descKey: 'onboardingChecklist.steps.products.why',
      whyKey: 'onboardingChecklist.steps.products.why',
      title: 'Add your products',
    });
    expect(out.find((s) => s.id === 'ai_key')!.hidden).toBe(true);
    expect(
      decorateChecklistV2([step('ai_key')], { hideAiKey: false })[0].hidden,
    ).toBeUndefined();
  });

  it('groups count done steps and the minutes left, leaving hidden steps out', () => {
    const steps = decorateChecklistV2(
      [
        step('whatsapp_connected', true),
        step('products'),
        step('invite_team'),
        step('ai_key', true),
        step('operations'),
      ],
      { hideAiKey: true },
    );
    const groups = checklistGroups(steps);
    expect(groups.map((g) => g.id)).toEqual(['today', 'later']);
    expect(groups[0]).toMatchObject({
      done: 1,
      total: 3,
      minutesLeft: 13,
      titleKey: 'onboardingChecklist.stage.today',
    });
    expect(groups[1].stepIds).toEqual(['operations']);
    const lines = checklistGroupLines(steps);
    expect(lines).toContain('Today (1/3 done):');
    expect(lines).toContain(
      '- [done] whatsapp_connected: Connect your WhatsApp (~2 min)',
    );
    expect(lines).not.toContain('ai_key');
  });
});

describe('checklist v2: trial state (Part 2 fields)', () => {
  it('waits for WhatsApp while the trial has not started', () => {
    expect(
      checklistTrial({
        status: 'trial',
        trialEndsAt: null,
        daysRemaining: null,
        trialStartsOnWhatsApp: true,
        trialDays: 7,
      }),
    ).toMatchObject({ state: 'waiting', days: 7 });
  });
  it('runs once an end date is set, ends when expired, none when paid', () => {
    const end = new Date(Date.now() + 3 * 86_400_000).toISOString();
    expect(
      checklistTrial({
        status: 'trial',
        trialEndsAt: end,
        daysRemaining: 3,
        trialStartsOnWhatsApp: true,
      }),
    ).toMatchObject({
      state: 'running',
      daysLeft: 3,
      endsAt: end,
    });
    expect(
      checklistTrial({ status: 'trial', trialEndsAt: end, daysRemaining: 3 })
        .state,
    ).toBe('running');
    expect(
      checklistTrial({ status: 'expired', trialEndsAt: end, daysRemaining: 0 })
        .state,
    ).toBe('ended');
    expect(
      checklistTrial({
        status: 'active',
        trialEndsAt: null,
        daysRemaining: null,
      }).state,
    ).toBe('none');
    expect(checklistTrial(null).state).toBe('none');
  });
});

describe('checklist v2: i18n', () => {
  it('every step title / why and every group name has an English, Hinglish and Hindi entry', () => {
    const file = readFileSync(
      resolve(
        __dirname,
        '../../../../frontend/src/i18n/app/onboardingChecklist.ts',
      ),
      'utf8',
    );
    const keys = [
      ...CHECKLIST_V2_ORDER.flatMap((id) => [
        `onboardingChecklist.steps.${id}.title`,
        `onboardingChecklist.steps.${id}.why`,
      ]),
      ...['basics', 'today', 'this_week', 'later'].map(
        (s) => `onboardingChecklist.stage.${s}`,
      ),
    ];
    for (const key of keys) {
      const line = file.split('\n').find((l) => l.includes(`'${key}'`));
      expect(line).toBeDefined();
      expect(line).toMatch(/english:/);
      expect(line).toMatch(/hinglish:/);
      expect(line).toMatch(/hindi:/);
    }
    // English in the i18n file matches the backend fallback, so the screen never shows two texts.
    for (const id of CHECKLIST_V2_ORDER) {
      const line = file
        .split('\n')
        .find((l) => l.includes(`'onboardingChecklist.steps.${id}.title'`))!;
      expect(line).toContain(JSON.stringify(CHECKLIST_V2_STEPS[id].title));
    }
  });
});
