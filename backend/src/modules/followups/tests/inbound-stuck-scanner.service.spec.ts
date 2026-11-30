import { PgDialect } from 'drizzle-orm/pg-core';
import {
  InboundStuckScannerService,
  STUCK_RESUME_COUNT_META_KEY,
  STUCK_RESUME_MAX_ATTEMPTS,
} from '../inbound-stuck-scanner.service.js';

/**
 * The scanner re-kicks chats whose last message is an unanswered customer message. When the AI
 * deliberately stays silent (greeting card, photo that is not a product) the same chat used to be
 * re-run every 15 minutes until the message aged out (~12 AI turns + photo searches each).
 */
function setup(rows: Array<Record<string, unknown>>) {
  const calls: string[] = [];
  const updateWhere = jest.fn(() => {
    calls.push('update');
    return Promise.resolve();
  });
  const updateSet = jest.fn(() => ({ where: updateWhere }));
  const execute = jest.fn(() => Promise.resolve(rows));
  const db = {
    db: {
      execute,
      update: jest.fn(() => ({ set: updateSet })),
    },
  };
  const dispatch = jest.fn(() => {
    calls.push('dispatch');
    return Promise.resolve();
  });
  const config = { get: jest.fn(() => undefined) };
  const svc = new InboundStuckScannerService(
    db as any,
    { dispatch } as any,
    config as any,
    {} as any,
    {} as any,
  );
  return { svc, execute, updateSet, updateWhere, dispatch, calls };
}

function renderedScanSql(execute: jest.Mock) {
  const query = new PgDialect().sqlToQuery((execute.mock.calls[0] as any[])[0]);
  return { text: query.sql.replace(/\s+/g, ' '), params: query.params };
}

const row = {
  leadId: 'lead-1',
  organizationId: 'org-1',
  conversationId: 'conv-1',
  leadName: 'N',
  messageId: 'msg-1',
  lastContent: '[Image]',
  stuckMinutes: 600,
  providerInstanceId: 'inst-1',
  channel: 'whatsapp',
};

describe('InboundStuckScannerService.scanForOrg', () => {
  it('skips greeting cards flagged by either check, and messages re-kicked too often', async () => {
    const { svc, execute } = setup([]);
    await svc.scanForOrg('org-1', 'Org');

    const { text, params } = renderedScanSql(execute);
    // AI-active greeting check flag
    expect(params).toContain('greetingImage');
    // Paused-chat / team-takeover gate verdict (the 8 Nov Diwali cards only had this one)
    expect(params).toContain('pausedReplyImageCheck');
    expect(text).toContain("<> 'greeting_or_forward'");
    // Attempt cap
    expect(params).toContain(STUCK_RESUME_COUNT_META_KEY);
    expect(params).toContain(STUCK_RESUME_MAX_ATTEMPTS);
    // The message id comes back so the attempt can be counted on it
    expect(text).toContain('lm.id AS "messageId"');
  });

  it('counts the attempt on the customer message before re-kicking the AI', async () => {
    const { svc, updateSet, updateWhere, dispatch, calls } = setup([row]);
    const res = await svc.scanForOrg('org-1', 'Org');

    expect(res).toEqual({ matchedCount: 1, requeuedCount: 1 });
    expect(updateSet).toHaveBeenCalledTimes(1);
    const metaSql = new PgDialect().sqlToQuery((updateSet.mock.calls[0] as any[])[0].metadata);
    expect(metaSql.sql).toContain('jsonb_build_object');
    expect(metaSql.params).toContain(STUCK_RESUME_COUNT_META_KEY);
    expect(updateWhere).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      'messages.aggregated',
      expect.objectContaining({ conversationId: 'conv-1', isSystemResume: true }),
    );
    // A turn that ends in silence or crashes still used up its try
    expect(calls).toEqual(['update', 'dispatch']);
  });

  it('dry run counts nothing and dispatches nothing', async () => {
    const { svc, updateSet, dispatch } = setup([row]);
    const res = await svc.scanForOrg('org-1', 'Org', { dryRun: true });

    expect(res).toEqual({ matchedCount: 1, requeuedCount: 0 });
    expect(updateSet).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
