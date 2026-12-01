import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { encryptSecret } from '../../mcp/mcp-crypto.util.js';
import { generateDkimKeyPair } from '../services/email-admin.service.js';
import { EmailDeliverabilityService } from '../services/email-deliverability.service.js';
import { EmailForwardingService } from '../services/email-forwarding.service.js';
import { EmailSenderService } from '../services/email-sender.service.js';
import { SesService } from '../services/ses.service.js';

// Needs a migrated scratch/local DB (EMAIL_TEST_DATABASE_URL). Writes only its own test orgs.
const url = process.env.EMAIL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb(
  'Email through Amazon SES: suppressions, daily cap, events (database)',
  () => {
    const client = postgres(url || '', { max: 2, onnotice: () => {} });
    const db = drizzle(client, { schema });
    const database = { db } as any;
    const keepEnv = { ...process.env };

    const orgA = randomUUID();
    const orgB = randomUUID();
    const ownerId = randomUUID();
    const agentId = randomUUID();
    const suffix = orgA.slice(0, 8);
    const domainA = `stone-${suffix}.test`;
    const domainA2 = `marble-${suffix}.test`;

    const sesCalls: any[] = [];
    const sesIdentity: any = {
      VerifiedForSendingStatus: false,
      DkimAttributes: { Status: 'PENDING' },
    };
    let sendFails: any = null;
    const ses = new SesService(database);
    ses.setClient({
      send: async (cmd: any) => {
        sesCalls.push(cmd);
        switch (cmd.constructor.name) {
          case 'SendEmailCommand':
            if (sendFails) throw sendFails;
            return { MessageId: `ses-${randomUUID()}` };
          case 'GetEmailIdentityCommand':
            return sesIdentity;
          default:
            return {};
        }
      },
    });
    const deliverability = new EmailDeliverabilityService(database);
    const sender = new EmailSenderService(
      database,
      {} as any,
      ses,
      deliverability,
    );
    const forwarding = new EmailForwardingService(
      database,
      ses,
      deliverability,
    );
    const owner = { userId: ownerId, organizationId: orgA, role: 'owner' };
    const agent = { userId: agentId, organizationId: orgA, role: 'agent' };

    beforeAll(async () => {
      process.env.EMAIL_SEND_MODE = 'ses';
      process.env.AWS_SES_REGION = 'ap-south-1';
      process.env.EMAIL_DAILY_CAP_PER_ORG = '5';
      await client`INSERT INTO organizations (id, slug) VALUES (${orgA}, ${'ses-a-' + orgA}), (${orgB}, ${'ses-b-' + orgB})`;
      await db.insert(schema.users).values([
        {
          id: ownerId,
          email: `owner-${ownerId}@test.invalid`,
          passwordHash: 'x',
          name: 'Owner',
        },
        {
          id: agentId,
          email: `agent-${agentId}@test.invalid`,
          passwordHash: 'x',
          name: 'Agent',
        },
      ] as any);
      const k = generateDkimKeyPair();
      await db.insert(schema.emailDomains).values({
        domain: domainA,
        organizationId: orgA,
        sendOnly: true,
        verifiedAt: new Date(),
        dkimSelector: 'ventaiq',
        dkimPrivateKey: encryptSecret(k.privateKey),
        dkimPublicKey: k.publicKey,
      });
    });

    afterAll(async () => {
      await db
        .delete(schema.emailEvents)
        .where(inArray(schema.emailEvents.organizationId, [orgA, orgB]));
      await db
        .delete(schema.emailDomains)
        .where(inArray(schema.emailDomains.organizationId, [orgA, orgB]));
      await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
      await db
        .delete(schema.users)
        .where(inArray(schema.users.id, [ownerId, agentId]));
      await client.end();
      process.env = { ...keepEnv };
    });

    const mail = (to: string[]) => ({
      from: { address: `sales@${domainA}`, name: 'Stone' },
      to: to.map((address) => ({ address })),
      subject: 'Price list',
      text: 'Hello',
    });
    const counter = async () =>
      (
        await db
          .select()
          .from(schema.emailSendCounters)
          .where(eq(schema.emailSendCounters.organizationId, orgA))
      )[0]?.sent ?? 0;

    it('sends through SES, skips suppressed addresses and records the send', async () => {
      await db.insert(schema.emailSuppressions).values({
        organizationId: orgA,
        address: 'gone@customer.test',
        reason: 'bounce',
      });
      // Another org's list does not apply here.
      await db.insert(schema.emailSuppressions).values({
        organizationId: orgB,
        address: 'ok@customer.test',
        reason: 'complaint',
      });
      const res = await sender.send(
        mail(['ok@customer.test', 'gone@customer.test']),
      );
      const byAddr = Object.fromEntries(res.results.map((r) => [r.address, r]));
      expect(byAddr['ok@customer.test']).toEqual(
        expect.objectContaining({ ok: true, via: 'ses' }),
      );
      expect(byAddr['gone@customer.test']).toEqual(
        expect.objectContaining({ ok: false, permanent: true }),
      );
      expect(byAddr['gone@customer.test'].error).toContain('do-not-send');
      const send = sesCalls.filter(
        (c) => c.constructor.name === 'SendEmailCommand',
      );
      expect(send).toHaveLength(1);
      expect(send[0].input.Destination.ToAddresses).toEqual([
        'ok@customer.test',
      ]);
      expect(send[0].input.EmailTags).toEqual([{ Name: 'org', Value: orgA }]);
      const raw = Buffer.from(send[0].input.Content.Raw.Data).toString();
      expect(raw).not.toContain('DKIM-Signature'); // SES signs (BYODKIM)
      const events = await db
        .select()
        .from(schema.emailEvents)
        .where(
          and(
            eq(schema.emailEvents.organizationId, orgA),
            eq(schema.emailEvents.type, 'send'),
          ),
        );
      expect(events).toHaveLength(1);
      expect(events[0]).toEqual(
        expect.objectContaining({
          recipient: 'ok@customer.test',
          domain: domainA,
          provider: 'ses',
        }),
      );
      expect(events[0].providerMessageId).toMatch(/^ses-/);
      expect(await counter()).toBe(1);
    });

    it('a failed SES send gives the quota back; the daily cap stops the rest', async () => {
      sendFails = Object.assign(new Error('slow down'), {
        name: 'TooManyRequestsException',
        $metadata: { httpStatusCode: 429 },
      });
      const failed = await sender.send(mail(['a@customer.test']));
      expect(failed.results[0]).toEqual(
        expect.objectContaining({ ok: false, permanent: false }),
      );
      expect(await counter()).toBe(1);
      sendFails = null;

      const four = await sender.send(
        mail([
          'b1@customer.test',
          'b2@customer.test',
          'b3@customer.test',
          'b4@customer.test',
        ]),
      );
      expect(four.ok).toBe(true);
      expect(await counter()).toBe(5);
      const over = await sender.send(mail(['c@customer.test']));
      expect(over.results[0].ok).toBe(false);
      expect(over.results[0].error).toContain('Daily email limit');
      expect(await counter()).toBe(5);
    });

    it('SNS bounce → event + suppression (org found from the send record), idempotent, rates', async () => {
      const [sent] = await db
        .select()
        .from(schema.emailEvents)
        .where(
          and(
            eq(schema.emailEvents.organizationId, orgA),
            eq(schema.emailEvents.recipient, 'b1@customer.test'),
          ),
        );
      const ev = {
        type: 'bounce' as const,
        recipient: 'b1@customer.test',
        providerMessageId: sent.providerMessageId,
        messageId: null,
        fromDomain: domainA,
        organizationId: null,
        bounceType: 'Permanent',
        detail: '550 no such user',
        occurredAt: new Date(),
      };
      await deliverability.storeEvents([ev]);
      await deliverability.storeEvents([ev]); // SNS retried
      const bounces = await db
        .select()
        .from(schema.emailEvents)
        .where(
          and(
            eq(schema.emailEvents.organizationId, orgA),
            eq(schema.emailEvents.type, 'bounce'),
          ),
        );
      expect(bounces).toHaveLength(1);
      const list = await deliverability.listSuppressions(owner);
      expect(list.items.map((i) => i.address).sort()).toEqual([
        'b1@customer.test',
        'gone@customer.test',
      ]);
      expect(list.stats).toEqual(
        expect.objectContaining({ sent: 5, bounces: 1, bounceRate: 20 }),
      );
      // Next mail to it is skipped.
      const again = await sender.send(mail(['b1@customer.test']));
      expect(again.results[0].error).toContain('do-not-send');
    });

    it('owner removes / adds by hand; agents and other orgs may not', async () => {
      await expect(deliverability.listSuppressions(agent)).rejects.toThrow();
      const { items } = await deliverability.listSuppressions(owner, {
        search: 'gone',
      });
      expect(items).toHaveLength(1);
      await expect(
        deliverability.removeSuppression(agent, items[0].id),
      ).rejects.toThrow();
      await expect(
        deliverability.removeSuppression(
          { userId: ownerId, organizationId: orgB, role: 'owner' },
          items[0].id,
        ),
      ).rejects.toThrow();
      expect(
        await deliverability.removeSuppression(owner, items[0].id),
      ).toEqual(
        expect.objectContaining({
          removed: true,
          address: 'gone@customer.test',
        }),
      );
      const added = await deliverability.addSuppression(owner, {
        address: ' Stop@Customer.test ',
      });
      expect(added).toEqual(
        expect.objectContaining({
          address: 'stop@customer.test',
          reason: 'manual',
        }),
      );
      await expect(
        deliverability.addSuppression(owner, { address: 'nope' }),
      ).rejects.toThrow();
    });

    it('a second send domain is registered in SES; verified only once SES says so', async () => {
      sesCalls.length = 0;
      const added = await forwarding.addSendDomain(owner, { domain: domainA2 });
      expect(sesCalls.map((c) => c.constructor.name)).toEqual([
        'CreateEmailIdentityCommand',
        'PutEmailIdentityMailFromAttributesCommand',
        'GetEmailIdentityCommand',
      ]);
      expect(added.ses).toEqual(expect.objectContaining({ state: 'pending' }));
      expect(added.records.map((r) => r.purpose)).toEqual([
        'dkim',
        'mail_from_mx',
        'mail_from_spf',
        'dmarc',
      ]);
      const checked = await forwarding.verifySendDomain(owner, added.id);
      expect(checked.verified).toBe(false);
      expect(String((checked.lastCheck as any).detail)).toContain('Amazon SES');

      const both = await forwarding.listSendDomains(owner);
      expect(both.map((d) => d.domain).sort()).toEqual(
        [domainA, domainA2].sort(),
      );
      expect(both.find((d) => d.domain === domainA)!.stats.sent).toBe(5);

      sesCalls.length = 0;
      expect(await forwarding.deleteSendDomain(owner, added.id)).toEqual(
        expect.objectContaining({ deleted: true }),
      );
      expect(sesCalls.map((c) => c.constructor.name)).toEqual([
        'DeleteEmailIdentityCommand',
      ]);
    });
  },
);
