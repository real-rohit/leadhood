import {
  findLiveConversationForSocialPsid,
  followMergedIntoConversation,
  shouldSkipCreatingPsidConversationForAutomatedEcho,
} from './social-psid-resolve.util.js';

function chainSelect(result: unknown) {
  const chain: any = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => Promise.resolve(result),
  };
  return chain;
}

describe('followMergedIntoConversation', () => {
  it('returns the live successor and stops', async () => {
    const wa = {
      id: 'conv-wa',
      organizationId: 'org',
      deletedAt: null,
      mergedIntoConversationId: null,
    };
    const db = {
      select: jest.fn(() => chainSelect([wa])),
    };
    const found = await followMergedIntoConversation(db, 'org', 'conv-wa');
    expect(found).toEqual(wa);
  });

  it('follows one hop from a deleted social row', async () => {
    const social = {
      id: 'conv-social',
      organizationId: 'org',
      deletedAt: new Date(),
      mergedIntoConversationId: 'conv-wa',
    };
    const wa = {
      id: 'conv-wa',
      organizationId: 'org',
      deletedAt: null,
      mergedIntoConversationId: null,
    };
    const results = [[social], [wa]];
    let i = 0;
    const db = {
      select: jest.fn(() => chainSelect(results[i++] || [])),
    };
    const found = await followMergedIntoConversation(db, 'org', 'conv-social');
    expect(found?.id).toBe('conv-wa');
  });

  it('returns null when the successor is also deleted with no further pointer', async () => {
    const wa = {
      id: 'conv-wa',
      organizationId: 'org',
      deletedAt: new Date(),
      blockedAt: null,
      mergedIntoConversationId: null,
    };
    const db = {
      select: jest.fn(() => chainSelect([wa])),
    };
    const found = await followMergedIntoConversation(db, 'org', 'conv-wa');
    expect(found).toBeNull();
  });

  it('returns a blocked successor even if it left the inbox', async () => {
    const wa = {
      id: 'conv-wa',
      organizationId: 'org',
      deletedAt: new Date(),
      blockedAt: new Date(),
      mergedIntoConversationId: null,
    };
    const db = {
      select: jest.fn(() => chainSelect([wa])),
    };
    const found = await followMergedIntoConversation(db, 'org', 'conv-wa');
    expect(found?.id).toBe('conv-wa');
  });
});

describe('findLiveConversationForSocialPsid', () => {
  const psid = '28440622045574730';

  it('prefers a live PSID conversation when one exists', async () => {
    const live = {
      id: 'conv-live',
      customerPhone: psid,
      deletedAt: null,
      mergedIntoConversationId: null,
    };
    const db = {
      select: jest.fn(() => chainSelect([live])),
    };
    const found = await findLiveConversationForSocialPsid(db, 'org', psid);
    expect(found?.id).toBe('conv-live');
  });

  it('prefers parked merge successor over a live post-merge PSID ghost', async () => {
    const ghost = {
      id: 'conv-ghost',
      customerPhone: psid,
      deletedAt: null,
      mergedIntoConversationId: null,
    };
    const stub = {
      id: 'conv-social',
      customerPhone: psid,
      deletedAt: new Date(),
      mergedIntoConversationId: 'conv-wa',
    };
    const wa = {
      id: 'conv-wa',
      customerPhone: '918950067007',
      deletedAt: null,
      mergedIntoConversationId: null,
    };
    const results = [[ghost, stub], [wa]];
    let i = 0;
    const db = {
      select: jest.fn(() => chainSelect(results[i++] || [])),
    };
    const found = await findLiveConversationForSocialPsid(db, 'org', psid);
    expect(found?.id).toBe('conv-wa');
  });

  it('follows merged_into on a deleted PSID alias to the WhatsApp thread', async () => {
    const stub = {
      id: 'conv-social',
      customerPhone: psid,
      deletedAt: new Date(),
      mergedIntoConversationId: 'conv-wa',
    };
    const wa = {
      id: 'conv-wa',
      customerPhone: '918950067007',
      deletedAt: null,
      mergedIntoConversationId: null,
    };
    const results = [[stub], [wa]];
    let i = 0;
    const db = {
      select: jest.fn(() => chainSelect(results[i++] || [])),
    };
    const found = await findLiveConversationForSocialPsid(db, 'org', psid);
    expect(found?.id).toBe('conv-wa');
  });

  it('falls back to lead.ai_memory.social_sender_id when no pointer exists', async () => {
    const wa = {
      id: 'conv-wa',
      customerPhone: '918950067007',
      deletedAt: null,
    };
    const results = [
      [],
      [{ conversationId: 'conv-wa' }],
      [wa],
    ];
    let i = 0;
    const db = {
      select: jest.fn(() => chainSelect(results[i++] || [])),
    };
    const found = await findLiveConversationForSocialPsid(db, 'org', psid);
    expect(found?.id).toBe('conv-wa');
  });
});

describe('shouldSkipCreatingPsidConversationForAutomatedEcho', () => {
  const psid = '28440622045574730';

  it('drops Axon echoes when no conversation exists yet', () => {
    expect(
      shouldSkipCreatingPsidConversationForAutomatedEcho({
        hasConversation: false,
        customerPhone: psid,
        isAutomatedPageReply: true,
      }),
    ).toBe(true);
  });

  it('still creates a thread for real customer inbound on an unknown PSID', () => {
    expect(
      shouldSkipCreatingPsidConversationForAutomatedEcho({
        hasConversation: false,
        customerPhone: psid,
        isAutomatedPageReply: false,
      }),
    ).toBe(false);
  });

  it('does not drop Axon echoes that already resolve to a live thread', () => {
    expect(
      shouldSkipCreatingPsidConversationForAutomatedEcho({
        hasConversation: true,
        customerPhone: psid,
        isAutomatedPageReply: true,
      }),
    ).toBe(false);
  });
});
