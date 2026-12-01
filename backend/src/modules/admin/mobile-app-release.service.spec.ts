import { MobileAppReleaseService } from './mobile-app-release.service.js';

describe('MobileAppReleaseService share link', () => {
  const release = {
    buildNumber: 40,
    versionName: '1.0.0',
    sizeBytes: 80 * 1024 * 1024,
    sha256: 'x',
    notes: '',
    uploadedAt: '2026-10-20T00:00:00.000Z',
    storageKey: 'mobile-releases/a.apk',
  };
  const service = () =>
    new MobileAppReleaseService(
      {
        getMobileAppRelease: async () => release,
        requireSuperAdmin: async () => undefined,
      } as never,
      {} as never,
      { notifyPhones: async () => ({ phones: 0, sent: 0 }) } as never,
    );
  const tokenOf = (url: string) =>
    decodeURIComponent(new URL(url).searchParams.get('token')!);

  beforeAll(() => {
    process.env.JWT_SECRET = 'test-secret';
  });

  it('makes a 7-day link to the newest build that verifies', async () => {
    const link = await service().createShareLink('u1');
    expect(link.buildNumber).toBe(40);
    expect(link.url).toContain('/api/mobile-app/apk?token=');
    const days = (Date.parse(link.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(() => service().verifyShareLink(tokenOf(link.url))).not.toThrow();
  });

  it('refuses a changed link and an upload link', async () => {
    const s = service();
    const token = tokenOf((await s.createShareLink('u1')).url);
    expect(() => s.verifyShareLink(`${token}x`)).toThrow();
    const upload = await s.createUploadLink('u1', { buildNumber: 41 });
    expect(() => s.verifyShareLink(tokenOf(upload.uploadUrl))).toThrow();
  });
});
