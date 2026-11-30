import 'reflect-metadata';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  AiStopLabelsService,
  cleanStopLabels,
  matchStopLabel,
} from '../ai-stop-labels/ai-stop-labels.service.js';
import { InboxService, STOP_LABEL_PAUSE_PREFIX } from '../inbox.service.js';

const dialect = new PgDialect();
const render = (s: any) => dialect.sqlToQuery(s);

describe('matchStopLabel', () => {
  it('returns the first chat label on the stop list, case- and space-insensitive', () => {
    expect(
      matchStopLabel(['Hot', ' auto-reply ', 'Non-Stone Business'], ['Non-Stone Business', 'Auto-Reply']),
    ).toBe(' auto-reply ');
  });

  it('null when nothing matches, the stop list is empty, or labels are not an array', () => {
    expect(matchStopLabel(['Hot'], ['Auto-Reply'])).toBeNull();
    expect(matchStopLabel(['Auto-Reply'], [])).toBeNull();
    expect(matchStopLabel(null, ['Auto-Reply'])).toBeNull();
    expect(matchStopLabel('Auto-Reply', ['Auto-Reply'])).toBeNull();
    expect(matchStopLabel([42, null], ['42'])).toBeNull();
  });
});

describe('cleanStopLabels', () => {
  it('trims, drops blanks / non-strings and case-insensitive duplicates (first spelling wins)', () => {
    expect(cleanStopLabels(['  Auto-Reply ', 'auto-reply', '', 7, null, 'Spam'])).toEqual([
      'Auto-Reply',
      'Spam',
    ]);
  });

  it('caps label length at 80 and the list at 50', () => {
    expect(cleanStopLabels(['x'.repeat(100)])[0]).toHaveLength(80);
    expect(cleanStopLabels(Array.from({ length: 60 }, (_, i) => `L${i}`))).toHaveLength(50);
  });

  it('non-array input → empty list', () => {
    expect(cleanStopLabels(undefined)).toEqual([]);
    expect(cleanStopLabels('Auto-Reply')).toEqual([]);
  });
});

describe('AiStopLabelsService', () => {
  it('reads organizations.settings.aiStopLabels (cleaned) and caches it', async () => {
    const limit = jest.fn().mockResolvedValue([
      { settings: { aiStopLabels: [' Spam ', 'spam', 'Auto-Reply'] } },
    ]);
    const chain: any = { from: () => chain, where: () => chain, limit };
    const service = new AiStopLabelsService({ db: { select: () => chain } } as any);
    expect(await service.get('org-1')).toEqual(['Spam', 'Auto-Reply']);
    expect(await service.stoppedBy('org-1', ['auto-reply'])).toBe('auto-reply');
    expect(limit).toHaveBeenCalledTimes(1);
  });
});

function inboxSetup(opts: {
  stopLabel?: string | null;
  noStopService?: boolean;
  selectQueue?: unknown[][];
  resumedRows?: unknown[];
}) {
  const service = Object.create(InboxService.prototype) as InboxService;
  const queue = [...(opts.selectQueue ?? [])];
  const selectChain: any = {
    from: () => selectChain,
    where: () => selectChain,
    limit: () => Promise.resolve(queue.shift() ?? []),
  };
  const updates: { set: any; where?: any }[] = [];
  const db = {
    select: jest.fn(() => selectChain),
    update: jest.fn(() => ({
      set: (set: any) => {
        const entry: { set: any; where?: any } = { set };
        updates.push(entry);
        return {
          where: (where: any) => {
            entry.where = where;
            return { returning: () => Promise.resolve(opts.resumedRows ?? []) };
          },
        };
      },
    })),
  };
  (service as any).dbService = { db };
  (service as any).aiStopLabels = opts.noStopService
    ? undefined
    : { stoppedBy: jest.fn().mockResolvedValue(opts.stopLabel ?? null) };
  (service as any).realtimeGateway = { emitToOrganization: jest.fn() };
  const pauseForStopLabel = jest
    .spyOn(service, 'pauseForStopLabel')
    .mockResolvedValue(undefined);
  return { service, db, updates, pauseForStopLabel };
}

describe('InboxService.syncStopLabelPause', () => {
  it('a stop label on the chat pauses the AI (and does not try to resume)', async () => {
    const { service, db, pauseForStopLabel } = inboxSetup({ stopLabel: 'Auto-Reply' });
    await service.syncStopLabelPause('org-1', 'conv-1', ['Auto-Reply']);
    expect(pauseForStopLabel).toHaveBeenCalledWith('org-1', 'conv-1', 'Auto-Reply');
    expect(db.update).not.toHaveBeenCalled();
  });

  it('no stop label: resumes only a chat the stop label had paused', async () => {
    const resumed = { id: 'conv-1', aiStatus: 'active' };
    const { service, updates, pauseForStopLabel } = inboxSetup({
      stopLabel: null,
      resumedRows: [resumed],
    });
    await service.syncStopLabelPause('org-1', 'conv-1', ['Hot']);
    expect(pauseForStopLabel).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
    expect(updates[0].set).toMatchObject({
      aiStatus: 'active',
      aiPausedAt: null,
      aiPauseReason: null,
      aiAutoResumeAt: null,
    });
    const { sql, params } = render(updates[0].where);
    expect(sql).toContain('"conversations"."ai_status" = $');
    expect(sql).toContain('"conversations"."ai_pause_reason" LIKE $');
    expect(params).toEqual(
      expect.arrayContaining(['conv-1', 'org-1', 'paused_by_human', `${STOP_LABEL_PAUSE_PREFIX}%`]),
    );
    expect((service as any).realtimeGateway.emitToOrganization).toHaveBeenCalledWith(
      'org-1',
      'conversation_updated',
      { conversation: resumed },
    );
  });

  it('a chat paused for another reason stays paused (no row updated → no event)', async () => {
    const { service } = inboxSetup({ stopLabel: null, resumedRows: [] });
    await service.syncStopLabelPause('org-1', 'conv-1', []);
    expect((service as any).realtimeGateway.emitToOrganization).not.toHaveBeenCalled();
  });

  it('no stop-label service → no-op', async () => {
    const { service, db, pauseForStopLabel } = inboxSetup({ noStopService: true });
    await service.syncStopLabelPause('org-1', 'conv-1', ['Auto-Reply']);
    expect(pauseForStopLabel).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe('InboxService.holdingMessageBlockedReason', () => {
  it('blocked by a stop label on the chat (no message lookup)', async () => {
    const { service, db } = inboxSetup({
      stopLabel: 'Non-Stone Business',
      selectQueue: [[{ labels: ['Non-Stone Business'] }]],
    });
    expect(await service.holdingMessageBlockedReason('org-1', 'conv-1')).toBe(
      'stop label "Non-Stone Business"',
    );
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it('blocked when a holding message already went out in the last 24 hours', async () => {
    const { service } = inboxSetup({
      stopLabel: null,
      selectQueue: [[{ labels: [] }], [{ id: 'msg-1' }]],
    });
    expect(await service.holdingMessageBlockedReason('org-1', 'conv-1')).toBe(
      'already sent in the last 24 hours',
    );
  });

  it('null (send it) when there is no stop label and no recent holding message', async () => {
    const { service } = inboxSetup({
      stopLabel: null,
      selectQueue: [[{ labels: ['Hot'] }], []],
    });
    expect(await service.holdingMessageBlockedReason('org-1', 'conv-1')).toBeNull();
  });
});
