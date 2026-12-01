import { validTimeZone } from './onboarding.service.js';
import { checkBlueprint } from '../task-engine/utils/flow-blueprint.util.js';
import { DEFAULT_PIPELINE_STAGES } from '../leads/utils/stage-slug.util.js';
import {
  cleanFeatureAnswers,
  featureAnswerLines,
  followupPolicyArgs,
  looksLikeGstin,
  planStages,
  quoteModeFor,
  routingAssignees,
  workBlueprint,
  type StageRow,
} from './signup-features.util.js';
import {
  SignupFeaturesService,
  type SignupToolCaller,
} from './signup-features.service.js';

const pristine = (): StageRow[] =>
  DEFAULT_PIPELINE_STAGES.map((s, i) => ({
    id: `id-${s.slug}`,
    name: s.name,
    slug: s.slug,
    kind: s.kind,
    order: i,
  }));

describe('sign-up features: cleaning', () => {
  it('returns null when nothing (or junk) was sent, so old clients change nothing', () => {
    expect(cleanFeatureAnswers(undefined)).toBeNull();
    expect(cleanFeatureAnswers({ chosen: ['rocket'] })).toBeNull();
    expect(cleanFeatureAnswers('bot')).toBeNull();
  });

  it('keeps known features in a fixed order and drops answers of features not chosen', () => {
    const f = cleanFeatureAnswers({
      chosen: ['work', 'bot', 'x'],
      leads: { stages: ['A', 'B'] },
      work: {
        steps: [' Cutting ', 'cutting', 'Polishing', 5],
        reportTime: 'noon',
      },
    })!;
    expect(f.chosen).toEqual(['bot', 'work']);
    expect(f.leads).toBeUndefined();
    expect(f.work!.steps).toEqual(['Cutting', 'Polishing']);
    expect(f.work!.reportTime).toBeUndefined();
  });

  it('splits typed handler names and normalises the GST number', () => {
    const f = cleanFeatureAnswers({
      chosen: ['leads', 'quotes'],
      leads: {
        handlers: 'team',
        handlerNames: 'Rahul, Priya / Amit',
        gap: 'next_day',
        lost: 15,
      },
      quotes: { gst: 'yes', gstin: ' 08abcde1234f1z5 ', quoteBy: 'bot_draft' },
    })!;
    expect(f.leads!.handlerNames).toEqual(['Rahul', 'Priya', 'Amit']);
    expect(f.leads!.lost).toBe('15');
    expect(f.quotes!.gstin).toBe('08ABCDE1234F1Z5');
  });
});

describe('sign-up features: answers → settings', () => {
  it('lays the owner stages on a fresh pipeline (slugs kept: auto-move rules keep working)', () => {
    const plan = planStages(pristine(), [
      'New enquiry',
      'Rate sent',
      'Negotiation',
      'Order confirmed',
      'Lost',
    ]);
    if ('skip' in plan) throw new Error(plan.skip);
    expect(plan.update.map((u) => [u.id, u.name])).toEqual([
      ['id-new', 'New enquiry'],
      ['id-contacted', 'Rate sent'],
      ['id-qualified', 'Negotiation'],
      ['id-won', 'Order confirmed'],
      ['id-lost', 'Lost'],
      ['id-future', 'Future / Nurture Later'],
    ]);
    expect(plan.create).toEqual([]);
    expect(plan.remove).toEqual(['id-proposal', 'id-negotiation']);
  });

  it('adds stages beyond the five open slots', () => {
    const plan = planStages(pristine(), [
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
      'g',
      'Won',
    ]);
    if ('skip' in plan) throw new Error(plan.skip);
    expect(plan.create.map((c) => c.name)).toEqual(['f', 'g']);
    expect(plan.remove).toEqual([]);
  });

  it('leaves a pipeline the owner already changed alone', () => {
    const rows = pristine();
    rows[1].name = 'Called';
    expect(planStages(rows, ['A', 'B', 'Lost'])).toEqual({
      skip: 'the pipeline was already changed',
    });
    expect(planStages(pristine(), ['Only'])).toEqual({
      skip: 'fewer than 2 stages',
    });
  });

  it('turns the follow-up gap and the lost rule into the follow-up policy', () => {
    expect(followupPolicyArgs(undefined, undefined)).toBeNull();
    expect(followupPolicyArgs('next_day', '7')).toEqual({
      followupCadence: 'ladder',
      followupScheduleHours: [24],
      followupMaxAttempts: 7,
      followupEscalateAfterSilenceHours: 24,
    });
    expect(followupPolicyArgs('weekly', '30')).toMatchObject({
      followupScheduleHours: [168],
      followupMaxAttempts: 4,
      followupEscalateAfterSilenceHours: 48,
    });
    expect(followupPolicyArgs('same_day', 'never')).toEqual({
      followupCadence: 'ladder',
      followupScheduleHours: [4],
      followupMaxAttempts: 10,
    });
  });

  it('routes new leads to the owner, or to the team members named', () => {
    const members = [
      { userId: 'o', name: 'Ankit Jain', role: 'owner' },
      { userId: 'r', name: 'Rahul Sharma', role: 'agent' },
    ];
    expect(routingAssignees('me', ['Rahul'], members, 'o')).toEqual({
      userIds: ['o'],
      unmatched: [],
    });
    expect(routingAssignees('team', ['rahul', 'Priya'], members, 'o')).toEqual({
      userIds: ['r'],
      unmatched: ['Priya'],
    });
    expect(routingAssignees('both', ['Rahul'], members, 'o')).toEqual({
      userIds: ['o', 'r'],
      unmatched: [],
    });
    // Nobody invited yet: the owner gets the leads, the names wait for the setup chat.
    expect(routingAssignees('team', ['Priya'], members, 'o')).toEqual({
      userIds: ['o'],
      unmatched: ['Priya'],
    });
    expect(routingAssignees(undefined, [], members, 'o')).toBeNull();
  });

  it('maps who makes quotations and checks the GST number format', () => {
    expect(quoteModeFor('bot_draft')).toBe('draft');
    expect(quoteModeFor('team')).toBe('off');
    expect(quoteModeFor(undefined)).toBeNull();
    expect(looksLikeGstin('08ABCDE1234F1Z5')).toBe(true);
    expect(looksLikeGstin('12345')).toBe(false);
  });

  it('builds a valid work-flow blueprint from the steps', () => {
    const bp = workBlueprint([
      'Order received',
      'Cutting',
      'Polishing / finishing',
      'Dispatch',
    ])!;
    expect(checkBlueprint(bp)).toEqual([]);
    expect(bp.forms.map((f) => f.name)).toEqual([
      'Order received',
      'Cutting',
      'Polishing / finishing',
      'Dispatch',
    ]);
    expect(bp.chains[0].steps.map((s) => [s.key, s.next])).toEqual([
      ['cutting', 'polishing_finishing'],
      ['polishing_finishing', 'dispatch'],
      ['dispatch', '@end'],
    ]);
    expect(workBlueprint(['Only one'])).toBeNull();
    // A step called "Job" or a number-only name still gives valid keys.
    expect(
      checkBlueprint(workBlueprint(['Start', 'Job', '2nd check'])!),
    ).toEqual([]);
  });

  it('writes readable English answer lines for the setup chat and the sign-up lead', () => {
    const lines = featureAnswerLines(
      cleanFeatureAnswers({
        chosen: ['leads', 'marketing'],
        leads: { stages: ['A', 'B'], lost: 'never' },
      })!,
    );
    expect(lines).toEqual([
      {
        key: 'f.chosen',
        question: 'What they want Leadhood to do',
        answer: 'leads, marketing',
      },
      {
        key: 'f.leads.stages',
        question: 'Lead stages (in order)',
        answer: 'A → B',
      },
      {
        key: 'f.leads.lost',
        question: 'Mark a lead lost',
        answer: 'Never — keep following up',
      },
    ]);
  });
});

describe('SignupFeaturesService.apply', () => {
  const ctx = { userId: 'o', organizationId: 'org', role: 'owner' };
  const db = (members: unknown[] = []) =>
    ({
      db: {
        select: () => ({
          from: () => ({
            innerJoin: () => ({ where: () => Promise.resolve(members) }),
          }),
        }),
      },
    }) as any;

  function caller(fail: string[] = []) {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const fn: SignupToolCaller = (_c, name, args) => {
      calls.push({ name, args });
      if (fail.includes(name))
        return Promise.resolve({
          isError: true,
          structuredContent: { error: `${name} broke` },
        });
      if (name === 'list_lead_stages')
        return Promise.resolve({ structuredContent: { items: pristine() } });
      if (name === 'preview_flow_blueprint')
        return Promise.resolve({
          structuredContent: { ok: true, applied: false },
        });
      return Promise.resolve({ structuredContent: { ok: true } });
    };
    return { fn, calls };
  }

  it('changes each area through the owner tools and only previews the work flow', async () => {
    const { fn, calls } = caller();
    const svc = new SignupFeaturesService(
      db([{ userId: 'o', name: 'Ankit', role: 'owner' }]),
      undefined,
      fn,
    );
    const f = cleanFeatureAnswers({
      chosen: ['bot', 'leads', 'quotes', 'work'],
      leads: {
        stages: ['New enquiry', 'Quote sent', 'Won', 'Lost'],
        gap: 'next_day',
        lost: '15',
        handlers: 'me',
      },
      quotes: { gst: 'yes', gstin: '08ABCDE1234F1Z5', quoteBy: 'bot_draft' },
      work: { steps: ['Order', 'Cutting', 'Dispatch'] },
    })!;
    const res = await svc.apply(ctx, f);
    expect(res.applied).toEqual({
      stages: 'applied',
      followups: 'applied',
      routing: 'applied',
      gstin: 'applied',
      quoteMode: 'applied',
      work: 'preview (waits for the owner)',
    });
    expect(res.workPreview).toEqual({ ok: true, applied: false });
    const names = calls.map((c) => c.name);
    expect(names).not.toContain('apply_flow_blueprint');
    expect(names.filter((n) => n === 'delete_lead_stage')).toHaveLength(3);
    expect(
      calls.find((c) => c.name === 'delete_lead_stage')!.args.confirm,
    ).toBe(true);
    expect(
      calls.find((c) => c.name === 'update_ai_orchestration_settings')!.args,
    ).toMatchObject({ followupScheduleHours: [24], followupMaxAttempts: 8 });
    expect(
      calls.find((c) => c.name === 'create_routing_rule')!.args,
    ).toMatchObject({ assignUserIds: ['o'], triggers: ['lead_created'] });
    expect(
      calls.find((c) => c.name === 'update_document_settings')!.args,
    ).toEqual({ gstin: '08ABCDE1234F1Z5' });
    expect(
      calls.find((c) => c.name === 'update_agent_watch_settings')!.args,
    ).toEqual({ quoteMode: 'draft' });
    // The gap is also a real follow-up rule (the setup checklist ticks from it).
    expect(calls.find((c) => c.name === 'create_followup_rule')!.args).toEqual({
      ruleName: 'Silent customer follow-up (from sign-up)',
      triggerCondition: 'no_reply',
      delayHours: 24,
      aiAssisted: true,
      isActive: true,
    });
  });

  it('never makes a second sign-up follow-up rule', async () => {
    const calls: string[] = [];
    const fn: SignupToolCaller = (_c, name) => {
      calls.push(name);
      if (name === 'list_followup_rules')
        return Promise.resolve({
          structuredContent: {
            items: [{ ruleName: 'Silent customer follow-up (from sign-up)' }],
          },
        });
      return Promise.resolve({ structuredContent: { ok: true } });
    };
    const res = await new SignupFeaturesService(db(), undefined, fn).apply(
      ctx,
      cleanFeatureAnswers({ chosen: ['leads'], leads: { gap: 'same_day' } })!,
    );
    expect(res.applied.followups).toBe('applied');
    expect(calls).not.toContain('create_followup_rule');
  });

  it('one failing area never stops the others; marketing and bot alone change nothing', async () => {
    const { fn, calls } = caller(['update_ai_orchestration_settings']);
    const svc = new SignupFeaturesService(db(), undefined, fn);
    const res = await svc.apply(
      ctx,
      cleanFeatureAnswers({
        chosen: ['leads'],
        leads: { gap: 'weekly', stages: [], handlers: 'me' },
      })!,
    );
    expect(res.applied.followups).toBe(
      'failed: update_ai_orchestration_settings broke',
    );
    expect(res.applied.routing).toBe('applied');
    expect(res.applied.stages).toBe('skipped: fewer than 2 stages');

    const quiet = caller();
    const res2 = await new SignupFeaturesService(
      db(),
      undefined,
      quiet.fn,
    ).apply(ctx, cleanFeatureAnswers({ chosen: ['bot', 'marketing'] })!);
    expect(res2).toEqual({ applied: {}, workPreview: null });
    expect(quiet.calls).toEqual([]);
    expect(calls.length).toBeGreaterThan(0);
  });

  it('skips a GST number in the wrong format instead of failing', async () => {
    const { fn, calls } = caller();
    const res = await new SignupFeaturesService(db(), undefined, fn).apply(
      ctx,
      cleanFeatureAnswers({
        chosen: ['quotes'],
        quotes: { gst: 'some', gstin: '1234' },
      })!,
    );
    expect(res.applied.gstin).toBe('skipped: GST number is not valid');
    expect(calls.map((c) => c.name)).not.toContain('update_document_settings');
  });
});

describe('validTimeZone (browser time zone saved at sign-up)', () => {
  it('keeps a real IANA zone and drops anything else', () => {
    expect(validTimeZone('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(validTimeZone('Mars/Base')).toBeNull();
    expect(validTimeZone(42)).toBeNull();
    expect(validTimeZone('')).toBeNull();
  });
});
