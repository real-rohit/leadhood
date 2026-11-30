import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { OrgPhoneNumbersService } from './org-phone-numbers.service.js';
import { OrganizationsService } from './organizations.service.js';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import { AuthService } from '../../shared/auth/auth.service.js';
import { resetOrgPhoneHideMemory } from './org-phone-hide.util.js';

// Needs a migrated scratch/local DB (ORG_PHONES_TEST_DATABASE_URL). Writes only its own two test orgs.
const url = process.env.ORG_PHONES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('Organization phone numbers hide their chats and leads (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const realtime = { emitToOrganization: jest.fn(), emitToUser: jest.fn() };
  const phones = new OrgPhoneNumbersService({ db } as any, realtime as any);
  const orgs = new OrganizationsService({ db } as any, {} as any, undefined, realtime as any);
  const instances = new WhatsappInstancesService(
    { db } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { get: () => undefined } as any,
    { emit: jest.fn() } as any,
    undefined,
    undefined,
    realtime as any,
  );

  const orgA = randomUUID();
  const orgB = randomUUID();
  const ownerId = randomUUID();
  const agentId = randomUUID();
  const instanceId = randomUUID();
  const userIds = [ownerId, agentId];

  // Numbers (last 10 digits)
  const AGENT_MAIN = '9811111111'; // member number from the start
  const AGENT_NEW = '9844444444'; // added to the member later
  const INSTANCE_OLD = '9822222222';
  const INSTANCE_NEW = '9866666666';
  const CUSTOMER = '9833333333';
  const CUSTOMER_2 = '9855555555';
  const MEMBER_INTL = '9175551234'; // +91 member number; a US buyer +1 917-555-1234 shares the last 10
  const OWNER_OWN = '9877777777';
  // updateMe's org phone step, without the rest of AuthService's dependencies.
  const auth = Object.assign(Object.create(AuthService.prototype), {
    databaseService: { db },
    logger: { warn: jest.fn() },
  }) as any;

  const conv = async (organizationId: string, phone: string) => {
    const [row] = await db
      .insert(schema.conversations)
      .values({ organizationId, customerPhone: phone } as any)
      .returning({ id: schema.conversations.id });
    return row.id;
  };
  const lead = async (
    organizationId: string,
    phone: string,
    conversationId: string | null,
    isOpen = true,
  ) => {
    const [row] = await db
      .insert(schema.leads)
      .values({ organizationId, name: `Lead ${phone}`, phone, conversationId, isOpen } as any)
      .returning({ id: schema.leads.id });
    return row.id;
  };
  const convDeleted = async (id: string) =>
    (await db.select().from(schema.conversations).where(eq(schema.conversations.id, id)))[0];
  const leadDeleted = async (id: string) =>
    (await db.select().from(schema.leads).where(eq(schema.leads.id, id)))[0]?.deletedAt ?? null;
  const leadRow = async (id: string) =>
    (await db.select().from(schema.leads).where(eq(schema.leads.id, id)))[0];
  const taskDeleted = async (id: string) =>
    (await db.select().from(schema.tasks).where(eq(schema.tasks.id, id)))[0]?.deletedAt ?? null;

  const ids: Record<string, string> = {};

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgA}, ${'phones-a-' + orgA}), (${orgB}, ${'phones-b-' + orgB})`;
    await db.insert(schema.users).values([
      { id: ownerId, email: `owner-${ownerId}@test.invalid`, passwordHash: 'x', name: 'Owner' },
      {
        id: agentId,
        email: `agent-${agentId}@test.invalid`,
        passwordHash: 'x',
        name: 'Agent',
        profile: { whatsappNumber: `+91${AGENT_MAIN}` },
      },
    ] as any);
    await db.insert(schema.organizationMemberships).values([
      { userId: ownerId, organizationId: orgA, role: 'owner' },
      { userId: agentId, organizationId: orgA, role: 'agent' },
    ] as any);
    await db.insert(schema.whatsappInstances).values([
      {
        id: instanceId,
        organizationId: orgA,
        name: 'Shop',
        provider: 'evolution',
        providerInstanceId: `phones-test-${instanceId}`,
        status: 'CONNECTED',
        phoneNumber: `91${INSTANCE_OLD}`,
      },
      {
        organizationId: orgA,
        name: 'Playground Dummy Instance',
        provider: 'evolution',
        providerInstanceId: `playground_instance_${orgA}`,
        status: 'CONNECTED',
        phoneNumber: '+10000000000',
      },
    ] as any);

    ids.agentMainConv = await conv(orgA, `91${AGENT_MAIN}`);
    ids.agentMainLead = await lead(orgA, `91${AGENT_MAIN}`, ids.agentMainConv);
    ids.agentNewConv = await conv(orgA, `91${AGENT_NEW}`);
    ids.agentNewLead = await lead(orgA, `91${AGENT_NEW}`, ids.agentNewConv);
    ids.instanceOldLead = await lead(orgA, `+91 ${INSTANCE_OLD}`, null); // never had a chat
    ids.instanceNewConv = await conv(orgA, `91${INSTANCE_NEW}`);
    ids.customerConv = await conv(orgA, `91${CUSTOMER}`);
    ids.customerLead = await lead(orgA, `91${CUSTOMER}`, ids.customerConv);
    ids.playgroundConv = await conv(orgA, '10000000000');
    ids.otherOrgConv = await conv(orgB, `91${AGENT_MAIN}`);
    ids.otherOrgLead = await lead(orgB, `91${AGENT_MAIN}`, ids.otherOrgConv);
    const [task] = await db
      .insert(schema.tasks)
      .values({ organizationId: orgA, title: 'Call back', leadId: ids.agentNewLead } as any)
      .returning({ id: schema.tasks.id });
    ids.agentNewTask = task.id;
    // A US export buyer: same last 10 digits as the +91 member number, different country code.
    ids.usBuyerConv = await conv(orgA, `1${MEMBER_INTL}`);
    ids.usBuyerLead = await lead(orgA, `+1 ${MEMBER_INTL}`, ids.usBuyerConv);
    // First messaged from the agent's number, the lead's phone later edited to the real customer.
    ids.relinkedLead = await lead(orgA, `91${CUSTOMER_2}`, ids.agentNewConv, false);
    // A lead on the agent's number that belongs to a live customer chat on another number.
    ids.leadOnCustomerChat = await lead(orgA, `91${AGENT_NEW}`, ids.customerConv, false);
    // A chat on the agent's new number someone deleted long ago: its audit trail must stay.
    const [twin] = await db
      .insert(schema.conversations)
      .values({
        organizationId: orgA,
        customerPhone: `91${AGENT_NEW}`,
        deletedAt: new Date('2026-01-01T00:00:00Z'),
      } as any)
      .returning({ id: schema.conversations.id });
    ids.deletedTwin = twin.id;
    ids.ownerOwnConv = await conv(orgA, `91${OWNER_OWN}`);
    ids.customer2Conv = await conv(orgA, `91${CUSTOMER_2}`);
  });

  beforeEach(() => resetOrgPhoneHideMemory());

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await client.end();
  });

  it('a new member number hides only the chats and leads of the NEW number', async () => {
    const res: any = await orgs.updateMember(orgA, 'owner', ownerId, agentId, {
      whatsappNumber: `+91${AGENT_MAIN}`, // unchanged
      extraWhatsappNumbers: [`91${AGENT_NEW}`, `+91 ${MEMBER_INTL}`],
    });
    expect(res.hidden).toEqual({ conversations: 1, leads: 1 });
    expect(await taskDeleted(ids.agentNewTask)).not.toBeNull();
    // Different country code: the US buyer is a customer, not the member.
    expect((await convDeleted(ids.usBuyerConv)).deletedAt).toBeNull();
    expect(await leadDeleted(ids.usBuyerLead)).toBeNull();
    // A lead whose own phone is a real customer stays, even on the member's chat.
    expect(await leadDeleted(ids.relinkedLead)).toBeNull();
    // A lead on the member's number that belongs to a live customer chat stays with that chat.
    expect(await leadDeleted(ids.leadOnCustomerChat)).toBeNull();
    // The chat deleted long ago keeps its own timestamps and no blocker.
    const twin = await convDeleted(ids.deletedTwin);
    expect(twin.deletedAt?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(twin.blockedById).toBeNull();
    // Every hidden item is on the undo list.
    const ledger = await db
      .select()
      .from(schema.orgPhoneHiddenItems)
      .where(eq(schema.orgPhoneHiddenItems.organizationId, orgA));
    expect(ledger.map((r) => r.entityType).sort()).toEqual(['conversation', 'lead', 'task']);
    expect(new Set(ledger.map((r) => r.phoneKey))).toEqual(new Set([`91${AGENT_NEW}`]));
    const hiddenConv = await convDeleted(ids.agentNewConv);
    expect(hiddenConv.deletedAt).not.toBeNull();
    expect(hiddenConv.blockedById).toBe(ownerId);
    expect(await leadDeleted(ids.agentNewLead)).not.toBeNull();
    // The number the member already had is not touched by this save.
    expect((await convDeleted(ids.agentMainConv)).deletedAt).toBeNull();
    expect(await leadDeleted(ids.agentMainLead)).toBeNull();

    // Saving the same numbers again hides nothing.
    const again: any = await orgs.updateMember(orgA, 'owner', ownerId, agentId, {
      extraWhatsappNumbers: [`91${AGENT_NEW}`, `+91 ${MEMBER_INTL}`],
    });
    expect(again.hidden).toBeUndefined();
  });

  it('a WhatsApp number getting a new phone hides that phone’s chats', async () => {
    await instances.updateInstance(orgA, instanceId, { phoneNumber: `91${INSTANCE_NEW}` });
    // Runs in the background: wait for it.
    let row = await convDeleted(ids.instanceNewConv);
    for (let i = 0; i < 50 && !row.deletedAt; i++) {
      await new Promise((r) => setTimeout(r, 50));
      row = await convDeleted(ids.instanceNewConv);
    }
    expect(row.deletedAt).not.toBeNull();
    // The old instance phone is no longer an org number and was never hidden by this change.
    expect(await leadDeleted(ids.instanceOldLead)).toBeNull();
    // Put the old phone back for the cleanup checks below.
    await db
      .update(schema.whatsappInstances)
      .set({ phoneNumber: `91${INSTANCE_OLD}` })
      .where(eq(schema.whatsappInstances.id, instanceId));
  });

  it('cleanup dryRun only counts and writes nothing', async () => {
    const res = await phones.cleanupExisting(orgA, ownerId, true);
    // Agent main number: 1 chat + its lead; old instance number: 1 lead without a chat.
    expect(res).toMatchObject({ dryRun: true, conversations: 1, leads: 2 });
    expect((await convDeleted(ids.agentMainConv)).deletedAt).toBeNull();
    expect(await leadDeleted(ids.agentMainLead)).toBeNull();
    expect(await leadDeleted(ids.instanceOldLead)).toBeNull();
  });

  it('cleanup hides every org number in this org only; customers, playground and other orgs stay', async () => {
    const res = await phones.cleanupExisting(orgA, ownerId, false);
    expect(res).toMatchObject({ dryRun: false, conversations: 1, leads: 2 });
    expect((await convDeleted(ids.agentMainConv)).deletedAt).not.toBeNull();
    expect(await leadDeleted(ids.agentMainLead)).not.toBeNull();
    expect(await leadDeleted(ids.instanceOldLead)).not.toBeNull();

    expect((await convDeleted(ids.customerConv)).deletedAt).toBeNull();
    expect(await leadDeleted(ids.customerLead)).toBeNull();
    expect((await convDeleted(ids.playgroundConv)).deletedAt).toBeNull();
    expect((await convDeleted(ids.otherOrgConv)).deletedAt).toBeNull();
    expect(await leadDeleted(ids.otherOrgLead)).toBeNull();
    expect((await convDeleted(ids.usBuyerConv)).deletedAt).toBeNull();
    expect(await leadDeleted(ids.relinkedLead)).toBeNull();
    expect(await leadDeleted(ids.leadOnCustomerChat)).toBeNull();

    // Nothing left: a second run finds nothing.
    expect(await phones.cleanupExisting(orgA, ownerId, true)).toMatchObject({
      conversations: 0,
      leads: 0,
    });
  });

  it('removing a member number brings back what it hid; a manual delete since is kept', async () => {
    const res: any = await orgs.updateMember(orgA, 'owner', ownerId, agentId, {
      extraWhatsappNumbers: [`+91 ${MEMBER_INTL}`],
    });
    expect(res.restored).toEqual({ conversations: 1, leads: 1, tasks: 1 });
    const back = await convDeleted(ids.agentNewConv);
    expect(back.deletedAt).toBeNull();
    expect(back.blockedAt).toBeNull();
    expect(back.blockedById).toBeNull();
    const backLead = await leadRow(ids.agentNewLead);
    expect(backLead.deletedAt).toBeNull();
    expect(backLead.isOpen).toBe(true);
    expect(await taskDeleted(ids.agentNewTask)).toBeNull();
    // The long-deleted twin was never ours: still deleted.
    expect((await convDeleted(ids.deletedTwin)).deletedAt).not.toBeNull();
    // Nothing more to restore on a second save.
    const again: any = await orgs.updateMember(orgA, 'owner', ownerId, agentId, {
      extraWhatsappNumbers: [],
    });
    expect(again.restored).toEqual({ conversations: 0, leads: 0, tasks: 0 });
  });

  it('own profile: an agent typing a customer number hides nothing; an owner’s own number hides', async () => {
    await auth.syncOrgPhoneHideForOwnNumber(
      agentId,
      orgA,
      'agent',
      { whatsappNumber: `+91${AGENT_MAIN}` },
      { whatsappNumber: `91${CUSTOMER_2}` },
    );
    expect((await convDeleted(ids.customer2Conv)).deletedAt).toBeNull();
    expect(await leadDeleted(ids.relinkedLead)).toBeNull();

    await auth.syncOrgPhoneHideForOwnNumber(
      ownerId,
      orgA,
      'owner',
      {},
      { whatsappNumber: `91${OWNER_OWN}` },
    );
    expect((await convDeleted(ids.ownerOwnConv)).deletedAt).not.toBeNull();
  });
});
