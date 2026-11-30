import { MediaIngestService } from './media-ingest.service.js';

/** Inbound WhatsApp Cloud media: "Connect Meta" token first, the number's saved token as fallback. */
function setup(opts: {
  metadata?: Record<string, unknown> | null;
  unified?: string | null | Error;
  failFor?: string[];
}) {
  const rows = opts.metadata === null ? [] : [{ organizationId: 'org1', metadata: opts.metadata ?? {} }];
  const q: any = { from: () => q, where: () => q, limit: async () => rows };
  const db = { db: { select: () => q } };
  const downloadMedia = jest.fn().mockImplementation(async (token: string) => {
    if (opts.failFor?.includes(token)) throw new Error(`denied for ${token}`);
    return { buffer: Buffer.from('x'), mimeType: 'image/jpeg' };
  });
  const uploadBuffer = jest.fn().mockResolvedValue({ key: 'k' });
  const get = jest.fn().mockImplementation(async () => {
    if (opts.unified instanceof Error) throw opts.unified;
    return opts.unified ? { token: opts.unified, source: 'unified' } : null;
  });
  const svc = new MediaIngestService(
    { uploadBuffer } as any,
    {} as any,
    db as any,
    {} as any,
    {} as any,
    { downloadMedia } as any,
    undefined,
    undefined,
    { get } as any,
  );
  const msg = {
    id: 'm1',
    providerInstanceId: 'pn-1',
    mimeType: 'image/jpeg',
    rawPayload: { type: 'image', image: { id: 'MEDIA1' } },
  } as any;
  const run = () => (svc as any).ingestMetaCloudMedia(msg, 'key/1');
  return { run, downloadMedia, uploadBuffer, get };
}

describe('MediaIngestService: WhatsApp Cloud media token', () => {
  it('downloads with the "Connect Meta" token of the number\'s WhatsApp account', async () => {
    const t = setup({ metadata: { accessToken: 'SAVED', wabaId: 777 }, unified: 'UNIFIED' });
    await t.run();
    expect(t.get).toHaveBeenCalledWith('org1', { waba: '777' });
    expect(t.downloadMedia).toHaveBeenCalledTimes(1);
    expect(t.downloadMedia).toHaveBeenCalledWith('UNIFIED', 'MEDIA1');
    expect(t.uploadBuffer).toHaveBeenCalledWith('key/1', expect.any(Buffer), 'image/jpeg');
  });

  it("falls back to the number's saved token: no unified token, lookup error, or no WhatsApp account id", async () => {
    for (const t of [
      setup({ metadata: { accessToken: 'SAVED', wabaId: '777' }, unified: null }),
      setup({ metadata: { accessToken: 'SAVED', wabaId: '777' }, unified: new Error('db down') }),
      setup({ metadata: { accessToken: 'SAVED' }, unified: 'UNIFIED' }),
    ]) {
      await t.run();
      expect(t.downloadMedia).toHaveBeenCalledTimes(1);
      expect(t.downloadMedia).toHaveBeenCalledWith('SAVED', 'MEDIA1');
    }
  });

  it('tries the saved token when the "Connect Meta" token is refused', async () => {
    const t = setup({ metadata: { accessToken: 'SAVED', wabaId: '777' }, unified: 'UNIFIED', failFor: ['UNIFIED'] });
    await t.run();
    expect(t.downloadMedia.mock.calls.map((c) => c[0])).toEqual(['UNIFIED', 'SAVED']);
    expect(t.uploadBuffer).toHaveBeenCalledTimes(1);
  });

  it('fails with the last error when every token is refused, and when there is no token at all', async () => {
    const both = setup({ metadata: { accessToken: 'SAVED', wabaId: '777' }, unified: 'UNIFIED', failFor: ['UNIFIED', 'SAVED'] });
    await expect(both.run()).rejects.toThrow('denied for SAVED');
    expect(both.uploadBuffer).not.toHaveBeenCalled();

    const none = setup({ metadata: {}, unified: null });
    await expect(none.run()).rejects.toThrow('Missing Meta Cloud token for number pn-1');
    const unknown = setup({ metadata: null });
    await expect(unknown.run()).rejects.toThrow('Missing Meta Cloud token');
    expect(unknown.get).not.toHaveBeenCalled();
  });
});
