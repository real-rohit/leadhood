import { WebMcpSettingsService } from './webmcp-settings.service.js';

describe('WebMcpSettingsService.update', () => {
  it('keeps fields that were not given (DTO undefineds)', async () => {
    const set = jest.fn(() => ({ where: jest.fn() }));
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({ limit: async () => [{ settings: { webMcp: { enabled: true } } }] }),
        }),
      }),
      update: () => ({ set }),
    };
    const service = new WebMcpSettingsService({ db } as any);
    const next = await service.update('org', { enabled: undefined, allowChanges: true });
    expect(next).toEqual({ enabled: true, allowChanges: true });
    expect(set).toHaveBeenCalled();
  });
});
