import { NurturePlaybookService } from '../services/nurture-playbook.service.js';
import { NurtureEvolutionBridgeService } from '../services/nurture-evolution-bridge.service.js';
import type { NurturePlaybookStep } from '../../../core/database/schema/nurture.js';
import { resolveNurtureCustomerName } from '../utils/resolve-customer-name.util.js';

describe('NurturePlaybookService.pickStep', () => {
  const service = Object.create(NurturePlaybookService.prototype) as NurturePlaybookService;

  const steps: NurturePlaybookStep[] = [
    {
      id: '1',
      order: 1,
      after_silent_hours: 2,
      match_engagement_status_slugs: [],
      match_attempt_min: 0,
      match_attempt_max: 1,
      strategy: 'soft_checkin',
      strategy_config: {},
    },
    {
      id: '2',
      order: 2,
      after_silent_hours: 48,
      match_engagement_status_slugs: [],
      match_attempt_min: 2,
      match_attempt_max: null,
      strategy: 'ask_meeting',
      strategy_config: {},
    },
  ];

  it('picks early step when silent hours and attempts match', () => {
    const step = service.pickStep(steps, {
      silentHours: 3,
      attemptCount: 0,
      engagementStatusSlug: null,
    });
    expect(step?.id).toBe('1');
  });

  it('skips step when attempt above max', () => {
    const step = service.pickStep(steps, {
      silentHours: 50,
      attemptCount: 2,
      engagementStatusSlug: null,
    });
    expect(step?.id).toBe('2');
  });

  it('returns null when nothing matches', () => {
    const step = service.pickStep(steps, {
      silentHours: 1,
      attemptCount: 0,
      engagementStatusSlug: null,
    });
    expect(step).toBeNull();
  });
});

describe('NurtureEvolutionBridgeService.renderBridgeIntro', () => {
  const service = Object.create(
    NurtureEvolutionBridgeService.prototype,
  ) as NurtureEvolutionBridgeService;

  it('includes last_topic and body and optional name', () => {
    const msg = service.renderBridgeIntro(
      'Hi{% if name %} {{name}}{% endif %} — continuing our chat about {{last_topic}}. {{body}}',
      {
        name: 'Ravi',
        last_topic: 'pricing',
        body: 'Any update?',
      },
    );
    expect(msg).toContain('Ravi');
    expect(msg).toContain('pricing');
    expect(msg).toContain('Any update?');
  });

  it('omits name block when name empty', () => {
    const msg = service.renderBridgeIntro(
      'Hi{% if name %} {{name}}{% endif %} — continuing our chat about {{last_topic}}. {{body}}',
      { name: '', last_topic: 'demo', body: 'Ping' },
    );
    expect(msg).not.toMatch(/Hi\s+\w/);
    expect(msg).toContain('demo');
    expect(msg).toContain('Ping');
  });
});

describe('resolveNurtureCustomerName', () => {
  it('prefers extracted contact_name over WhatsApp lead name', () => {
    expect(
      resolveNurtureCustomerName({
        extractedData: {
          contact_name: 'Rahul Sharma',
          contact_name_confidence: 0.9,
        },
        aiMemory: { contact_name: 'Other' },
        leadName: 'marble Marble Jharkhand',
      }),
    ).toBe('Rahul Sharma');
  });

  it('falls back to aiMemory when extracted missing', () => {
    expect(
      resolveNurtureCustomerName({
        extractedData: {},
        aiMemory: { contact_name: 'Priya', contact_name_confidence: 0.8 },
        leadName: 'WhatsApp Contact',
      }),
    ).toBe('Priya');
  });

  it('skips placeholder lead names', () => {
    expect(
      resolveNurtureCustomerName({
        extractedData: {},
        aiMemory: {},
        leadName: 'New Lead',
      }),
    ).toBe('');
  });

  it('uses cleaned lead name when no extracted/memory name', () => {
    expect(
      resolveNurtureCustomerName({
        extractedData: null,
        aiMemory: null,
        leadName: 'Ankit Singhal',
      }),
    ).toBe('Ankit Singhal');
  });

  it('rejects low-confidence extracted name', () => {
    expect(
      resolveNurtureCustomerName({
        extractedData: {
          contact_name: 'Maybe',
          contact_name_confidence: 0.2,
        },
        aiMemory: {},
        leadName: 'Good Name',
      }),
    ).toBe('Good Name');
  });
});
