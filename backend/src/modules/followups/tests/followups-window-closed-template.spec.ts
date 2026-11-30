import { FollowupsWorker } from '../workers/followups.worker.js';

const HOUR = 60 * 60 * 1000;

/** Worker with only what sendWindowClosedTemplate touches. */
function buildWorker(opts: {
  sentRows?: { createdAt: Date; templateId: string | null }[];
  candidates?: { id: string; name: string; purpose: string; buttons?: unknown }[];
  instance?: { id: string; providerInstanceId: string } | null;
  /** Customer replies to our templates: { template_id, content }. */
  answers?: { template_id: string | null; content: string | null }[];
}) {
  const updates: Record<string, unknown>[] = [];
  const selectChain: any = {};
  selectChain.from = jest.fn().mockReturnValue(selectChain);
  selectChain.where = jest.fn().mockReturnValue(selectChain);
  selectChain.orderBy = jest.fn().mockResolvedValue(opts.sentRows ?? []);
  const updateChain = (values: Record<string, unknown>) => ({
    where: jest.fn().mockImplementation(() => {
      updates.push(values);
      return Promise.resolve();
    }),
  });
  const worker = Object.create(FollowupsWorker.prototype) as any;
  worker.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  worker.db = {
    db: {
      select: jest.fn().mockReturnValue(selectChain),
      update: jest.fn().mockReturnValue({ set: jest.fn().mockImplementation(updateChain) }),
      execute: jest.fn().mockResolvedValue(opts.answers ?? []),
    },
  };
  worker.templateSender = {
    doubletickInstanceForConversation: jest
      .fn()
      .mockResolvedValue(opts.instance === undefined ? { id: 'inst-1', providerInstanceId: 'dt-1' } : opts.instance),
    windowStatus: jest.fn().mockResolvedValue({ open: false, lastCustomerAt: new Date(Date.now() - 30 * HOUR) }),
    send: jest.fn().mockResolvedValue({ templateName: 'quote_a' }),
  };
  worker.whatsappTemplates = {
    approvedForPurposes: jest.fn().mockResolvedValue(opts.candidates ?? []),
  };
  worker.channelSettingsService = {
    findOne: jest.fn().mockResolvedValue({ templateFollowupMaxPerSilence: 2, templateFollowupGapHours: 48 }),
  };
  worker.followupsService = { deferFollowup: jest.fn(), refreshNfdCache: jest.fn() };
  worker.rateLimiter = { recordSend: jest.fn() };
  worker.countFollowupsSinceLastCustomerReply = jest.fn().mockResolvedValue(1);
  worker.scheduleNextIfSilent = jest.fn();
  return { worker, updates };
}

const input = {
  data: { followupId: 'fu-1', organizationId: 'org-1', leadId: 'lead-1', conversationId: 'conv-1' },
  followup: { id: 'fu-1', subject: 'Follow up on quotation', aiRationale: null, campaignId: null },
  lead: { id: 'lead-1', aiMemory: {}, stageName: 'Quotation Sent' },
  providerInstanceId: 'dt-1',
  sendChannel: 'official',
};

describe('FollowupsWorker window-closed template follow-up', () => {
  it('sends the template whose purpose fits the stage and completes the follow-up', async () => {
    const { worker, updates } = buildWorker({
      candidates: [{ id: 'tpl-quote', name: 'quote_a', purpose: 'quote_reminder' }],
    });
    await worker.sendWindowClosedTemplate(input);

    expect(worker.whatsappTemplates.approvedForPurposes).toHaveBeenCalledWith(
      'org-1',
      'inst-1',
      expect.arrayContaining(['quote_reminder', 'enquiry_followup']),
    );
    expect(worker.templateSender.send).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: 'tpl-quote', conversationId: 'conv-1', userId: 'system', isFollowup: true }),
    );
    expect(updates).toContainEqual(expect.objectContaining({ status: 'completed' }));
    expect(updates).toContainEqual(expect.objectContaining({ nurtureDeliveryState: 'ok' }));
    expect(worker.scheduleNextIfSilent).toHaveBeenCalled();
  });

  it('waits for the gap after a recent template follow-up', async () => {
    const lastSent = new Date(Date.now() - 5 * HOUR);
    const { worker } = buildWorker({
      sentRows: [{ createdAt: lastSent, templateId: 'tpl-quote' }],
      candidates: [{ id: 'tpl-quote', name: 'quote_a', purpose: 'quote_reminder' }],
    });
    await worker.sendWindowClosedTemplate(input);

    expect(worker.templateSender.send).not.toHaveBeenCalled();
    expect(worker.followupsService.deferFollowup).toHaveBeenCalledWith(
      'org-1',
      'fu-1',
      new Date(lastSent.getTime() + 48 * HOUR),
      'deferred: template gap 48h',
    );
  });

  it('waits for the customer when no approved template fits', async () => {
    const { worker, updates } = buildWorker({ candidates: [] });
    await worker.sendWindowClosedTemplate(input);

    expect(worker.templateSender.send).not.toHaveBeenCalled();
    expect(updates).toContainEqual(expect.objectContaining({ status: 'cancelled' }));
    expect(updates).toContainEqual(expect.objectContaining({ nurtureDeliveryState: 'window_blocked' }));
  });

  it('waits for the customer when the chat is not on a DoubleTick number', async () => {
    const { worker, updates } = buildWorker({ instance: null });
    await worker.sendWindowClosedTemplate(input);

    expect(worker.whatsappTemplates.approvedForPurposes).not.toHaveBeenCalled();
    expect(updates).toContainEqual(
      expect.objectContaining({ status: 'cancelled', outcome: 'template: chat is not on a DoubleTick number' }),
    );
  });

  it('does not send a template the customer already answered (button reply)', async () => {
    const { worker, updates } = buildWorker({
      candidates: [
        {
          id: 'tpl-req',
          name: 'fu_requirement_check_img',
          purpose: 'enquiry_followup',
          buttons: [{ text: 'Flooring', type: 'QUICK_REPLY' }],
        },
      ],
      answers: [{ template_id: 'tpl-req-old', content: 'Flooring' }],
    });
    await worker.sendWindowClosedTemplate(input);

    expect(worker.templateSender.send).not.toHaveBeenCalled();
    expect(updates).toContainEqual(
      expect.objectContaining({ status: 'cancelled', outcome: 'template: customer already answered this question' }),
    );
  });
});
