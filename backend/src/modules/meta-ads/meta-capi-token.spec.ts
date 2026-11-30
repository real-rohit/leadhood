import { MetaCapiService } from './meta-capi.service.js';

/** Meta 360 fixups: the CAPI token comes from MetaTokenService first, the old sources after it. */
function setup(
  capi: Record<string, any>,
  tokens?: { get: jest.Mock },
  accessToken: string | null = 'PASTED_ADS_TOKEN',
) {
  const svc = new MetaCapiService({} as any, {} as any, tokens as any) as any;
  const conn = { accessToken, metadata: { capi } };
  return { svc, conn };
}

const unifiedFor =
  (covered: Array<'dataset' | 'waba'>) =>
  async (_org: string, purpose: any) => {
    if (purpose === 'dataset') return covered.includes('dataset') ? { token: 'UNIFIED', source: 'unified' } : { token: 'PASTED_ADS_TOKEN', source: 'meta_ads' };
    if (purpose?.waba) return covered.includes('waba') ? { token: 'UNIFIED', source: 'unified' } : { token: 'NUMBER_TOKEN', source: 'whatsapp' };
    return null;
  };

describe('MetaCapiService.resolveCapiToken', () => {
  it('uses the "Connect Meta" token for the main dataset when the org has one', async () => {
    const get = jest.fn().mockImplementation(unifiedFor(['dataset']));
    const { svc, conn } = setup({ datasetId: '111' }, { get });
    const route = await svc.resolveCapiToken('org', 'lead_ads', conn);
    expect(get).toHaveBeenCalledWith('org', 'dataset');
    expect(route).toMatchObject({ datasetId: '111', accessToken: 'UNIFIED', tokenSource: 'main' });
  });

  it('falls back to the pasted Meta Ads token: no token service, no unified token, or a failing lookup', async () => {
    const plain = setup({ datasetId: '111' });
    expect((await plain.svc.resolveCapiToken('org', 'lead_ads', plain.conn)).accessToken).toBe('PASTED_ADS_TOKEN');

    const none = setup({ datasetId: '111' }, { get: jest.fn().mockResolvedValue(null) });
    expect((await none.svc.resolveCapiToken('org', 'website', none.conn)).accessToken).toBe('PASTED_ADS_TOKEN');

    const broken = setup({ datasetId: '111' }, { get: jest.fn().mockRejectedValue(new Error('db down')) });
    expect((await broken.svc.resolveCapiToken('org', 'messenger', broken.conn)).accessToken).toBe('PASTED_ADS_TOKEN');
  });

  it('click-to-WhatsApp: the saved WhatsApp dataset token stays first', async () => {
    const get = jest.fn().mockImplementation(unifiedFor(['dataset', 'waba']));
    const { svc, conn } = setup(
      { datasetId: '111', whatsappDatasetId: '222', wabaId: '333', whatsappAccessToken: 'SAVED_WA_TOKEN' },
      { get },
    );
    const route = await svc.resolveCapiToken('org', 'ctwa', conn);
    expect(route).toMatchObject({ datasetId: '222', accessToken: 'SAVED_WA_TOKEN', tokenSource: 'whatsapp' });
    expect(get).not.toHaveBeenCalledWith('org', { waba: '333' });
  });

  it('click-to-WhatsApp without a saved token: the "Connect Meta" token of that WhatsApp account', async () => {
    const get = jest.fn().mockImplementation(unifiedFor(['waba']));
    const { svc, conn } = setup({ datasetId: '111', whatsappDatasetId: '222', wabaId: '333' }, { get });
    const route = await svc.resolveCapiToken('org', 'ctwa', conn);
    expect(get).toHaveBeenCalledWith('org', { waba: '333' });
    expect(route).toMatchObject({ datasetId: '222', accessToken: 'UNIFIED', tokenSource: 'whatsapp' });
  });

  it("click-to-WhatsApp never borrows the number's own messaging token: main token instead", async () => {
    const get = jest.fn().mockImplementation(unifiedFor([]));
    const { svc, conn } = setup({ datasetId: '111', whatsappDatasetId: '222', wabaId: '333' }, { get });
    const route = await svc.resolveCapiToken('org', 'ctwa', conn);
    expect(route).toMatchObject({ accessToken: 'PASTED_ADS_TOKEN', tokenSource: 'main' });
  });

  it('no Meta Ads row: nothing to send with, and the token service is not asked', async () => {
    const get = jest.fn();
    const svc = new MetaCapiService({} as any, {} as any, { get } as any) as any;
    const route = await svc.resolveCapiToken('org', 'lead_ads', null);
    expect(route.accessToken).toBeNull();
    expect(route.datasetId).toBeFalsy();
    expect(get).not.toHaveBeenCalled();
  });
});
