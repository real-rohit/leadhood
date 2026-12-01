import {
  StatusOnlyNumbersService,
  StatusOnlyNumberError,
  allowedForStatusOnly,
  normalizeEvolutionEvent,
} from './status-only-numbers.service.js';
import { EvolutionWebhooksController } from '../controllers/evolution-webhooks.controller.js';

const registry = (names: string[]) => {
  let calls = 0;
  const db = {
    select: () => ({ from: () => ({ where: async () => (calls++, names.map((name) => ({ name }))) }) }),
  };
  const svc = new StatusOnlyNumbersService({ db } as any);
  return { svc, calls: () => calls };
};

describe('status-only WhatsApp numbers', () => {
  it('lets only connection and QR events through', () => {
    expect(normalizeEvolutionEvent('connection.update')).toBe('CONNECTION_UPDATE');
    expect(allowedForStatusOnly('connection.update')).toBe(true);
    expect(allowedForStatusOnly('QRCODE_UPDATED')).toBe(true);
    for (const e of ['messages.upsert', 'MESSAGES_UPDATE', 'send.message', 'call', 'contacts.upsert', 'chats.update']) {
      expect(allowedForStatusOnly(e)).toBe(false);
    }
  });

  it('caches the list and blocks message calls', async () => {
    const { svc, calls } = registry(['org_a_1']);
    expect(await svc.isStatusOnly('org_a_1')).toBe(true);
    expect(await svc.isStatusOnly('org_b_2')).toBe(false);
    expect(calls()).toBe(1);
    await expect(svc.assertFull('org_a_1', 'send messages')).rejects.toBeInstanceOf(StatusOnlyNumberError);
    await expect(svc.assertFull('org_b_2', 'send messages')).resolves.toBeUndefined();
    svc.invalidate();
    await svc.isStatusOnly('org_a_1');
    expect(calls()).toBe(2);
  });

  it('drops a status-only number message webhook before it is stored or queued', async () => {
    const { svc } = registry(['org_a_1']);
    const inserted: any[] = [];
    const queued: any[] = [];
    const db = { db: { insert: () => ({ values: (v: any) => ({ returning: async () => (inserted.push(v), [{ id: 'log1' }]) }) }) } };
    const queue = { add: async (...a: any[]) => queued.push(a) };
    const ctl = new EvolutionWebhooksController(queue as any, db as any, svc);
    expect(await ctl.handleWebhook({ event: 'messages.upsert', instance: 'org_a_1', data: { message: 'hi' } }, {})).toEqual({ status: 'ignored' });
    expect(inserted).toHaveLength(0);
    expect(queued).toHaveLength(0);
    // Connection events still count, and other numbers are untouched.
    await ctl.handleWebhook({ event: 'connection.update', instance: 'org_a_1' }, {});
    await ctl.handleWebhook({ event: 'messages.upsert', instance: 'org_b_2' }, {});
    expect(inserted).toHaveLength(2);
  });
});
