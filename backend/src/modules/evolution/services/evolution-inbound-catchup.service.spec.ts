import {
  EvolutionInboundCatchupService,
  asGroupNumberCopies,
  buildUpsertPayload,
  pickCatchupCandidates,
  pickGroupCatchupCandidates,
} from './evolution-inbound-catchup.service.js';
import { EvolutionLidMapService } from './evolution-lid-map.service.js';
import { MessageNormalizer } from '../normalization/message.normalizer.js';

const LID = '34316805492979@lid';
const PHONE = '919799068266@s.whatsapp.net';
const INSTANCE = 'org_test_1';

function rec(id: string, extra: Record<string, unknown> = {}, key: Record<string, unknown> = {}) {
  return {
    id: `cuid_${id}`,
    key: { id, fromMe: false, remoteJid: LID, ...key },
    pushName: 'Customer',
    message: { conversation: `text ${id}` },
    messageType: 'conversation',
    messageTimestamp: 1793810000,
    source: 'android',
    ...extra,
  };
}

function fakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    setIfNotExists: jest.fn(async (k: string, v: string) => {
      if (store.has(k)) return false;
      store.set(k, v);
      return true;
    }),
  };
}

describe('pickCatchupCandidates', () => {
  it('keeps one copy of each customer 1:1 message', () => {
    const picked = pickCatchupCandidates([
      rec('A'),
      rec('A'),
      rec('B', {}, { fromMe: true }),
      rec('C', {}, { remoteJid: '120363@g.us' }),
      rec('D', {}, { remoteJid: '1203@newsletter' }),
      rec('E', { messageType: 'protocolMessage', message: { protocolMessage: { type: 18 } } }),
      rec('F', {}, { remoteJid: '919252101111@s.whatsapp.net' }),
    ]);
    expect(picked.map((r: any) => r.key.id)).toEqual(['A', 'F']);
  });

  it('builds a webhook body the normalizer accepts once the phone is filled in', () => {
    const payload = buildUpsertPayload(INSTANCE, rec('A'), new Date('2026-11-04T17:00:00Z'));
    expect(payload.event).toBe('messages.upsert');
    expect(new MessageNormalizer().normalize(payload)).toEqual([]);
    (payload.data.key as any).remoteJidAlt = PHONE;
    const out = new MessageNormalizer().normalize(payload);
    expect(out).toHaveLength(1);
    expect(out[0].customerPhone).toBe('919799068266');
    expect(out[0].id).toBe('A');
  });
});

describe('EvolutionInboundCatchupService.catchUpInstance', () => {
  function setup(records: any[], history: any[] = []) {
    const redis = fakeRedis();
    const evolutionApi = {
      findMessagesInWindow: jest.fn(async () => ({ records, pages: 1 })),
      findMessages: jest.fn(async () => history),
    };
    const lidMap = new EvolutionLidMapService(redis as any, evolutionApi as any);
    const inserted: any[] = [];
    const db = {
      db: {
        insert: () => ({
          values: (v: any) => ({
            returning: async () => {
              inserted.push(v);
              return [{ id: `log_${inserted.length}` }];
            },
          }),
        }),
      },
    };
    const queue = { add: jest.fn(async () => undefined) };
    const service = new EvolutionInboundCatchupService(
      db as any,
      redis as any,
      evolutionApi as any,
      new MessageNormalizer(),
      lidMap,
      queue as any,
    );
    return { service, redis, queue, inserted, evolutionApi };
  }

  it('re-queues a missed LID-only message using the phone from another message of that chat', async () => {
    const { service, queue, inserted } = setup([
      rec('LATE'),
      rec('ONTIME', {}, { remoteJidAlt: PHONE }),
    ]);
    const { redis } = { redis: (service as any).redis };
    await redis.set('processed_message:ONTIME', '1');

    const n = await service.catchUpInstance(INSTANCE, new Date('2026-11-04T17:00:00Z'));

    expect(n).toBe(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(inserted[0].payload.data.key).toMatchObject({ id: 'LATE', remoteJidAlt: PHONE });
    expect(inserted[0].payload.catchUp).toBe(true);
  });

  it('skips processed messages and does not queue the same message twice', async () => {
    const { service, queue } = setup([rec('A', {}, { remoteJidAlt: PHONE })]);
    const now = new Date('2026-11-04T17:00:00Z');
    expect(await service.catchUpInstance(INSTANCE, now)).toBe(1);
    expect(await service.catchUpInstance(INSTANCE, now)).toBe(0);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('waits when no message of the chat ever had the phone number', async () => {
    const { service, queue, redis } = setup([rec('NOPHONE')]);
    expect(await service.catchUpInstance(INSTANCE, new Date())).toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
    expect(redis.store.get('evo_catchup_seen:NOPHONE')).toBe('1');
  });

  it('finds the phone in Evolution chat history when the window has none', async () => {
    const { service, queue, evolutionApi } = setup(
      [rec('OLDCHAT')],
      [{ key: { remoteJid: LID, remoteJidAlt: PHONE } }],
    );
    expect(await service.catchUpInstance(INSTANCE, new Date())).toBe(1);
    expect(evolutionApi.findMessages).toHaveBeenCalledWith(INSTANCE, LID, 100);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});

describe('pickGroupCatchupCandidates', () => {
  const GROUP = '120363000000000001@g.us';
  const now = new Date('2026-11-13T12:00:00Z');
  const secs = (minsAgo: number) => Math.floor(now.getTime() / 1000) - minsAgo * 60;
  const g = (id: string, minsAgo: number, key: Record<string, unknown> = {}) =>
    rec(id, { messageTimestamp: secs(minsAgo) }, { remoteJid: GROUP, participant: LID, ...key });

  it("keeps members' messages of this group inside the window, newest first", () => {
    const picked = pickGroupCatchupCandidates(
      [
        g('OLD', 7 * 60), // before the window
        g('A', 60),
        g('A', 60),
        g('LIVE', 1), // left to the live webhook
        g('MINE', 30, { fromMe: true }),
        g('OTHER', 30, { remoteJid: '120363000000000002@g.us' }),
        g('B', 10),
      ],
      GROUP,
      now,
    );
    expect(picked.map((r: any) => r.key.id)).toEqual(['B', 'A']);
  });

  it('builds a webhook body the group reader accepts', () => {
    const payload = buildUpsertPayload(INSTANCE, g('A', 60), now);
    const [msg] = new MessageNormalizer().normalizeGroups(payload);
    expect(msg.groupJid).toBe(GROUP);
    expect(msg.participantJid).toBe(LID);
  });
});

describe('asGroupNumberCopies (messages the group number missed, read through another number)', () => {
  const GROUP = '120363000000000001@g.us';
  const now = new Date('2026-11-13T12:00:00Z');
  const secs = (minsAgo: number) => Math.floor(now.getTime() / 1000) - minsAgo * 60;
  const g = (id: string, key: Record<string, unknown> = {}) =>
    rec(id, { messageTimestamp: secs(20) }, { remoteJid: GROUP, participant: LID, ...key });
  const backup = { name: 'org_test_2', phone: '919929933360', label: 'Mohsin' };

  it("keeps members' posts, turns the backup number's own post into a member post, drops the group number's posts", () => {
    const out = asGroupNumberCopies(
      [
        g('MEMBER', { participantAlt: '917742652563@s.whatsapp.net' }),
        g('BACKUP_OWN', { fromMe: true, participant: undefined }),
        g('BOT_BY_PHONE', { participant: '919252101111:12@s.whatsapp.net' }),
        g('BOT_BY_ID', { participantAlt: '919252101111@s.whatsapp.net' }),
        g('KNOWN_ID'),
      ],
      backup,
      { groupPhone: '919252101111', skipIds: new Set(['KNOWN_ID']) },
    );
    expect(out.map((r: any) => r.key.id)).toEqual(['MEMBER', 'BACKUP_OWN']);
    const own = out[1] as any;
    expect(own.key.fromMe).toBe(false);
    expect(own.pushName).toBe('Mohsin');

    const picked = pickGroupCatchupCandidates(out, GROUP, now);
    expect(picked.map((r: any) => r.key.id).sort()).toEqual(['BACKUP_OWN', 'MEMBER']);
    const [msg] = new MessageNormalizer().normalizeGroups(
      buildUpsertPayload('org_group_number', own, now),
    );
    expect(msg.fromMe).toBe(false);
    expect(msg.participantPhone).toBe('919929933360');
  });

  it('skips the backup number\'s own posts when its phone is unknown', () => {
    const out = asGroupNumberCopies([g('X', { fromMe: true })], { name: 'n' });
    expect(out).toEqual([]);
  });
});

describe('EvolutionInboundCatchupService.rescueFromBackup (live path, ~1 min)', () => {
  const GROUP = '120363000000000009@g.us';
  const ORG = 'org-1';
  const backup = { name: 'org_backup', phone: '919929933360', label: 'Mohsin' };
  function setup(storedIds: string[]) {
    const redis = fakeRedis();
    const inserted: any[] = [];
    let call = 0;
    const db = {
      db: {
        // 1st call: AI groups of the org; next calls: "is it stored?"
        execute: jest.fn(async (q: any) => {
          call += 1;
          if (call === 1)
            return [{ id: 'grp-1', group_jid: GROUP, provider_instance_id: 'org_group', phone_number: '919252101111' }];
          const text = JSON.stringify(q);
          return storedIds.some((id) => text.includes(id)) ? [{ '?column?': 1 }] : [];
        }),
        insert: () => ({
          values: (v: any) => ({
            returning: async () => {
              inserted.push(v);
              return [{ id: `log_${inserted.length}` }];
            },
          }),
        }),
      },
    };
    const queue = { add: jest.fn(async () => undefined) };
    const service = new EvolutionInboundCatchupService(
      db as any,
      redis as any,
      {} as any,
      new MessageNormalizer(),
      {} as any,
      queue as any,
    );
    return { service, queue, inserted };
  }
  const hook = (id: string, key: Record<string, unknown> = {}) => ({
    event: 'messages.upsert',
    instance: 'org_backup',
    data: {
      key: { id, fromMe: false, remoteJid: GROUP, participant: LID, participantAlt: '917742652563@s.whatsapp.net', ...key },
      pushName: 'Virendra',
      message: { conversation: 'Lot Received Date : 24-11-2026' },
      messageType: 'conversation',
      messageTimestamp: 1795513713,
    },
  });

  it('reads a member post the group number never stored, as the group number', async () => {
    const { service, queue, inserted } = setup([]);
    expect(await service.rescueFromBackup(ORG, backup, hook('NEW1'))).toBe(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(inserted[0].providerInstanceId).toBe('org_group');
    expect(inserted[0].payload.instance).toBe('org_group');
    expect(inserted[0].payload.data.key.id).toBe('NEW1');
    // a second webhook copy of the same message is not queued again
    expect(await service.rescueFromBackup(ORG, backup, hook('NEW1'))).toBe(0);
  });

  it('skips a message the group number already has, other groups, and the bot\'s own posts', async () => {
    const { service, queue } = setup(['HAVE1']);
    expect(await service.rescueFromBackup(ORG, backup, hook('HAVE1'))).toBe(0);
    expect(await service.rescueFromBackup(ORG, backup, hook('X', { remoteJid: '120363000000000001@g.us' }))).toBe(0);
    expect(
      await service.rescueFromBackup(ORG, backup, hook('BOT', { participantAlt: '919252101111@s.whatsapp.net' })),
    ).toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
  });
});
