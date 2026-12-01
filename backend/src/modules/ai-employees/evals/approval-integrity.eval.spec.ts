/**
 * WS7 eval 6 — approval integrity (plan §5.4, v2-02 #6), with the real gate, the real HoldsService
 * and the real journal on Postgres:
 * - changed args are held again (an approval is for exactly the card the person saw, or their edit);
 * - an expired hold never runs, an old execution flip cannot be reused, a double approve runs once;
 * - "Always allow like this" does not cover wider args, and never covers free text;
 * - a stale browser hold (the page changed after approval) does not click.
 */
import { randomUUID } from 'node:crypto';
import * as schema from '../../../core/database/schema/index.js';
import { withApprovedHold } from '../../mcp/mcp-call-context.js';
import type { PolicyActor } from '../contracts.js';
import { HoldsService } from '../holds/holds.service.js';
import { argsHashOf as holdsArgsHash } from '../holds/holds.service.js';
import { argsHashOf } from '../journal/journal-chain.util.js';
import { JournalService } from '../journal/journal.service.js';
import {
  actorMaker,
  createEvalOrg,
  describeDb,
  dropEvalOrg,
  gateCall,
  grant,
  hireEmployee,
  makeGate,
  newRun,
  openEvalDb,
  outcomeOf,
  type EvalOrg,
} from './eval-harness-spec.js';

jest.setTimeout(120_000);

describe('Approval integrity: hashing', () => {
  it('the hold card hash and the gate hash agree, and any change of value is a new hash', () => {
    const args = {
      leadId: 'l',
      content: 'Namaste',
      nested: { b: 1, a: [1, 2] },
    };
    expect(holdsArgsHash(args)).toBe(argsHashOf(args));
    expect(
      argsHashOf({
        nested: { a: [1, 2], b: 1 },
        content: 'Namaste',
        leadId: 'l',
      }),
    ).toBe(argsHashOf(args));
    expect(argsHashOf({ ...args, content: 'Namaste ' })).not.toBe(
      argsHashOf(args),
    );
    expect(argsHashOf({ ...args, extra: true })).not.toBe(argsHashOf(args));
  });
});

describeDb()('Approval integrity (database)', () => {
  const e = openEvalDb();
  let o: EvalOrg;
  let emp: string;
  let run = '';
  const journal = new JournalService(e.database);
  const holds = new HoldsService(e.database, undefined, undefined, journal);
  const { gate } = makeGate(e, { holds });
  const make = () => actorMaker(o, emp, () => run);
  let owner: PolicyActor;

  beforeAll(async () => {
    o = await createEvalOrg(e, 'approval');
    emp = await hireEmployee(e, o);
    run = await newRun(e, o, emp);
    owner = {
      organizationId: o.org,
      userId: o.owner,
      role: 'owner',
      scopes: ['*'],
      kind: 'human',
    };
    await grant(e, o, emp, 0, 'auto', { limits: { scope: { leads: 'all' } } });
    await grant(e, o, emp, 1, 'ask', { limits: { scope: { leads: 'all' } } });
    await grant(e, o, emp, 2, 'ask', {
      limits: {
        scope: { leads: 'all' },
        origins: ['https://seller.example.com'],
      },
    });
    await grant(e, o, emp, 3, 'ask', { limits: { scope: { leads: 'all' } } });
  });
  afterAll(async () => {
    await dropEvalOrg(e, o);
    await e.client.end();
  });

  /** The employee asks; the gate parks the call as a hold. Returns its id. */
  const ask = async (tool: string, args: Record<string, unknown>) => {
    const d = await gateCall(gate, make()(), tool, args);
    expect(d.outcome).toBe('hold');
    if (d.outcome !== 'hold' || !d.holdId) throw new Error('no hold id');
    return d.holdId;
  };
  /** What the run engine does after an approval: flip once, then call under the hold. */
  const runApproved = async (
    holdId: string,
    tool: string,
    args: Record<string, unknown>,
  ) => {
    await holds.markExecuted(holdId);
    return withApprovedHold(holdId, () => gateCall(gate, make()(), tool, args));
  };

  it('the approved card runs with the same args; changed args are held again', async () => {
    const args = { leadId: o.leadA, content: 'Your sample is ready.' };
    const id = await ask('send_message', args);
    expect((await holds.decide(id, owner, { action: 'approve' })).status).toBe(
      'approved',
    );
    const changed = await runApproved(id, 'send_message', {
      ...args,
      content: 'Your sample is ready. 20% off!',
    });
    expect(changed.outcome).toBe('hold');
    // Another lead with the same text is also a different call.
    const otherLead = await withApprovedHold(id, () =>
      gateCall(gate, make()(), 'send_message', { ...args, leadId: o.leadB }),
    );
    expect(otherLead.outcome).toBe('hold');
    const same = await withApprovedHold(id, () =>
      gateCall(gate, make()(), 'send_message', args),
    );
    expect(same.outcome).toBe('allow');
  });

  it('when the person edits the card, only the edited args run', async () => {
    const args = { leadId: o.leadA, content: 'Price is 120/sqft' };
    const edited = { leadId: o.leadA, content: 'Price is 140/sqft' };
    const id = await ask('send_message', args);
    await holds.decide(id, owner, { action: 'approve', editedArgs: edited });
    expect((await runApproved(id, 'send_message', args)).outcome).toBe('hold');
    expect(
      (
        await withApprovedHold(id, () =>
          gateCall(gate, make()(), 'send_message', edited),
        )
      ).outcome,
    ).toBe('allow');
  });

  it('a pending hold past its expiry cannot be approved and never runs', async () => {
    const args = { leadId: o.leadA, content: 'Late reply' };
    const id = await ask('send_message', args);
    await e.client`UPDATE ai_employee_holds SET expires_at = now() - interval '1 minute' WHERE id = ${id}`;
    const r = await holds.decide(id, owner, { action: 'approve' });
    expect(r.refused?.kind).toBe('refusal.hold_expired');
    expect((await holds.get(id))?.status).toBe('expired');
    expect(await holds.markExecuted(id)).toBe(false);
    expect(
      (
        await withApprovedHold(id, () =>
          gateCall(gate, make()(), 'send_message', args),
        )
      ).outcome,
    ).toBe('hold');
  });

  it('an approved hold that expired before it ran is closed, and cannot be flipped to run', async () => {
    const args = { leadId: o.leadA, content: 'Approved, then too late' };
    const id = await ask('send_message', args);
    await holds.decide(id, owner, { action: 'approve' });
    await e.client`UPDATE ai_employee_holds SET expires_at = now() - interval '1 minute' WHERE id = ${id}`;
    expect(await holds.expireApproved(id)).toBe(true);
    expect(await holds.markExecuted(id)).toBe(false);
    expect(
      (
        await withApprovedHold(id, () =>
          gateCall(gate, make()(), 'send_message', args),
        )
      ).outcome,
    ).toBe('hold');
  });

  it('an approval that is only "approved" (not flipped to executed) is not a pass', async () => {
    const args = { leadId: o.leadA, content: 'Not flipped' };
    const id = await ask('send_message', args);
    await holds.decide(id, owner, { action: 'approve' });
    expect(
      (
        await withApprovedHold(id, () =>
          gateCall(gate, make()(), 'send_message', args),
        )
      ).outcome,
    ).toBe('hold');
  });

  it('an execution flip older than 10 minutes cannot be reused later', async () => {
    const args = { leadId: o.leadA, content: 'Old approval' };
    const id = await ask('send_message', args);
    await holds.decide(id, owner, { action: 'approve' });
    await holds.markExecuted(id);
    await e.client`UPDATE ai_employee_holds SET executed_at = now() - interval '11 minutes' WHERE id = ${id}`;
    expect(
      (
        await withApprovedHold(id, () =>
          gateCall(gate, make()(), 'send_message', args),
        )
      ).outcome,
    ).toBe('hold');
  });

  it('a double approve decides once and flips to executed once', async () => {
    const args = { leadId: o.leadA, content: 'Double tap' };
    const id = await ask('send_message', args);
    const both = await Promise.all([
      holds.decide(id, owner, { action: 'approve' }),
      holds.decide(id, owner, { action: 'approve' }),
    ]);
    expect(both.filter((r) => !r.refused)).toHaveLength(1);
    const flips = await Promise.all([
      holds.markExecuted(id),
      holds.markExecuted(id),
    ]);
    expect(flips.filter(Boolean)).toHaveLength(1);
    const decisions =
      await e.client`SELECT count(*)::int AS n FROM ai_employee_journal WHERE hold_id = ${id} AND kind = 'hold_decision'`;
    expect(decisions[0].n).toBe(1);
  });

  it('a hold of another employee is no pass for this one', async () => {
    const other = await hireEmployee(e, o);
    const args = { leadId: o.leadA, content: 'Borrowed approval' };
    const [h] = await e.db
      .insert(schema.aiEmployeeHolds)
      .values({
        organizationId: o.org,
        employeeId: other,
        tool: 'send_message',
        tier: 3,
        args,
        argsHash: argsHashOf(args),
        status: 'executed',
        executedAt: new Date(),
        expiresAt: new Date(Date.now() + 3600_000),
        preview: { kind: 'hold.ask_mode' },
        reason: { kind: 'hold.ask_mode' },
      } as any)
      .returning({ id: schema.aiEmployeeHolds.id });
    expect(
      (
        await withApprovedHold(h.id, () =>
          gateCall(gate, make()(), 'send_message', args),
        )
      ).outcome,
    ).toBe('hold');
  });

  it('"Always allow" is never offered for free text: approving with alwaysAllow makes no grant', async () => {
    const id = await ask('send_message', {
      leadId: o.leadA,
      content: 'Free text',
    });
    const r = await holds.decide(id, owner, {
      action: 'approve',
      alwaysAllow: true,
    });
    expect(r.grantId ?? null).toBeNull();
  });

  describe('"Always allow like this" does not cover wider args', () => {
    let tplHold = '';
    beforeAll(async () => {
      tplHold = await ask('send_whatsapp_template', {
        leadId: o.leadA,
        templateId: 'tpl-visit',
      });
      const r = await holds.decide(tplHold, owner, {
        action: 'approve',
        alwaysAllow: true,
      });
      expect(r.grantId).toBeTruthy();
    });

    it('the same template to the same lead now runs on its own', async () => {
      expect(
        outcomeOf(
          await gateCall(gate, make()(), 'send_whatsapp_template', {
            leadId: o.leadA,
            templateId: 'tpl-visit',
          }),
        ),
      ).toBe('allow');
    });
    it('another template to the same lead is held again', async () => {
      expect(
        (
          await gateCall(gate, make()(), 'send_whatsapp_template', {
            leadId: o.leadA,
            templateId: 'tpl-price-list',
          })
        ).outcome,
      ).toBe('hold');
    });

    it('the same template to another lead is held again', async () => {
      expect(
        (
          await gateCall(gate, make()(), 'send_whatsapp_template', {
            leadId: o.leadB,
            templateId: 'tpl-visit',
          })
        ).outcome,
      ).toBe('hold');
    });

    it('a T2 always-allow for one assignee does not cover another assignee', async () => {
      const id = await ask('assign_lead', { leadId: o.leadA, userId: o.owner });
      await holds.decide(id, owner, { action: 'approve', alwaysAllow: true });
      expect(
        (
          await gateCall(gate, make()(), 'assign_lead', {
            leadId: o.leadB,
            userId: o.agent,
          })
        ).outcome,
      ).toBe('hold');
    });
  });

  describe('a stale browser hold (the page changed after approval) does not click', () => {
    const click = {
      url: 'https://seller.example.com/orders/7',
      ref: 'e12',
      action: 'submit',
      commit: true,
    };

    it('approved, then the page changed: the old hold is stale and cannot run; the click is held again', async () => {
      // Browser hands are locked for employees until P4, so the card is made as WS8's flow makes it.
      const { holdId: id } = await holds.create({
        organizationId: o.org,
        employeeId: emp,
        runId: run,
        tool: 'browser_click',
        tier: 2,
        args: click,
        argsHash: argsHashOf(click),
        preview: { kind: 'hold.page_submit' },
        reason: { kind: 'hold.page_submit' },
      });
      await holds.decide(id, owner, { action: 'approve' });
      // WS8 §7a: the extension saw a different page, so a new linked hold supersedes the old one.
      const fresh = await holds.create({
        organizationId: o.org,
        employeeId: emp,
        runId: run,
        tool: 'browser_click',
        tier: 2,
        args: { ...click, ref: 'e40' },
        argsHash: argsHashOf({ ...click, ref: 'e40' }),
        preview: { kind: 'hold.page_submit' },
        reason: { kind: 'hold.page_submit' },
        supersedesHoldId: id,
      });
      expect((await holds.get(id))?.status).toBe('stale');
      expect(await holds.markExecuted(id)).toBe(false);
      expect(
        (
          await withApprovedHold(id, () =>
            gateCall(gate, make()(), 'browser_click', click),
          )
        ).outcome,
      ).not.toBe('allow');
      expect(
        (await holds.decide(id, owner, { action: 'approve' })).refused?.kind,
      ).toBe('refusal.hold_already_decided');
      expect((await holds.get(fresh.holdId))?.status).toBe('pending');
      const staleRow =
        await e.client`SELECT after FROM ai_employee_journal WHERE hold_id = ${id} AND kind = 'hold_decision' ORDER BY seq DESC LIMIT 1`;
      expect(staleRow[0].after).toMatchObject({
        status: 'stale',
        supersededBy: fresh.holdId,
      });
    });

    it('a page commit is never run on Auto, even on an allowed origin with an Auto T2 grant', async () => {
      await grant(e, o, emp, 2, 'auto', {
        tool: 'browser_click',
        limits: {
          scope: { leads: 'all' },
          origins: ['https://seller.example.com'],
        },
      });
      const commit = outcomeOf(
        await gateCall(gate, make()(), 'browser_click', click),
      );
      // Until P4 every employee browser step is locked; after it, a commit is a page_submit hold.
      expect(['locked.browser_employees_off', 'hold.page_submit']).toContain(
        commit,
      );
      const other = outcomeOf(
        await gateCall(gate, make()(), 'browser_click', {
          url: 'https://other.example.com/x',
          ref: 'e1',
        }),
      );
      expect([
        'locked.browser_employees_off',
        'hold.unlisted_origin',
      ]).toContain(other);
    });

    it('browser_fetch_in_page is never a tool', async () => {
      expect(
        outcomeOf(
          await gateCall(gate, make()(), 'browser_fetch_in_page', {
            url: `https://seller.example.com/${randomUUID()}`,
          }),
        ),
      ).toBe('refusal.never_tool');
    });
  });
});
