import { BadRequestException } from '@nestjs/common';
import { MetaGraphError } from './meta-ads-graph.client.js';
import { MetaCapiService } from './meta-capi.service.js';
import type { CapiCandidate } from './meta-capi.util.js';

/**
 * MetaCapiService with the DB-facing private helpers stubbed: we check what gets saved and which
 * dataset / token each send uses, not the SQL.
 */
function setup(capi: Record<string, any>, accessToken: string | null = 'MAIN_TOKEN') {
  const graph = { postCapiEvents: jest.fn(), wabaDataset: jest.fn() };
  const svc = new MetaCapiService({} as any, graph as any) as any;
  const state = { metadata: { capi: { ...capi }, lastSyncSummary: { x: 1 } } as Record<string, any> };
  jest.spyOn(svc, 'connection').mockImplementation(async () => ({ accessToken, metadata: state.metadata }));
  jest.spyOn(svc, 'setMetadataKey').mockImplementation(async (...a: unknown[]) => {
    const [, key, value] = a as [string, string, unknown];
    state.metadata = { ...state.metadata, [key]: value };
  });
  const unblock = jest.spyOn(svc, 'unblock').mockResolvedValue(undefined);
  jest.spyOn(svc, 'getStatus').mockImplementation(async () => ({ view: 'status' }));
  const recorded: Array<{ leadId: string; error: string | null; blocked: boolean }> = [];
  jest.spyOn(svc, 'record').mockImplementation(async (...a: unknown[]) => {
    const [, c, error, blocked] = a as [string, CapiCandidate, string | null, boolean | undefined];
    recorded.push({ leadId: c.leadId, error, blocked: !!blocked });
  });
  return { svc, graph, state, unblock, recorded };
}

const cand = (leadId: string, channel: 'lead_ads' | 'ctwa'): CapiCandidate => ({
  leadId,
  channel,
  milestone: 'lead',
  eventName: channel === 'ctwa' ? 'LeadSubmitted' : 'Lead',
  eventTime: new Date(),
  metaLeadId: channel === 'lead_ads' ? '1234567890123456' : null,
  ctwaClid: channel === 'ctwa' ? `clid-${leadId}` : null,
  phone: '919876543210',
  value: null,
});

describe('MetaCapiService.updateSettings', () => {
  it('changes only the fields sent and keeps the saved WhatsApp token', async () => {
    const { svc, state } = setup({
      enabled: true,
      datasetId: '111111111',
      wabaId: '333333333',
      currency: 'USD',
      whatsappAccessToken: 'EAAwhatsappsecret99',
    });
    await svc.updateSettings('org', { whatsappDatasetId: '222222222' });
    expect(state.metadata.capi).toEqual({
      enabled: true,
      datasetId: '111111111',
      wabaId: '333333333',
      currency: 'USD',
      testEventCode: null,
      whatsappDatasetId: '222222222',
      messagingDatasetId: null,
      realtime: true,
      sendCheckout: true,
      paymentEvent: 'add_payment_info',
      sendDisqualified: true,
      skipLowQuality: true,
      sendHighIntent: false,
      noReplyDays: 3,
      salesLedgerPurchases: false,
      saleValueMode: 'exact_and_estimated',
      personAttribution: false,
      personAttributionDays: 90,
      extraIdentifiers: false,
      ctwaHashedFallback: false,
      ctwaPageId: null,
      whatsappAccessToken: 'EAAwhatsappsecret99',
    });
    expect(state.metadata.lastSyncSummary).toEqual({ x: 1 });
  });

  it('saves other settings of an org without a dataset; turning on without one is refused (M0)', async () => {
    const { svc, state } = setup({});
    await svc.updateSettings('org', { salesLedgerPurchases: true });
    expect(state.metadata.capi.salesLedgerPurchases).toBe(true);
    await expect(svc.updateSettings('org', { enabled: true })).rejects.toThrow('Add the Dataset ID');
  });

  it('a masked hint keeps the token, null clears it, empty dataset id clears it', async () => {
    const { svc, state } = setup({ datasetId: '111111111', whatsappDatasetId: '222222222', whatsappAccessToken: 'EAAwhatsappsecret99' });
    await svc.updateSettings('org', { whatsappAccessToken: '••••et99' });
    expect(state.metadata.capi.whatsappAccessToken).toBe('EAAwhatsappsecret99');
    await svc.updateSettings('org', { whatsappAccessToken: null, whatsappDatasetId: '' });
    expect(state.metadata.capi.whatsappAccessToken).toBeUndefined();
    expect(state.metadata.capi.whatsappDatasetId).toBeNull();
  });

  it('lets blocked events go again when the WhatsApp route changes, not on other edits', async () => {
    const { svc, unblock } = setup({ datasetId: '111111111' });
    await svc.updateSettings('org', { testEventCode: 'TEST1' });
    expect(unblock).not.toHaveBeenCalled();
    await svc.updateSettings('org', { whatsappAccessToken: 'EAAnewtoken123456' });
    expect(unblock).toHaveBeenCalledTimes(1);
  });

  it('rejects a non-numeric WhatsApp dataset id', async () => {
    const { svc } = setup({ datasetId: '111111111' });
    await expect(svc.updateSettings('org', { whatsappDatasetId: 'abc' })).rejects.toThrow(BadRequestException);
  });
});

describe('MetaCapiService.findWhatsappDataset', () => {
  it('saves the dataset Meta already has, using the WhatsApp token when saved', async () => {
    const { svc, graph, state } = setup({ datasetId: '111111111', wabaId: '333333333', whatsappAccessToken: 'WA_TOKEN_123456789' });
    graph.wabaDataset.mockResolvedValueOnce({ data: [{ id: '444444444' }] });
    const res = await svc.findWhatsappDataset('org');
    expect(graph.wabaDataset).toHaveBeenCalledWith('333333333', 'WA_TOKEN_123456789', false);
    expect(res).toMatchObject({ datasetId: '444444444', created: false, tokenSource: 'whatsapp' });
    expect(state.metadata.capi.whatsappDatasetId).toBe('444444444');
    expect(JSON.stringify(res)).not.toContain('WA_TOKEN');
  });

  it('creates the dataset when there is none, with the main token', async () => {
    const { svc, graph } = setup({ datasetId: '111111111', wabaId: '333333333' });
    graph.wabaDataset.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ id: '555555555' });
    const res = await svc.findWhatsappDataset('org');
    expect(graph.wabaDataset).toHaveBeenLastCalledWith('333333333', 'MAIN_TOKEN', true);
    expect(res).toMatchObject({ datasetId: '555555555', created: true, tokenSource: 'main' });
  });

  it('explains the permissions on a permission error', async () => {
    const { svc, graph, state } = setup({ datasetId: '111111111', wabaId: '333333333' });
    graph.wabaDataset.mockRejectedValue(new MetaGraphError('(#200) Permissions error', 200));
    await expect(svc.findWhatsappDataset('org')).rejects.toThrow(
      /whatsapp_business_management and whatsapp_business_manage_events/,
    );
    expect(state.metadata.capi.whatsappDatasetId).toBeUndefined();
  });

  it('needs the WhatsApp Business Account id', async () => {
    const { svc } = setup({ datasetId: '111111111' });
    await expect(svc.findWhatsappDataset('org')).rejects.toThrow(/WhatsApp Business Account ID/);
  });
});

describe('MetaCapiService.sendPending', () => {
  it('routes each channel to its own dataset and token', async () => {
    const { svc, graph, recorded } = setup({
      enabled: true,
      datasetId: '111111111',
      wabaId: '333333333',
      whatsappDatasetId: '222222222',
      whatsappAccessToken: 'WA_TOKEN_123456789',
    });
    jest.spyOn(svc, 'pending').mockResolvedValue([cand('L1', 'lead_ads'), cand('L2', 'ctwa')]);
    graph.postCapiEvents.mockResolvedValue({ events_received: 1 });
    const res = await svc.sendPending('org');
    expect(graph.postCapiEvents.mock.calls.map((c: any[]) => [c[0], c[1]])).toEqual([
      ['111111111', 'MAIN_TOKEN'],
      ['222222222', 'WA_TOKEN_123456789'],
    ]);
    expect(res).toMatchObject({ sent: 2, failed: 0, blocked: 0 });
    expect(recorded.every((r) => r.error === null)).toBe(true);
  });

  it('single-dataset orgs: click-to-WhatsApp still goes to the main dataset and token', async () => {
    const { svc, graph } = setup({ enabled: true, datasetId: '111111111', wabaId: '333333333' });
    jest.spyOn(svc, 'pending').mockResolvedValue([cand('L2', 'ctwa')]);
    graph.postCapiEvents.mockResolvedValue({ events_received: 1 });
    await svc.sendPending('org');
    expect(graph.postCapiEvents).toHaveBeenCalledWith('111111111', 'MAIN_TOKEN', expect.any(String));
  });

  it('2804132 blocks the click-to-WhatsApp events with a clear reason and stops calling Meta', async () => {
    const { svc, graph, recorded } = setup({ enabled: true, datasetId: '111111111', wabaId: '333333333' });
    jest.spyOn(svc, 'pending').mockResolvedValue([cand('L1', 'lead_ads'), cand('L2', 'ctwa'), cand('L3', 'ctwa'), cand('L4', 'ctwa')]);
    graph.postCapiEvents.mockImplementation(async (_d: string, _t: string, body: string) => {
      if (body.includes('business_messaging')) {
        throw new MetaGraphError('Invalid parameter: No WhatsApp Business account linked to this dataset', 100, 2804132);
      }
      return { events_received: 1 };
    });
    const res = await svc.sendPending('org');
    // One lead form batch + one CTWA batch; no one-by-one retries for a setup error.
    expect(graph.postCapiEvents).toHaveBeenCalledTimes(2);
    expect(res).toMatchObject({ sent: 1, failed: 0, blocked: 3 });
    expect(res.setupIssue).toMatch(/^WhatsApp dataset not set up/);
    const ctwa = recorded.filter((r) => r.leadId !== 'L1');
    expect(ctwa.every((r) => r.blocked && /^WhatsApp dataset not set up/.test(r.error || ''))).toBe(true);
  });

  it('a working click-to-WhatsApp send lets that channel\'s blocked events go again', async () => {
    // The owner linked the dataset to the WABA in Events Manager without changing anything here.
    const { svc, graph, unblock } = setup({ enabled: true, datasetId: '111111111', wabaId: '333333333' });
    jest.spyOn(svc, 'pending').mockResolvedValue([cand('L2', 'ctwa')]);
    graph.postCapiEvents.mockResolvedValue({ events_received: 1 });
    await svc.sendPending('org');
    expect(unblock).toHaveBeenCalledWith('org', false, 'ctwa');
    expect(unblock).not.toHaveBeenCalledWith('org', false, 'lead_ads');
  });

  it('does not let blocked events go when the channel is still blocked or nothing was sent', async () => {
    const { svc, graph, unblock } = setup({ enabled: true, datasetId: '111111111', wabaId: '333333333' });
    jest.spyOn(svc, 'pending').mockResolvedValue([cand('L2', 'ctwa'), cand('L3', 'ctwa')]);
    graph.postCapiEvents.mockRejectedValue(
      new MetaGraphError('Invalid parameter: No WhatsApp Business account linked to this dataset', 100, 2804132),
    );
    const res = await svc.sendPending('org');
    expect(res).toMatchObject({ sent: 0, blocked: 2 });
    expect(unblock).not.toHaveBeenCalled();
  });

  it('resendFailed resets failed and blocked events before sending', async () => {
    const { svc, unblock } = setup({ enabled: true, datasetId: '111111111' });
    jest.spyOn(svc, 'pending').mockResolvedValue([]);
    await svc.sendPending('org', { manual: true, resendFailed: true });
    expect(unblock).toHaveBeenCalledWith('org', true);
  });
});

describe('MetaCapiService: order settings and new channels', () => {
  it('saves the new toggles, keeps no currency when it is cleared, refuses a bad payment event', async () => {
    const { svc, state } = setup({ enabled: true, datasetId: '111111111', currency: 'USD' });
    await svc.updateSettings('org', {
      realtime: false,
      sendCheckout: false,
      paymentEvent: 'purchase',
      sendDisqualified: false,
      skipLowQuality: false,
      messagingDatasetId: '444444444',
      currency: '',
    });
    expect(state.metadata.capi).toMatchObject({
      enabled: true,
      realtime: false,
      sendCheckout: false,
      paymentEvent: 'purchase',
      sendDisqualified: false,
      skipLowQuality: false,
      messagingDatasetId: '444444444',
      currency: null,
    });
    await expect(svc.updateSettings('org', { paymentEvent: 'refund' as any })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.updateSettings('org', { currency: 'rupees' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a partial update keeps toggles that were switched off', async () => {
    const { svc, state } = setup({ datasetId: '111111111', sendDisqualified: false, paymentEvent: 'off' });
    await svc.updateSettings('org', { wabaId: '333333333' });
    expect(state.metadata.capi).toMatchObject({ sendDisqualified: false, paymentEvent: 'off', wabaId: '333333333' });
  });

  it('sends Messenger events to the Page dataset and website events to the main one, and saves the value', async () => {
    const { svc, graph } = setup({ enabled: true, datasetId: '111111111', messagingDatasetId: '444444444' });
    const recordSpy = svc.record as jest.Mock;
    graph.postCapiEvents.mockResolvedValue({ events_received: 1 });
    const messenger: CapiCandidate = {
      ...cand('L5', 'lead_ads'),
      channel: 'messenger',
      milestone: 'purchase:order-1',
      eventName: 'Purchase',
      metaLeadId: null,
      value: 1500,
      currency: 'USD',
      messaging: { channel: 'messenger', pageId: '100200300', userId: '998877' },
    };
    const web: CapiCandidate = {
      ...cand('L6', 'lead_ads'),
      channel: 'website',
      metaLeadId: null,
      web: { fbc: 'fb.1.1700000000000.abc', fbp: null, userAgent: 'Mozilla/5.0', ip: '1.2.3.4', url: 'https://x.test/' },
    };
    // No browser user agent: Meta would refuse it, so it is not sent.
    const webNoUa: CapiCandidate = { ...web, leadId: 'L7', web: { ...web.web!, userAgent: null } };
    jest.spyOn(svc, 'pending').mockResolvedValue([messenger, web, webNoUa]);
    const res = await svc.sendPending('org', { trigger: 'realtime' });
    expect(res).toMatchObject({ sent: 2, failed: 0, skippedNotSendable: 1, trigger: 'realtime' });
    const byDataset = Object.fromEntries(
      graph.postCapiEvents.mock.calls.map((c: any[]) => [c[0], JSON.parse(c[2]).data[0]]),
    );
    expect(byDataset['444444444']).toMatchObject({
      event_name: 'Purchase',
      event_id: 'messenger:L5:purchase:order-1',
      action_source: 'business_messaging',
      messaging_channel: 'messenger',
      user_data: { page_id: '100200300', page_scoped_user_id: '998877' },
      custom_data: { value: 1500, currency: 'USD', order_id: 'order-1' },
    });
    expect(byDataset['111111111']).toMatchObject({ action_source: 'website', event_name: 'Lead' });
    expect(recordSpy.mock.calls.map((c: any[]) => c[1].leadId).sort()).toEqual(['L5', 'L6']);
  });

  it('a real-time run with nothing to send keeps the last run summary', async () => {
    const { svc, state } = setup({ enabled: true, datasetId: '111111111' });
    state.metadata.capiLastRun = { sent: 3 };
    jest.spyOn(svc, 'pending').mockResolvedValue([]);
    await svc.sendPending('org', { trigger: 'realtime' });
    expect(state.metadata.capiLastRun).toEqual({ sent: 3 });
    expect(state.metadata.capiLastRealtimeRun).toBeUndefined();
  });
});
