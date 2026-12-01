/**
 * Missed task → DoubleTick fallback against a real (local) Postgres — the candidate / repeat /
 * reply SQL. Nothing is sent: the template sender and notifications are stubs.
 *
 * Runs only with MISSED_FALLBACK_DB_URL set to a LOCAL database that already has migration 0195:
 *   MISSED_FALLBACK_DB_URL=postgresql://…@localhost:5433/whatsapp_crm npx jest missed-task-fallback.db
 */
import { randomUUID } from 'crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service';
import {
  conversations,
  followupFallbacks,
  leadStages,
  leads,
  messages,
  organizationMemberships,
  tasks,
  whatsappInstances,
  whatsappTemplates,
} from '../../../core/database/schema';
import { MissedTaskFallbackService } from '../missed-task-fallback.service';

const DB_URL = process.env.MISSED_FALLBACK_DB_URL || '';
const run = /@(localhost|127\.0\.0\.1):/.test(DB_URL)
  ? describe
  : describe.skip;

run('MissedTaskFallbackService (local DB)', () => {
  let database: DatabaseService;
  let service: MissedTaskFallbackService;
  const sends: Array<{
    conversationId: string;
    templateId: string;
    extraMetadata?: any;
  }> = [];
  const notes: Array<{ userId: string; title: string }> = [];

  let orgId: string;
  let agentId: string;
  const ids = {
    instance: randomUUID(),
    evolution: randomUUID(),
    openStage: randomUUID(),
    lostStage: randomUUID(),
  };
  const created = {
    leads: [] as string[],
    convs: [] as string[],
    templates: [] as string[],
  };
  // Monday 2026-10-26 12:00 IST.
  const NOW = new Date('2026-10-26T06:30:00Z');
  const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000);
  const settings = {
    timezone: 'Asia/Kolkata',
    aiSettings: {
      followupPolicy: {
        missedTaskFallbackEnabled: true,
        fallbackAfterHours: 48,
        fallbackMaxPerDay: 10,
      },
    },
  };

  async function lead(opts: {
    phone: string;
    stageId?: string;
    labels?: string[];
    taskAgeHours?: number;
    agentMessageAfterTask?: boolean;
  }) {
    const convId = randomUUID();
    const leadId = randomUUID();
    await database.db.insert(conversations).values({
      id: convId,
      organizationId: orgId,
      customerPhone: opts.phone,
      labels: opts.labels || [],
    });
    await database.db.insert(leads).values({
      id: leadId,
      organizationId: orgId,
      name: `Fallback test ${opts.phone}`,
      conversationId: convId,
      stageId: opts.stageId || ids.openStage,
      assignedUserId: agentId,
    } as any);
    created.leads.push(leadId);
    created.convs.push(convId);
    const taskCreated = hoursAgo(opts.taskAgeHours ?? 60);
    await database.db.insert(messages).values({
      organizationId: orgId,
      conversationId: convId,
      senderType: 'customer',
      content: 'Italian white marble rate?',
      // The chat runs on the agent's personal (Evolution) number.
      metadata: { providerInstanceId: `fallback-test-evo-${ids.evolution}` },
      createdAt: hoursAgo(80),
    });
    const [task] = await database.db
      .insert(tasks)
      .values({
        organizationId: orgId,
        title: 'Call customer',
        assignedToId: agentId,
        leadId,
        conversationId: convId,
        source: 'silent_lead',
        dueAt: taskCreated,
        createdAt: taskCreated,
      })
      .returning({ id: tasks.id });
    if (opts.agentMessageAfterTask) {
      await database.db.insert(messages).values({
        organizationId: orgId,
        conversationId: convId,
        senderType: 'user',
        content: 'Sir call kiya tha',
        metadata: { sentBy: agentId },
        createdAt: hoursAgo(10),
      });
    }
    return { leadId, convId, taskId: task.id };
  }

  beforeAll(async () => {
    database = new DatabaseService({
      get: (k: string) => (k === 'DATABASE_URL' ? DB_URL : process.env[k]),
    } as any);
    const [m] = await database.db
      .select({
        orgId: organizationMemberships.organizationId,
        userId: organizationMemberships.userId,
      })
      .from(organizationMemberships)
      .limit(1);
    orgId = m.orgId;
    agentId = m.userId;
    await database.db.insert(whatsappInstances).values({
      id: ids.instance,
      organizationId: orgId,
      name: 'Fallback test DT',
      provider: 'doubletick',
      providerInstanceId: `fallback-test-${ids.instance}`,
      status: 'CONNECTED',
    } as any);
    await database.db.insert(whatsappInstances).values({
      id: ids.evolution,
      organizationId: orgId,
      name: 'Fallback test personal',
      provider: 'evolution',
      providerInstanceId: `fallback-test-evo-${ids.evolution}`,
      status: 'CONNECTED',
    } as any);
    for (const name of ['fu_requirement_check', 'it_white_floor_visit']) {
      const id = randomUUID();
      created.templates.push(id);
      await database.db.insert(whatsappTemplates).values({
        id,
        organizationId: orgId,
        whatsappInstanceId: ids.instance,
        name,
        language: 'en',
        category: 'UTILITY',
        status: 'APPROVED',
      });
    }
    await database.db.insert(leadStages).values([
      {
        id: ids.openStage,
        organizationId: orgId,
        name: 'Fallback test Requirement Collected',
      } as any,
      {
        id: ids.lostStage,
        organizationId: orgId,
        name: 'Fallback test Lost',
        kind: 'lost',
      } as any,
    ]);

    service = new MissedTaskFallbackService(
      database,
      {
        createNotification: async (_o: string, userId: string, title: string) =>
          notes.push({ userId, title }),
      } as any,
      { get: async () => ['Type: Vendor'] } as any,
      {
        send: async (input: any) => {
          sends.push(input);
          const [msg] = await database.db
            .insert(messages)
            .values({
              organizationId: orgId,
              conversationId: input.conversationId,
              senderType: 'user',
              content: 'template',
              metadata: {
                templateName: 'x',
                sentBy: 'system',
                ...(input.extraMetadata || {}),
              },
              createdAt: NOW,
            })
            .returning({ id: messages.id });
          return { message: msg };
        },
      } as any,
    );
  });

  afterAll(async () => {
    if (!database) return;
    if (created.leads.length) {
      await database.db
        .delete(followupFallbacks)
        .where(inArray(followupFallbacks.leadId, created.leads));
      await database.db
        .delete(tasks)
        .where(inArray(tasks.leadId, created.leads));
      await database.db.delete(leads).where(inArray(leads.id, created.leads));
    }
    if (created.convs.length)
      await database.db
        .delete(conversations)
        .where(inArray(conversations.id, created.convs));
    await database.db
      .delete(whatsappTemplates)
      .where(inArray(whatsappTemplates.id, created.templates));
    await database.db
      .delete(whatsappInstances)
      .where(inArray(whatsappInstances.id, [ids.instance, ids.evolution]));
    await database.db
      .delete(leadStages)
      .where(inArray(leadStages.id, [ids.openStage, ids.lostStage]));
    await (database as any).client?.end?.();
  });

  it('sends one template for a missed task, skips closed / stop-label / worked leads, never twice', async () => {
    const tag = String(Date.now()).slice(-7);
    const missed = await lead({ phone: `+91990${tag}` });
    const tooNew = await lead({ phone: `+91991${tag}`, taskAgeHours: 20 });
    const worked = await lead({
      phone: `+91992${tag}`,
      agentMessageAfterTask: true,
    });
    const lost = await lead({ phone: `+91993${tag}`, stageId: ids.lostStage });
    const vendor = await lead({
      phone: `+91994${tag}`,
      labels: ['Type: Vendor'],
    });
    // No WhatsApp number on the chat (e.g. an Instagram id in customer_phone) → never a candidate.
    const noNumber = await lead({ phone: `+91998${tag}` });
    await database.db
      .update(messages)
      .set({ metadata: {} })
      .where(eq(messages.conversationId, noNumber.convId));

    const first = await service.runOrg(orgId, settings, NOW);
    const mine = sends.filter((s) =>
      [missed, tooNew, worked, lost, vendor].some(
        (l) => l.convId === s.conversationId,
      ),
    );
    expect(mine.map((s) => s.conversationId)).toEqual([missed.convId]);
    expect(mine[0].extraMetadata.autoFallback).toMatchObject({
      reason: 'task_missed',
      taskId: missed.taskId,
    });
    expect(first.sent).toBeGreaterThanOrEqual(1);

    const rows = await database.db
      .select()
      .from(followupFallbacks)
      .where(
        inArray(followupFallbacks.leadId, [
          missed.leadId,
          tooNew.leadId,
          worked.leadId,
          lost.leadId,
          vendor.leadId,
        ]),
      );
    const byLead = Object.fromEntries(rows.map((r) => [r.leadId, r]));
    expect(byLead[missed.leadId]).toMatchObject({
      skippedReason: null,
      deliveryStatus: 'queued',
    });
    expect(byLead[missed.leadId].sentAt).toBeTruthy();
    expect(byLead[lost.leadId]?.skippedReason).toBe('closed_stage');
    expect(byLead[vendor.leadId]?.skippedReason).toBe('stop_label');
    expect(byLead[tooNew.leadId]).toBeUndefined();
    expect(byLead[worked.leadId]).toBeUndefined();
    const [noNumberRow] = await database.db
      .select()
      .from(followupFallbacks)
      .where(eq(followupFallbacks.leadId, noNumber.leadId));
    expect(noNumberRow).toBeUndefined();
    expect(sends.some((x) => x.conversationId === noNumber.convId)).toBe(false);

    const [task] = await database.db
      .select({ metadata: tasks.metadata })
      .from(tasks)
      .where(eq(tasks.id, missed.taskId));
    expect((task.metadata as any).fallbackId).toBe(byLead[missed.leadId].id);
    expect(
      notes.some((n) => n.userId === agentId && /DoubleTick/.test(n.title)),
    ).toBe(true);

    // Next run: the task already has a row → nothing new for it.
    const before = sends.length;
    await service.runOrg(
      orgId,
      settings,
      new Date(NOW.getTime() + 30 * 60_000),
    );
    expect(
      sends.slice(before).some((s) => s.conversationId === missed.convId),
    ).toBe(false);
  });

  it('a second missed task for the same number within 7 days waits (no send, no row — retried later)', async () => {
    const tag = String(Date.now()).slice(-7);
    const a = await lead({ phone: `+91995${tag}` });
    await service.runOrg(orgId, settings, NOW);
    // A new overdue task on the same lead (same number) a little later.
    const convId = a.convId;
    const leadId = a.leadId;
    const t = hoursAgo(55);
    await database.db.insert(tasks).values({
      organizationId: orgId,
      title: 'Call again',
      assignedToId: agentId,
      leadId,
      conversationId: convId,
      dueAt: t,
      createdAt: t,
    });
    const before = sends.length;
    await service.runOrg(
      orgId,
      settings,
      new Date(NOW.getTime() + 60 * 60_000),
    );
    expect(sends.slice(before).some((s) => s.conversationId === convId)).toBe(
      false,
    );
    const rows = await database.db
      .select()
      .from(followupFallbacks)
      .where(eq(followupFallbacks.leadId, leadId));
    expect(rows.map((r) => r.skippedReason)).toEqual([null]);
  });

  it('report scope: agent sees own rows, a manager only their team, owner everything', async () => {
    const tag = String(Date.now()).slice(-7);
    const l = await lead({ phone: `+91999${tag}` });
    await service.runOrg(orgId, settings, NOW);
    const has = (r: { items: Array<{ leadId: string }> }) =>
      r.items.some((i) => i.leadId === l.leadId);

    expect(
      has(await service.list(orgId, {}, { userId: agentId, role: 'agent' })),
    ).toBe(true);
    expect(
      has(await service.list(orgId, {}, { userId: agentId, role: 'owner' })),
    ).toBe(true);
    // A manager nobody reports to: not this agent's row.
    expect(
      has(
        await service.list(
          orgId,
          {},
          { userId: randomUUID(), role: 'manager' },
        ),
      ),
    ).toBe(false);
    // Asking for another agent's rows does not widen an agent's view.
    expect(
      (
        await service.list(
          orgId,
          { agentId: randomUUID() },
          { userId: agentId, role: 'agent' },
        )
      ).items.length,
    ).toBe(0);
  });

  it('a customer reply after the template is recorded and becomes a task for the agent', async () => {
    const tag = String(Date.now()).slice(-7);
    const l = await lead({ phone: `+91996${tag}` });
    await service.runOrg(orgId, settings, NOW);
    await database.db.insert(messages).values({
      organizationId: orgId,
      conversationId: l.convId,
      senderType: 'customer',
      content: 'Haan, kal aata hoon',
      createdAt: new Date(NOW.getTime() + 3600_000),
    });
    await service.syncOutcomes(orgId, new Date(NOW.getTime() + 2 * 3600_000));
    const [row] = await database.db
      .select()
      .from(followupFallbacks)
      .where(eq(followupFallbacks.leadId, l.leadId));
    expect(row.customerRepliedAt).toBeTruthy();
    // The missed task is still open → raised to high, no second task.
    const [missedTask] = await database.db
      .select()
      .from(tasks)
      .where(eq(tasks.id, l.taskId));
    expect(missedTask.priority).toBe('high');
    expect((missedTask.metadata as any).fallbackCustomerRepliedAt).toBeTruthy();
    const replyTasks = await database.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        sql`${tasks.leadId} = ${l.leadId} AND ${tasks.source} = 'missed_task_fallback_reply'`,
      );
    expect(replyTasks).toHaveLength(0);

    // Missed task closed (e.g. silent-lead task closed on the reply) → a new task for the agent.
    const l2 = await lead({ phone: `+91997${tag}` });
    await service.runOrg(orgId, settings, NOW);
    await database.db
      .update(tasks)
      .set({ status: 'done' })
      .where(eq(tasks.id, l2.taskId));
    await database.db.insert(messages).values({
      organizationId: orgId,
      conversationId: l2.convId,
      senderType: 'customer',
      content: 'Rate bhejo',
      createdAt: new Date(NOW.getTime() + 3600_000),
    });
    await service.syncOutcomes(orgId, new Date(NOW.getTime() + 2 * 3600_000));
    const newTasks = await database.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        sql`${tasks.leadId} = ${l2.leadId} AND ${tasks.source} = 'missed_task_fallback_reply'`,
      );
    expect(newTasks).toHaveLength(1);

    const list = await service.list(orgId, { status: 'replied' });
    expect(list.items.some((i) => i.leadId === l.leadId)).toBe(true);
  });
});
