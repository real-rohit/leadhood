import { inspect } from 'util';
import { SocialWhatsAppMergeService } from './social-whatsapp-merge.service.js';
import { leadOriginChannelCond } from '../utils/lead-origin-filter.util.js';

describe('leadOriginChannelCond', () => {
  it('includes ai_memory.origin_channel override in SQL', () => {
    const cond = leadOriginChannelCond('org-1', 'messenger', [
      'msg-instance-1',
    ]);
    const text = inspect(cond, { depth: 8, maxArrayLength: 50 });
    expect(text).toContain('origin_channel');
    expect(text).toMatch(/aiMemory|ai_memory/i);
    expect(text).toMatch(/organization_id/i);
  });
});

describe('SocialWhatsAppMergeService', () => {
  it('returns invalid_phone for garbage input', async () => {
    const db = { db: { transaction: jest.fn() } };
    const svc = new SocialWhatsAppMergeService(db as any);
    const result = await svc.mergeSocialLeadOntoWhatsAppPhone({
      organizationId: 'org',
      leadId: 'lead',
      phone: 'abc',
    });
    expect(result).toEqual({ ok: false, reason: 'invalid_phone' });
    expect(db.db.transaction).not.toHaveBeenCalled();
  });

  it('maybeMergeAfterPhoneSet no-ops when phone unchanged', async () => {
    const db = { db: { transaction: jest.fn(), select: jest.fn() } };
    const svc = new SocialWhatsAppMergeService(db as any);
    const result = await svc.maybeMergeAfterPhoneSet({
      organizationId: 'org',
      leadId: 'lead',
      previousPhone: '9876543210',
      newPhone: '9876543210',
    });
    expect(result).toBeNull();
    expect(db.db.transaction).not.toHaveBeenCalled();
  });

  it('relinks social conversation onto phone when no WA twin (1A)', async () => {
    const psid = '10234567890123456';
    const updates: any[] = [];
    const inserts: any[] = [];

    // limit(): lead, leadState, socialConv, WA twin byConvPhone, (formTwin uses limit too)
    const limitResults = [
      [
        {
          id: 'lead-social',
          organizationId: 'org',
          conversationId: 'conv-social',
          phone: null,
          aiMemory: {},
          isOpen: true,
          deletedAt: null,
        },
      ],
      [{ extractedData: { phone: '9876543210' } }],
      [
        {
          id: 'conv-social',
          customerPhone: psid,
          status: 'open',
          deletedAt: null,
          lastMessageAt: new Date(),
        },
      ],
      [], // no WA twin by conversation phone
      [], // no form-phone twin
    ];
    let limitIdx = 0;

    const tx: any = {
      execute: jest.fn().mockResolvedValue(undefined),
      select: jest.fn(() => {
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
          leftJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => Promise.resolve(limitResults[limitIdx++] || []),
        };
        return chain;
      }),
      update: jest.fn(() => ({
        set: (args: any) => {
          updates.push(args);
          return { where: () => Promise.resolve([]) };
        },
      })),
      insert: jest.fn(() => ({
        values: (args: any) => {
          inserts.push(args);
          return Promise.resolve([]);
        },
      })),
    };

    const db = {
      db: {
        transaction: async (fn: any) => fn(tx),
      },
    };

    const svc = new SocialWhatsAppMergeService(db as any);
    const result = await svc.mergeSocialLeadOntoWhatsAppPhone({
      organizationId: 'org',
      leadId: 'lead-social',
      phone: '9876543210',
      forceSocial: true,
      originChannel: 'messenger',
    });

    expect(result.ok).toBe(true);
    expect(result.action).toBe('relinked_phone');
    expect(result.survivingConversationId).toBe('conv-social');
    expect(updates.some((u) => u.customerPhone === '919876543210')).toBe(true);
    expect(
      inserts.some(
        (i) =>
          i.customerPhone === psid &&
          i.mergedIntoConversationId === 'conv-social' &&
          i.deletedAt instanceof Date &&
          i.status === 'closed',
      ),
    ).toBe(true);
    expect(
      updates.some(
        (u) =>
          u.aiMemory?.origin_channel === 'messenger' &&
          u.aiMemory?.social_sender_id === psid &&
          u.aiMemory?.whatsapp_thread_phone === '919876543210' &&
          u.phone === '9876543210',
      ),
    ).toBe(true);
    expect(
      inserts.some((i) => i.senderType === 'system' && i.isInternal === true),
    ).toBe(true);
  });

  it('merges onto WA twin, closes WA lead, soft-deletes social conv', async () => {
    const psid = '10234567890123456';
    const updates: any[] = [];
    const inserts: any[] = [];

    // limit(): lead, leadState, socialConv, WA twin, waLead phone, wa extracted, last msg
    const limitResults = [
      [
        {
          id: 'lead-social',
          organizationId: 'org',
          conversationId: 'conv-social',
          phone: null,
          aiMemory: {},
          isOpen: true,
          deletedAt: null,
        },
      ],
      [{ extractedData: { phone: '8002764771' } }],
      [
        {
          id: 'conv-social',
          customerPhone: psid,
          status: 'open',
          deletedAt: null,
          lastMessageAt: new Date(),
        },
      ],
      [
        {
          id: 'conv-wa',
          customerPhone: '919852221291',
          activeLeadId: 'lead-wa',
          status: 'open',
        },
      ],
      [{ phone: '9852221291' }],
      [{ extractedData: {} }],
      [{ createdAt: new Date() }],
    ];
    let limitIdx = 0;

    const tx: any = {
      execute: jest.fn().mockResolvedValue(undefined),
      select: jest.fn(() => {
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
          leftJoin: () => chain,
          orderBy: () => chain,
          where: () => {
            // openOnWa: await select().from().where() with no limit
            const thenable: any = {
              from: () => thenable,
              orderBy: () => thenable,
              limit: () => Promise.resolve(limitResults[limitIdx++] || []),
              then: (resolve: any, reject: any) =>
                Promise.resolve([{ id: 'lead-wa' }]).then(resolve, reject),
            };
            return thenable;
          },
          limit: () => Promise.resolve(limitResults[limitIdx++] || []),
        };
        return chain;
      }),
      update: jest.fn(() => ({
        set: (args: any) => {
          updates.push(args);
          return { where: () => Promise.resolve([]) };
        },
      })),
      insert: jest.fn(() => ({
        values: (args: any) => {
          inserts.push(args);
          return Promise.resolve([]);
        },
      })),
    };

    const db = {
      db: {
        transaction: async (fn: any) => fn(tx),
      },
    };

    const emit = jest.fn();
    const svc = new SocialWhatsAppMergeService(db as any, {
      emitToOrganization: emit,
    } as any);
    // Trigger phone = form phone; WA twin found by form-phone path would use
    // last10 of trigger — here we stub byConvPhone to return the WA twin.
    const result = await svc.mergeSocialLeadOntoWhatsAppPhone({
      organizationId: 'org',
      leadId: 'lead-social',
      phone: '8002764771',
      forceSocial: true,
      originChannel: 'messenger',
    });

    expect(result.ok).toBe(true);
    expect(result.action).toBe('merged_onto_wa');
    expect(result.survivingConversationId).toBe('conv-wa');
    expect(result.softDeletedConversationId).toBe('conv-social');
    expect(result.closedLeadId).toBe('lead-wa');
    expect(emit).toHaveBeenCalledWith(
      'org',
      'conversation_deleted',
      expect.objectContaining({
        conversationId: 'conv-social',
        successorConversationId: 'conv-wa',
        reason: 'merged_onto_whatsapp',
      }),
    );

    expect(
      updates.some(
        (u) => u.isOpen === false && u.deletedAt instanceof Date,
      ),
    ).toBe(true);
    expect(
      updates.some(
        (u) =>
          u.conversationId === 'conv-wa' &&
          u.phone === '9852221291' &&
          u.aiMemory?.origin_channel === 'messenger' &&
          u.aiMemory?.social_sender_id === psid &&
          u.aiMemory?.whatsapp_thread_phone === '919852221291',
      ),
    ).toBe(true);
    expect(
      updates.some(
        (u) =>
          u.deletedAt instanceof Date &&
          u.activeLeadId === null &&
          u.mergedIntoConversationId === 'conv-wa',
      ),
    ).toBe(true);
    expect(
      updates.some((u) => u.activeLeadId === 'lead-social' && u.status === 'open'),
    ).toBe(true);
    expect(
      updates.some(
        (u) =>
          u.conversationId === 'conv-wa' &&
          u.leadId === 'lead-social' &&
          u.updatedAt instanceof Date &&
          u.phone === undefined,
      ),
    ).toBe(true);
    expect(
      inserts.some((i) => i.senderType === 'system' && i.isInternal === true),
    ).toBe(true);
  });

  it('copies WA conversation assignee onto the surviving social lead', async () => {
    const psid = '10234567890123456';
    const updates: any[] = [];

    const limitResults = [
      [
        {
          id: 'lead-social',
          organizationId: 'org',
          conversationId: 'conv-social',
          assignedUserId: null,
          phone: null,
          aiMemory: {},
          isOpen: true,
          deletedAt: null,
        },
      ],
      [{ extractedData: { phone: '8002764771' } }],
      [
        {
          id: 'conv-social',
          customerPhone: psid,
          assignedUserId: null,
          status: 'open',
          deletedAt: null,
          lastMessageAt: new Date(),
        },
      ],
      [
        {
          id: 'conv-wa',
          customerPhone: '919852221291',
          assignedUserId: 'priyanka',
          activeLeadId: 'lead-wa',
          status: 'open',
        },
      ],
      [{ phone: '9852221291' }],
      [{ extractedData: {} }],
      [{ createdAt: new Date() }],
    ];
    let limitIdx = 0;

    const tx: any = {
      execute: jest.fn().mockResolvedValue(undefined),
      select: jest.fn(() => {
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
          leftJoin: () => chain,
          orderBy: () => chain,
          where: () => {
            const thenable: any = {
              from: () => thenable,
              orderBy: () => thenable,
              limit: () => Promise.resolve(limitResults[limitIdx++] || []),
              then: (resolve: any, reject: any) =>
                Promise.resolve([{ id: 'lead-wa' }]).then(resolve, reject),
            };
            return thenable;
          },
          limit: () => Promise.resolve(limitResults[limitIdx++] || []),
        };
        return chain;
      }),
      update: jest.fn(() => ({
        set: (args: any) => {
          updates.push(args);
          return { where: () => Promise.resolve([]) };
        },
      })),
      insert: jest.fn(() => ({
        values: () => Promise.resolve([]),
      })),
    };

    const svc = new SocialWhatsAppMergeService({
      db: { transaction: async (fn: any) => fn(tx) },
    } as any);

    const result = await svc.mergeSocialLeadOntoWhatsAppPhone({
      organizationId: 'org',
      leadId: 'lead-social',
      phone: '8002764771',
      forceSocial: true,
      originChannel: 'messenger',
    });

    expect(result.ok).toBe(true);
    expect(result.action).toBe('merged_onto_wa');
    expect(updates.some((u) => u.assignedUserId === 'priyanka')).toBe(true);
  });

  it('is idempotent when already phone-linked with social_sender_id', async () => {
    const limitResults = [
      [
        {
          id: 'lead-social',
          organizationId: 'org',
          conversationId: 'conv',
          phone: '9876543210',
          aiMemory: {
            social_sender_id: '10234567890123456',
            origin_channel: 'messenger',
          },
          isOpen: true,
          deletedAt: null,
        },
      ],
      [{ extractedData: {} }],
      [
        {
          id: 'conv',
          customerPhone: '919876543210',
          status: 'open',
          deletedAt: null,
          lastMessageAt: new Date(),
        },
      ],
    ];
    let limitIdx = 0;
    const tx: any = {
      execute: jest.fn().mockResolvedValue(undefined),
      select: jest.fn(() => {
        const chain: any = {
          from: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => Promise.resolve(limitResults[limitIdx++] || []),
        };
        return chain;
      }),
      update: jest.fn(() => ({
        set: () => ({ where: () => Promise.resolve([]) }),
      })),
      insert: jest.fn(),
    };

    const db = {
      db: { transaction: async (fn: any) => fn(tx) },
    };

    const svc = new SocialWhatsAppMergeService(db as any);
    const result = await svc.mergeSocialLeadOntoWhatsAppPhone({
      organizationId: 'org',
      leadId: 'lead-social',
      phone: '9876543210',
      forceSocial: true,
      originChannel: 'messenger',
    });

    expect(result.ok).toBe(true);
    expect(result.action).toBe('noop');
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('collapseLivePsidGhostsOntoSuccessor no-ops for a real phone', async () => {
    const db = { db: { transaction: jest.fn() } };
    const svc = new SocialWhatsAppMergeService(db as any);
    const result = await svc.collapseLivePsidGhostsOntoSuccessor({
      organizationId: 'org',
      psid: '919876543210',
      survivingConversationId: 'conv-wa',
    });
    expect(result).toEqual({ collapsed: 0 });
    expect(db.db.transaction).not.toHaveBeenCalled();
  });

  it('folds a live PSID ghost onto the surviving WhatsApp thread', async () => {
    const updates: any[] = [];
    const inserts: any[] = [];
    const limitResults = [
      [{ id: 'conv-ghost', activeLeadId: 'lead-ghost', assignedUserId: null }],
      [{ id: 'lead-ghost' }],
      [{ createdAt: new Date('2026-09-16T06:18:00Z') }],
    ];
    let limitIdx = 0;
    const tx: any = {
      select: jest.fn(() => {
        const chain: any = {
          from: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => Promise.resolve(limitResults[limitIdx++] || []),
        };
        return chain;
      }),
      update: jest.fn((table) => ({
        set: (values: any) => ({
          where: () => {
            updates.push({ table, ...values });
            return Promise.resolve([]);
          },
        }),
      })),
      insert: jest.fn((table) => ({
        values: (values: any) => {
          inserts.push({ table, ...values });
          return Promise.resolve([]);
        },
      })),
    };
    const db = { db: { transaction: async (fn: any) => fn(tx) } };
    const svc = new SocialWhatsAppMergeService(db as any);
    const result = await svc.collapseLivePsidGhostsOntoSuccessor({
      organizationId: 'org',
      psid: '10234567890123456',
      survivingConversationId: 'conv-wa',
    });
    expect(result).toEqual({ collapsed: 1 });
    expect(
      updates.some(
        (u) =>
          u.deletedAt instanceof Date &&
          u.mergedIntoConversationId === 'conv-wa' &&
          u.status === 'closed',
      ),
    ).toBe(true);
    expect(
      updates.some((u) => u.isOpen === false && u.deletedAt instanceof Date),
    ).toBe(true);
    expect(
      inserts.some(
        (i) => i.metadata?.action === 'collapse_psid_ghost',
      ),
    ).toBe(true);
  });
});
