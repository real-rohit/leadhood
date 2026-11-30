import { S3StorageService } from './s3-storage.service.js';

describe('S3StorageService.signedDownloadUrl', () => {
  const config = {
    get: (k: string) =>
      ({
        S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
        S3_ACCESS_KEY_ID: 'AKIDEXAMPLE',
        S3_SECRET_ACCESS_KEY: 'secret',
        S3_BUCKET_NAME: 'main-bucket',
        S3_REGION: 'auto',
      })[k],
  };

  it('signs a 1-hour GET that saves under the given name', async () => {
    const s3 = new S3StorageService(config as never);
    const url = await s3.signedDownloadUrl('mobile-releases/ventaiq-47-1.apk', {
      fileName: 'Leadhood 47.apk',
      contentType: 'application/vnd.android.package-archive',
      expiresInSeconds: 3600,
    });
    const u = new URL(url!);
    expect(u.href).toContain('main-bucket');
    expect(u.pathname).toContain('mobile-releases/ventaiq-47-1.apk');
    expect(u.searchParams.get('X-Amz-Expires')).toBe('3600');
    expect(u.searchParams.get('response-content-disposition')).toBe(
      'attachment; filename="Leadhood_47.apk"',
    );
    expect(u.searchParams.get('response-content-type')).toBe(
      'application/vnd.android.package-archive',
    );
    expect(u.searchParams.get('X-Amz-Signature')).toBeTruthy();
  });
});
