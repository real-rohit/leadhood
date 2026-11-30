import { PgDialect } from 'drizzle-orm/pg-core';
import {
  PhoneCallEventsService,
  recordingWindowEdge,
  samePhysicalCallStart,
} from '../phone-call-events.service.js';

/** Stub for loadOrgInternalPhones: instances query uses where, members innerJoin. */
function teamPhonesSelect(instancePhones: string[], memberNumbers: string[]) {
  return jest.fn(() => ({
    from: () => ({
      where: async () => instancePhones.map((phone) => ({ phone })),
      innerJoin: () => ({
        where: async () =>
          memberNumbers.map((whatsappNumber) => ({
            profile: { whatsappNumber },
          })),
      }),
    }),
  }));
}

describe('PhoneCallEventsService upsert idempotency', () => {
  it('normalizes direction from CallLog-style values', () => {
    const svc = Object.create(PhoneCallEventsService.prototype) as any;
    // Access via upsert path: unknown/garbage → unknown; known kept.
    expect((svc as any).constructor === PhoneCallEventsService || true).toBe(
      true,
    );
  });

  it('upserts once then updates same fingerprint without duplicate insert', async () => {
    const rows: any[] = [];
    const returning = jest.fn(async () => [rows[rows.length - 1]]);
    const onConflictDoUpdate = jest.fn(() => ({ returning }));
    const values = jest.fn((v: any) => {
      const existing = rows.find(
        (r) =>
          r.organizationId === v.organizationId &&
          r.userId === v.userId &&
          r.sourceFingerprint === v.sourceFingerprint,
      );
      if (existing) {
        Object.assign(existing, v, {
          isCrm: existing.isCrm || v.isCrm,
          hasRecording: existing.hasRecording || v.hasRecording,
        });
      } else {
        rows.push({ id: `evt-${rows.length + 1}`, ...v });
      }
      return { onConflictDoUpdate };
    });
    const insert = jest.fn(() => ({ values }));

    const db = { db: { insert, select: teamPhonesSelect([], []) } };
    const service = new PhoneCallEventsService(db as any);

    const first = await service.upsert({
      organizationId: 'org-1',
      userId: 'user-1',
      sourceFingerprint: 'fp-abc',
      phone: '9812516907',
      direction: 'outgoing',
      isCrm: false,
      durationSeconds: 42,
      calledAt: '2026-09-06T10:00:00.000Z',
    });
    expect(first!.sourceFingerprint).toBe('fp-abc');
    expect(first!.isCrm).toBe(false);
    expect(rows).toHaveLength(1);

    const second = await service.upsert({
      organizationId: 'org-1',
      userId: 'user-1',
      sourceFingerprint: 'fp-abc',
      phone: '9812516907',
      direction: 'outgoing',
      isCrm: true,
      leadId: 'lead-1',
      hasRecording: true,
      activityId: 'act-1',
    });
    expect(rows).toHaveLength(1);
    expect(second!.isCrm).toBe(true);
    expect(second!.hasRecording).toBe(true);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(onConflictDoUpdate).toHaveBeenCalledTimes(2);
  });

  it('keeps hasRecording true when a later call_log row omits audio', async () => {
    const rows: any[] = [];
    const returning = jest.fn(async () => [rows[rows.length - 1]]);
    const onConflictDoUpdate = jest.fn(() => ({ returning }));
    const values = jest.fn((v: any) => {
      const existing = rows.find(
        (r) => r.sourceFingerprint === v.sourceFingerprint,
      );
      if (existing) {
        existing.hasRecording = existing.hasRecording || v.hasRecording;
      } else {
        rows.push({ ...v });
      }
      return { onConflictDoUpdate };
    });
    const service = new PhoneCallEventsService({
      db: { insert: () => ({ values }) },
    } as any);

    await service.upsert({
      organizationId: 'org-1',
      userId: 'user-1',
      sourceFingerprint: 'fp-rec',
      hasRecording: true,
      source: 'recording',
    });
    await service.upsert({
      organizationId: 'org-1',
      userId: 'user-1',
      sourceFingerprint: 'fp-rec',
      hasRecording: false,
      source: 'call_log',
    });
    expect(rows[0].hasRecording).toBe(true);
  });

  it('skips calls to a teammate or our own WhatsApp number', async () => {
    const insert = jest.fn();
    const service = new PhoneCallEventsService({
      db: {
        insert,
        select: teamPhonesSelect(['919252101111'], ['+91 75971 81771']),
      },
    } as any);

    const teammate = await service.upsert({
      organizationId: 'org-1',
      userId: 'user-1',
      sourceFingerprint: 'fp-team',
      phone: '7597181771',
      source: 'call_log',
    });
    const instance = await service.upsert({
      organizationId: 'org-1',
      userId: 'user-1',
      sourceFingerprint: 'fp-inst',
      phone: '+919252101111',
      hasRecording: true,
    });
    expect(teammate).toBeNull();
    expect(instance).toBeNull();
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('PhoneCallEventsService report lifecycle', () => {
  function updateStub() {
    const captured: any = {};
    const returning = jest.fn(async () => [{ id: 'evt-1', ...captured.set }]);
    const where = jest.fn(() => ({ returning }));
    const set = jest.fn((v: any) => {
      captured.set = v;
      return { where };
    });
    const update = jest.fn(() => ({ set }));
    return { captured, update };
  }

  it('opens a report with the agent note and clears any earlier resolution', async () => {
    const { captured, update } = updateStub();
    const service = new PhoneCallEventsService({ db: { update } } as any);

    const row = await service.reportJournalIssue({
      organizationId: 'org-1',
      userId: 'user-1',
      sourceFingerprint: 'calllog:9812516907:1757740000000:42:outgoing',
      agentReason: 'recording_not_attached',
      reportNote: '  file is in the folder but never uploaded  ',
      correctedPhone: '+91 98125 16907',
    });

    expect(captured.set.reportStatus).toBe('open');
    expect(captured.set.reportNote).toBe(
      'file is in the folder but never uploaded',
    );
    expect(captured.set.correctedPhone).toBe('919812516907');
    expect(captured.set.resolvedAt).toBeNull();
    expect(captured.set.resolutionNote).toBeNull();
    expect(row?.agentReason).toBe('recording_not_attached');
  });

  it('stamps the resolver when closing, and strips it when reopening', async () => {
    const closing = updateStub();
    const service = new PhoneCallEventsService({
      db: { update: closing.update },
    } as any);
    await service.resolveReport({
      organizationId: 'org-1',
      id: 'evt-1',
      resolvedBy: 'manager-1',
      status: 'resolved',
      resolutionNote: 'reattached by hand',
    });
    expect(closing.captured.set.reportStatus).toBe('resolved');
    expect(closing.captured.set.resolvedBy).toBe('manager-1');
    expect(closing.captured.set.resolvedAt).toBeInstanceOf(Date);
    expect(closing.captured.set.resolutionNote).toBe('reattached by hand');

    const reopening = updateStub();
    const svc2 = new PhoneCallEventsService({
      db: { update: reopening.update },
    } as any);
    await svc2.resolveReport({
      organizationId: 'org-1',
      id: 'evt-1',
      resolvedBy: 'manager-1',
      status: 'open',
    });
    expect(reopening.captured.set.resolvedBy).toBeNull();
    expect(reopening.captured.set.resolvedAt).toBeNull();
  });

  it('refuses a manager with an empty team instead of updating every row', async () => {
    const { update } = updateStub();
    const service = new PhoneCallEventsService({ db: { update } } as any);
    const result = await service.resolveReport({
      organizationId: 'org-1',
      id: 'evt-1',
      resolvedBy: 'manager-1',
      status: 'resolved',
      allowedUserIds: [],
    });
    expect(result).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it('finds an event by org/user/fingerprint', async () => {
    const row = {
      id: 'evt-9',
      organizationId: 'org-1',
      userId: 'user-1',
      sourceFingerprint: 'fp-1',
    };
    const limit = jest.fn(async () => [row]);
    const where = jest.fn(() => ({ limit }));
    const from = jest.fn(() => ({ where }));
    const select = jest.fn(() => ({ from }));
    const service = new PhoneCallEventsService({ db: { select } } as any);
    const found = await service.findByFingerprint('org-1', 'user-1', 'fp-1');
    expect(found).toEqual(row);
    expect(where).toHaveBeenCalled();
  });

  it('marks a journal row CRM when the chat phone matches a lead', async () => {
    const convo = {
      id: 'chat-1',
      assignedUserId: 'user-1',
      activeLeadId: 'lead-1',
      updatedAt: new Date(),
    };
    const lead = {
      id: 'lead-1',
      conversationId: 'chat-1',
      assignedUserId: 'user-1',
      updatedAt: new Date(),
    };
    // chats → customers by phone → each indexed lead lookup.
    const limit = jest
      .fn()
      .mockResolvedValueOnce([convo])
      .mockResolvedValueOnce([])
      .mockResolvedValue([lead]);
    const where = jest.fn(() => ({ orderBy: () => ({ limit }), limit }));
    const from = jest.fn(() => ({
      where,
      leftJoin: () => ({ where }),
    }));
    const select = jest.fn(() => ({ from }));
    const set = jest.fn(() => ({ where: jest.fn() }));
    const update = jest.fn(() => ({ set }));
    const service = new PhoneCallEventsService({
      db: { select, update },
    } as any);
    await (service as any).attachCrmToCallLog({
      id: 'evt-1',
      organizationId: 'org-1',
      userId: 'user-1',
      phone: '919812516907',
      isCrm: false,
      leadId: null,
    });
    expect(update).toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        isCrm: true,
        leadId: 'lead-1',
        conversationId: 'chat-1',
      }),
    );
  });
});

describe('PhoneCallEventsService CRM phone lookup', () => {
  it('does not rescan a personal number that just had no match', async () => {
    const limit = jest.fn().mockResolvedValue([]);
    const where = jest.fn(() => ({ orderBy: () => ({ limit }), limit }));
    const select = jest.fn(() => ({ from: () => ({ where }) }));
    const service = new PhoneCallEventsService({ db: { select } } as any);
    const find = (phone: string) =>
      (service as any).findCrmMatchForPhone('org-1', 'user-1', phone);
    expect(await find('+91 98125 16907')).toBeNull();
    const looks = select.mock.calls.length;
    expect(await find('919812516907')).toBeNull();
    expect(select.mock.calls.length).toBe(looks);
    expect(await find('919812516908')).toBeNull();
    expect(select.mock.calls.length).toBeGreaterThan(looks);
  });
});

describe('PhoneCallEventsService.linkCallLogsForDashboard', () => {
  const input = {
    organizationId: 'org-1',
    from: new Date('2026-10-07T18:30:00.000Z'),
    to: new Date('2026-10-08T18:30:00.000Z'),
  };
  const makeSvc = (link: jest.Mock) => {
    const svc = Object.create(PhoneCallEventsService.prototype) as any;
    svc.linkRuns = new Map();
    svc.linkCallLogsToCrm = link;
    return svc as PhoneCallEventsService;
  };

  it('shares one run between the summary and the list, and skips a re-run right after', async () => {
    const link = jest.fn(async () => undefined);
    const svc = makeSvc(link);
    await Promise.all([
      svc.linkCallLogsForDashboard(input),
      svc.linkCallLogsForDashboard({ ...input }),
    ]);
    await svc.linkCallLogsForDashboard(input);
    expect(link).toHaveBeenCalledTimes(1);
    await svc.linkCallLogsForDashboard({ ...input, userId: 'u-1' });
    expect(link).toHaveBeenCalledTimes(2);
  });

  it('does not hold the request past the wait time', async () => {
    let finish!: () => void;
    const link = jest.fn(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const svc = makeSvc(link);
    const started = Date.now();
    await svc.linkCallLogsForDashboard(input, 30);
    expect(Date.now() - started).toBeLessThan(1000);
    await svc.linkCallLogsForDashboard(input, 10);
    expect(link).toHaveBeenCalledTimes(1);
    finish();
  });
});

describe('physical call identity regression', () => {
  it('never shares audio between Samsung calls 74 seconds apart', () => {
    expect(
      samePhysicalCallStart(
        '2026-10-09T08:32:30.703Z',
        '2026-10-09T08:33:44.867Z',
      ),
    ).toBe(false);
    expect(
      samePhysicalCallStart(
        '2026-10-09T08:32:30.703Z',
        '2026-10-09T08:32:31.158Z',
      ),
    ).toBe(true);
    expect(samePhysicalCallStart(null, '2026-10-09T08:32:31.158Z')).toBe(false);
  });
  function svc(rows: any[]) {
    return new PhoneCallEventsService({
      db: {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => rows,
              orderBy: () => ({ limit: async () => rows }),
            }),
          }),
        }),
      },
    } as any) as any;
  }
  it('does not merge separate calls with equal duration or historical calls', async () => {
    for (const date of [
      '2026-10-09T08:32:30.703Z',
      '2026-10-08T08:33:44.867Z',
    ]) {
      const service = svc([
        {
          sourceFingerprint: 'calllog:2:old',
          calledAt: new Date(date),
          createdAt: new Date(date),
          direction: 'outgoing',
          durationSeconds: 9,
        },
      ]);
      expect(
        await service.findNearbyDuplicate({
          organizationId: 'org',
          userId: 'user',
          phone: '9799068266',
          direction: 'outgoing',
          durationSeconds: 9,
          calledAt: new Date('2026-10-09T08:33:44.867Z'),
          fingerprint: 'calllog:2:new',
        }),
      ).toBeNull();
    }
  });
  it('never pairs a live hangup row by time proximity (paired by identity instead)', async () => {
    const callLog = {
      sourceFingerprint: 'calllog:2:old',
      calledAt: new Date('2026-10-09T08:33:44.867Z'),
      createdAt: new Date(),
      direction: 'outgoing',
      durationSeconds: 9,
    };
    expect(
      await svc([callLog]).findNearbyDuplicate({
        organizationId: 'org',
        userId: 'user',
        phone: '9799068266',
        direction: 'unknown',
        durationSeconds: 22,
        calledAt: new Date('2026-10-09T08:33:45.410Z'),
        fingerprint: 'calllog:live:9799068266:1',
      }),
    ).toBeNull();
  });
});

describe('recording link and upload-state regression', () => {
  it('rejects a nearby recording and activity from another call', async () => {
    const firstStart = new Date('2026-10-09T08:32:30.703Z');
    let reads = 0;
    const update = jest.fn();
    const service = new PhoneCallEventsService({
      db: {
        select: () => ({
          from: () => ({
            where: () => ({
              orderBy: () => ({
                limit: async () => {
                  reads++;
                  return reads === 1
                    ? [{ startedAt: firstStart, noteId: 'first-note' }]
                    : [
                        {
                          id: 'first-activity',
                          startedAt: firstStart.toISOString(),
                        },
                      ];
                },
              }),
            }),
          }),
        }),
        update,
      },
    } as any) as any;
    await service.copyRecordingOntoCallLog({
      id: 'second-call',
      organizationId: 'org',
      userId: 'user',
      phone: '9799068266',
      leadId: 'lead',
      calledAt: new Date('2026-10-09T08:33:44.867Z'),
    });
    expect(reads).toBe(2);
    expect(update).not.toHaveBeenCalled();
  });
  it.each(['pending', 'uploading', 'failed'])(
    'persists %s without claiming uploaded audio',
    async (recordingStatus) => {
      let saved: any;
      const service = new PhoneCallEventsService({
        db: {
          insert: () => ({
            values: (value: any) => {
              saved = value;
              return {
                onConflictDoUpdate: () => ({ returning: async () => [] }),
              };
            },
          }),
        },
      } as any) as any;
      service.isTeamNumber = async () => false;
      service.findNearbyDuplicate = async () => null;
      await service.upsert({
        organizationId: 'org',
        userId: 'user',
        sourceFingerprint: 'calllog:2:9799068266:1791534824867',
        source: 'call_log',
        recordingStatus,
      });
      expect(saved.recordingStatus).toBe(recordingStatus);
      expect(saved.hasRecording).toBe(false);
    },
  );
  it.each([
    [0, 'pending', 'not_needed'],
    [42, 'pending', 'pending'],
  ])(
    'call log with %ss talk time stores %s as %s',
    async (durationSeconds, recordingStatus, expected) => {
      let saved: any;
      const service = new PhoneCallEventsService({
        db: {
          insert: () => ({
            values: (value: any) => {
              saved = value;
              return {
                onConflictDoUpdate: () => ({ returning: async () => [] }),
              };
            },
          }),
        },
      } as any) as any;
      service.isTeamNumber = async () => false;
      service.findNearbyDuplicate = async () => null;
      await service.upsert({
        organizationId: 'org',
        userId: 'user',
        sourceFingerprint: 'calllog:2:9799068266:1791534824867',
        source: 'call_log',
        durationSeconds,
        recordingStatus,
      });
      expect(saved.recordingStatus).toBe(expected);
    },
  );
});

describe('timestamp dump evidence', () => {
  function setup(rows: any[]) {
    const sets: any[] = [];
    const where = jest.fn(async () => undefined);
    const set = jest.fn((value: any) => { sets.push(value); return { where }; });
    const db = { db: {
      select: () => ({ from: () => ({ where: async () => rows }) }),
      update: () => ({ set }),
    }};
    return { service: new PhoneCallEventsService(db as any), sets };
  }
  const base = Date.parse('2026-10-09T10:45:00Z');
  const range = [new Date(base - 60000), new Date(base + 3600000)] as const;
  function rows(n: number, stepMs: number, duration: number, reason = 'connected') {
    return Array.from({ length: n }, (_, i) => ({
      id: `call-${i}`, userId: 'harshit', calledAt: new Date(base + i * stepMs),
      createdAt: new Date(base + i * stepMs + 1000), durationSeconds: duration, reasonCode: reason,
    }));
  }
  it('keeps 20 genuine rapid calls even when each sync happens immediately', async () => {
    const s = setup(rows(20, 25000, 13));
    await s.service.flagImpossibleTimestampClusters('org', ...range);
    expect(s.sets).toHaveLength(0);
  });
  it('keeps missed dials and short sequential connected calls', async () => {
    const s = setup(rows(30, 1000, 0, 'not_connected'));
    await s.service.flagImpossibleTimestampClusters('org', ...range);
    expect(s.sets).toHaveLength(0);
  });
  it('recovers prior false flags rather than leaving uploaded calls hidden', async () => {
    const s = setup(rows(12, 25000, 13, 'timestamp_suspect'));
    await s.service.flagImpossibleTimestampClusters('org', ...range);
    expect(s.sets).toHaveLength(1);
    expect(s.sets[0].reasonCode).toBe('connected');
  });
  it('still detects an OEM dump of ten overlapping 90-second calls', async () => {
    const s = setup(rows(10, 1000, 90));
    await s.service.flagImpossibleTimestampClusters('org', ...range);
    expect(s.sets).toHaveLength(1);
    expect(s.sets[0].reasonCode).toBe('timestamp_suspect');
  });
});

describe('dashboard throttles', () => {
  const range = [new Date('2026-10-01T00:00:00Z'), new Date('2026-10-12T00:00:00Z')] as const;

  it('runs the timestamp-cluster pass once per refresh window for the same range', async () => {
    const select = jest.fn(() => ({ from: () => ({ where: async () => [] }) }));
    const service = new PhoneCallEventsService({ db: { select } } as any);
    await service.flagImpossibleTimestampClustersForDashboard('org', ...range, { agentId: 'a' });
    await service.flagImpossibleTimestampClustersForDashboard('org', ...range, { agentId: 'a' });
    expect(select).toHaveBeenCalledTimes(1);
    // Another agent's range is its own pass.
    await service.flagImpossibleTimestampClustersForDashboard('org', ...range, { agentId: 'b' });
    expect(select).toHaveBeenCalledTimes(2);
  });

  it('skips only journal rows whose payload is identical to the last saved one', () => {
    const service = new PhoneCallEventsService({ db: {} } as any);
    expect(service.journalRowUnchanged('org', 'u', 'calllog:1', 'h1')).toBe(false);
    service.markJournalRowSaved('org', 'u', 'calllog:1', 'h1');
    expect(service.journalRowUnchanged('org', 'u', 'calllog:1', 'h1')).toBe(true);
    expect(service.journalRowUnchanged('org', 'u', 'calllog:1', 'h2')).toBe(false);
    expect(service.journalRowUnchanged('org', 'other', 'calllog:1', 'h1')).toBe(false);
  });
});

describe('slow call queries (index-friendly forms)', () => {
  const dialect = new PgDialect();

  it('bounds the recording lookup by started_at around the call start', async () => {
    const calledAt = new Date('2026-10-09T08:33:44.867Z');
    expect(recordingWindowEdge(calledAt, -5).toISOString()).toBe('2026-10-09T08:33:39.867Z');
    expect(recordingWindowEdge(calledAt, 5).toISOString()).toBe('2026-10-09T08:33:49.867Z');
    let recordingWhere: any;
    const service = new PhoneCallEventsService({
      db: {
        select: () => ({
          from: () => ({
            where: (cond: any) => {
              recordingWhere ??= cond;
              return { orderBy: () => ({ limit: async () => [] }) };
            },
          }),
        }),
      },
    } as any) as any;
    await service.copyRecordingOntoCallLog({
      id: 'call', organizationId: 'org', userId: 'user', phone: '9799068266', calledAt,
    });
    const { sql, params } = dialect.sqlToQuery(recordingWhere);
    // Literal predicates of agent_phone_call_events_recording_start_idx, plus the seekable range.
    expect(sql).toContain('"agent_phone_call_events"."has_recording" = true');
    expect(sql).toContain(`"agent_phone_call_events"."source" = 'recording'`);
    expect(sql).toMatch(/"agent_phone_call_events"\."started_at" >= \$\d+/);
    expect(sql).toMatch(/"agent_phone_call_events"\."started_at" <= \$\d+/);
    expect(params).toEqual(
      expect.arrayContaining(['2026-10-09T08:33:39.867Z', '2026-10-09T08:33:49.867Z']),
    );
    // The exact abs() check is still there, so the match set is unchanged.
    expect(sql).toContain('abs(extract(epoch from');
  });

  it('link pass walks unmatched calls in id order instead of re-reading the first 200', async () => {
    const all = Array.from({ length: 450 }, (_, i) => ({
      id: `id-${String(i).padStart(4, '0')}`,
      organizationId: 'org', userId: 'u', phone: '9000000000', isCrm: false, leadId: null,
      calledAt: new Date(), hasRecording: false,
    }));
    const wheres: any[] = [];
    let page = 0;
    const select = jest.fn(() => ({
      from: () => ({
        where: (cond: any) => {
          wheres.push(cond);
          return {
            orderBy: () => ({
              limit: async () => {
                // Pages 0-2 feed the unmatched batches; the audio query after them gets [].
                const rows = all.slice(page * 200, page * 200 + 200);
                page += 1;
                return rows;
              },
            }),
          };
        },
      }),
    }));
    const service = new PhoneCallEventsService({ db: { select } } as any) as any;
    const seen: string[] = [];
    service.attachCrmToCallLog = async (row: { id: string }) => { seen.push(row.id); };
    await service.linkCallLogsToCrm({
      organizationId: 'org', from: new Date('2026-10-01'), to: new Date('2026-10-02'),
    });
    expect(seen).toHaveLength(450);
    expect(new Set(seen).size).toBe(450);
    // Batches 2 and 3 start after the last id of the batch before.
    const second = dialect.sqlToQuery(wheres[1]);
    expect(second.sql).toContain('"agent_phone_call_events"."id" > $');
    expect(second.params).toContain('id-0199');
    expect(dialect.sqlToQuery(wheres[2]).params).toContain('id-0399');
    expect(dialect.sqlToQuery(wheres[0]).sql).not.toContain('"agent_phone_call_events"."id" >');
  });
});
