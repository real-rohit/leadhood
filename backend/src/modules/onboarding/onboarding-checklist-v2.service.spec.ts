/**
 * OnboardingService.getStatus with a fake database: new workspaces (checklist v2) get groups, owner
 * words, auto-ticks from real data and no own-key step while Leadhood AI credits cover them; existing
 * workspaces get exactly the old checklist.
 */
import { OnboardingService } from './onboarding.service.js';
import { CHECKLIST_V2_SINCE } from './checklist-v2.util.js';
import { DEFAULT_PIPELINE_STAGES } from '../leads/utils/stage-slug.util.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import {
  organizations,
  users,
  organizationMemberships,
  businessProfiles,
  whatsappInstances,
  invitations,
  products,
  leadStages,
  aiBehaviorRules,
  followupRules,
} from '../../core/database/schema/index.js';

type World = {
  createdAt: Date;
  settings?: Record<string, any>;
  advancedPrompt?: string | null;
  stageNames?: string[];
  whatsappConnected?: boolean;
  products?: number;
  /** Count for organization_memberships count queries (agents / non-owners). */
  members?: number;
  invites?: number;
  behaviorRules?: number;
  followupRules?: number;
  platform?: { enabled: boolean; byokMode?: string };
};

/** A drizzle-like chain: `select(fields).from(table)…` resolves to rows picked by table and fields. */
function fakeDb(w: World) {
  const rows = (table: unknown, fields: Record<string, unknown>) => {
    const isCount = 'n' in fields;
    if (table === organizations)
      return [{ settings: w.settings ?? {}, createdAt: w.createdAt }];
    if (table === platformSettings)
      return w.platform ? [{ value: w.platform }] : [];
    if (table === users) return [{ profile: {} }];
    if (table === businessProfiles)
      return [
        {
          companyName: 'Shree Ram Stone',
          industry: 'Marble & granite',
          description: 'Marble and granite in Kishangarh',
          advancedPrompt: w.advancedPrompt ?? null,
        },
      ];
    if (table === whatsappInstances)
      return w.whatsappConnected ? [{ id: 'wa1' }] : [];
    if (table === leadStages)
      return (w.stageNames ?? DEFAULT_PIPELINE_STAGES.map((s) => s.name)).map(
        (name) => ({ name }),
      );
    if (!isCount) return [{ settings: {} }];
    const n =
      table === organizationMemberships
        ? (w.members ?? 0)
        : table === invitations
          ? (w.invites ?? 0)
          : table === products
            ? (w.products ?? 0)
            : table === aiBehaviorRules
              ? (w.behaviorRules ?? 0)
              : table === followupRules
                ? (w.followupRules ?? 0)
                : 0;
    return [{ n }];
  };
  const chain = (fields: Record<string, unknown>) => {
    let table: unknown;
    const q: any = {
      from: (t: unknown) => ((table = t), q),
      where: () => q,
      limit: () => q,
      orderBy: () => q,
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve(rows(table, fields)).then(ok, bad),
    };
    return q;
  };
  return {
    select: (fields: Record<string, unknown> = {}) => chain(fields),
    execute: jest.fn().mockResolvedValue([]),
  };
}

const NEW = new Date(new Date(CHECKLIST_V2_SINCE).getTime() + 3_600_000);
const OLD = new Date('2026-06-01T00:00:00Z');
const status = (w: World, role = 'owner') =>
  new OnboardingService({ db: fakeDb(w) } as any).getStatus(
    'user-1',
    '00000000-0000-4000-8000-000000000001',
    role,
  );
const byId = (st: { steps: any[] }) => new Map(st.steps.map((s) => [s.id, s]));

describe('setup checklist: existing workspaces see no change', () => {
  it('keeps the old steps, words and groups, with no v2 fields', async () => {
    const st: any = await status({
      createdAt: OLD,
      platform: { enabled: true },
      advancedPrompt: 'Sign-up instructions',
      stageNames: ['Enquiry', 'Won'],
    });
    expect(st.checklistVersion).toBeUndefined();
    expect(st.groups).toBeUndefined();
    expect(st.trial).toBeUndefined();
    const steps = byId(st);
    expect(steps.get('ai_key')).toMatchObject({
      title: 'Add your AI key',
      titleKey: 'webOnboarding.steps.ai_key.title',
      done: true,
    });
    expect(steps.get('ai_key').hidden).toBeUndefined();
    for (const s of st.steps) expect(s.stage).toBeUndefined();
    // Old rules: instructions alone do not tick the AI salesperson; stages alone do not tick the pipeline.
    expect(steps.get('ai_salesperson').done).toBe(false);
    expect(steps.get('pipeline').done).toBe(false);
    expect(st.steps[0].id).toBe('mcp_connected');
  });

  it('an old workspace forced to v2 gets the new list (support switch)', async () => {
    const st: any = await status({
      createdAt: OLD,
      settings: { onboarding: { checklist: 'v2' } },
    });
    expect(st.checklistVersion).toBe(2);
  });
});

describe('setup checklist v2: new workspaces', () => {
  it('groups the steps Today / This week / Later after the basics, with time and why', async () => {
    const st: any = await status({
      createdAt: NEW,
      platform: { enabled: true },
    });
    expect(st.checklistVersion).toBe(2);
    expect(st.groups.map((g: any) => g.id)).toEqual([
      'basics',
      'today',
      'this_week',
      'later',
    ]);
    const group = (id: string) =>
      st.groups.find((g: any) => g.id === id).stepIds;
    expect(group('today')).toEqual([
      'whatsapp_connected',
      'products',
      'invite_team',
    ]);
    expect(group('this_week')).toEqual([
      'lead_sources',
      'import_leads',
      'followups',
      'escalations',
      'ai_training',
    ]);
    expect(group('later')).toEqual([
      'operations',
      'social_media',
      'mcp_connected',
    ]);
    const wa = byId(st).get('whatsapp_connected');
    expect(wa).toMatchObject({
      stage: 'today',
      minutes: 2,
      whyKey: 'onboardingChecklist.steps.whatsapp_connected.why',
    });
    expect(wa.why).toBeTruthy();
  });

  it('hides the own AI key step while Leadhood AI credits cover the workspace', async () => {
    const st: any = await status({
      createdAt: NEW,
      platform: { enabled: true, byokMode: 'optional' },
    });
    const key = byId(st).get('ai_key');
    expect(key).toMatchObject({ hidden: true, done: true });
    expect(st.groups.flatMap((g: any) => g.stepIds)).not.toContain('ai_key');
  });

  it('keeps the own AI key step when the workspace must bring its own key (AI would not work otherwise)', async () => {
    const st: any = await status({
      createdAt: NEW,
      platform: { enabled: true, byokMode: 'required' },
    });
    const key = byId(st).get('ai_key');
    expect(key.hidden).toBeUndefined();
    expect(key.done).toBe(false);
    expect(st.groups.find((g: any) => g.id === 'later').stepIds).toContain(
      'ai_key',
    );
  });

  it('ticks steps from real data: sign-up instructions, new stages, team, WhatsApp, products', async () => {
    const bare: any = await status({
      createdAt: NEW,
      platform: { enabled: true },
    });
    const before = byId(bare);
    for (const id of [
      'ai_salesperson',
      'pipeline',
      'invite_team',
      'whatsapp_connected',
      'products',
    ])
      expect(before.get(id).done).toBe(false);
    // Profile from the pop-up is real data and ticks as before.
    expect(before.get('business_identity').done).toBe(true);

    const st: any = await status({
      createdAt: NEW,
      platform: { enabled: true },
      advancedPrompt: 'You are the sales assistant of Shree Ram Stone…',
      stageNames: ['Enquiry', 'Site visit', 'Quote sent', 'Won', 'Lost'],
      members: 1,
      whatsappConnected: true,
      products: 4,
      followupRules: 1,
    });
    const after = byId(st);
    for (const id of [
      'ai_salesperson',
      'pipeline',
      'invite_team',
      'whatsapp_connected',
      'products',
      'followups',
    ])
      expect(after.get(id).done).toBe(true);
    expect(st.groups.find((g: any) => g.id === 'today')).toMatchObject({
      done: 3,
      total: 3,
      minutesLeft: 0,
    });
  });

  it('never ticks from pop-up flags: a submitted brief alone changes nothing', async () => {
    const st: any = await status({
      createdAt: NEW,
      settings: {
        signupBrief: { required: true, submittedAt: '2026-11-18T10:00:00Z' },
        signupBriefFeatures: ['bot', 'leads'],
      },
    });
    const steps = byId(st);
    expect(steps.get('pipeline').done).toBe(false);
    expect(steps.get('followups').done).toBe(false);
    expect(steps.get('ai_salesperson').done).toBe(false);
  });

  it('shows the trial state, waiting for WhatsApp when Part 2 says so', async () => {
    const waiting: any = await status({
      createdAt: NEW,
      settings: {
        subscription: {
          plan: 'trial',
          status: 'trial',
          trialEndsAt: null,
          trialStartsOnWhatsApp: true,
          trialDays: 7,
        },
      },
    });
    expect(waiting.trial).toMatchObject({ state: 'waiting', days: 7 });
    const running: any = await status({
      createdAt: NEW,
      settings: {
        subscription: {
          plan: 'trial',
          status: 'trial',
          trialEndsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
        },
      },
    });
    expect(running.trial.state).toBe('running');
  });

  it('team members keep their own short tour list (no v2 fields)', async () => {
    const st: any = await status({ createdAt: NEW }, 'agent');
    expect(st.checklistVersion).toBeUndefined();
    expect(st.steps.map((s: any) => s.id)).toContain('welcome');
  });
});
