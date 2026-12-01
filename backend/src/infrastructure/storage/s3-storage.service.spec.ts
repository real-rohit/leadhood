import { ConfigService } from '@nestjs/config';
import { S3StorageService } from './s3-storage.service.js';

const baseEnv = {
  S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
  S3_ACCESS_KEY_ID: 'id',
  S3_SECRET_ACCESS_KEY: 'secret',
  S3_BUCKET_NAME: 'ai-crm-media',
  S3_REGION: 'auto',
  S3_PUBLIC_BASE_URL: 'https://s3.example.com/ai-crm-media',
};

function build(env: Record<string, string>) {
  const service = new S3StorageService(new ConfigService(env));
  const sent: Array<{ name: string; input: any }> = [];
  (service as any).client.send = jest.fn(async (cmd: any) => {
    sent.push({ name: cmd.constructor.name, input: cmd.input });
    return { Contents: [], IsTruncated: false };
  });
  return { service, sent };
}

describe('S3StorageService bucket routing', () => {
  const split = {
    ...baseEnv,
    S3_PRODUCTS_BUCKET_NAME: 'ai-crm-products',
    S3_PRODUCTS_PUBLIC_BASE_URL: 'https://media.example.com',
  };

  it('sends products/ keys to the products bucket and everything else to the main one', async () => {
    const { service, sent } = build(split);
    await service.uploadBuffer('products/org/p/a.jpg', Buffer.from('x'));
    await service.uploadBuffer('inbound/org/a.jpg', Buffer.from('x'));
    await service.delete('products/org/p/a.jpg');
    await service.delete('outbound/org/b.jpg');
    await service.readStream('products/org/p/a.jpg');
    expect(sent.map((s) => [s.name, s.input.Bucket])).toEqual([
      ['PutObjectCommand', 'ai-crm-products'],
      ['PutObjectCommand', 'ai-crm-media'],
      ['DeleteObjectCommand', 'ai-crm-products'],
      ['DeleteObjectCommand', 'ai-crm-media'],
      ['GetObjectCommand', 'ai-crm-products'],
    ]);
  });

  it('builds product URLs on the public domain, chat URLs on the private base', () => {
    const { service } = build(split);
    expect(service.getPublicUrl('products/org/p/a.jpg')).toBe(
      'https://media.example.com/products/org/p/a.jpg',
    );
    expect(service.getPublicUrl('inbound/org/a.jpg')).toBe(
      'https://s3.example.com/ai-crm-media/inbound/org/a.jpg',
    );
    expect(service.getPublicBaseUrls()).toEqual([
      'https://s3.example.com/ai-crm-media',
      'https://media.example.com',
    ]);
  });

  it('lists by prefix from the right bucket, and both buckets without a prefix', async () => {
    const { service, sent } = build(split);
    await service.listAllObjects('products/org/p/');
    await service.listAllObjects('inbound/');
    await service.listAllObjects();
    expect(sent.map((s) => s.input.Bucket)).toEqual([
      'ai-crm-products',
      'ai-crm-media',
      'ai-crm-media',
      'ai-crm-products',
    ]);
  });

  it('keeps everything in one bucket when S3_PRODUCTS_* are unset (Garage today)', async () => {
    const { service, sent } = build(baseEnv);
    await service.uploadBuffer('products/org/p/a.jpg', Buffer.from('x'));
    await service.listAllObjects();
    expect(sent.map((s) => s.input.Bucket)).toEqual([
      'ai-crm-media',
      'ai-crm-media',
    ]);
    expect(service.getPublicUrl('products/org/p/a.jpg')).toBe(
      'https://s3.example.com/ai-crm-media/products/org/p/a.jpg',
    );
  });
});

describe('S3StorageService multipart upload', () => {
  function buildMultipart() {
    const service = new S3StorageService(new ConfigService(baseEnv));
    const sent: Array<{ name: string; input: any }> = [];
    (service as any).client.send = jest.fn(async (cmd: any) => {
      sent.push({ name: cmd.constructor.name, input: cmd.input });
      if (cmd.constructor.name === 'CreateMultipartUploadCommand') {
        return { UploadId: 'up-1' };
      }
      if (cmd.constructor.name === 'UploadPartCommand') {
        return { ETag: `"etag-${cmd.input.PartNumber}"` };
      }
      return {};
    });
    return { service, sent };
  }

  it('opens, sends parts, and completes with the parts in order', async () => {
    const { service, sent } = buildMultipart();
    const key = 'studio/org/project/takes/take-1.webm';
    const uploadId = await service.createMultipartUpload(key, 'video/webm');
    expect(uploadId).toBe('up-1');
    const second = await service.uploadPart(
      key,
      uploadId,
      2,
      Buffer.from('bb'),
    );
    const first = await service.uploadPart(key, uploadId, 1, Buffer.from('a'));
    await service.completeMultipartUpload(key, uploadId, [
      { partNumber: 2, etag: second },
      { partNumber: 1, etag: first },
    ]);

    expect(sent.map((s) => s.name)).toEqual([
      'CreateMultipartUploadCommand',
      'UploadPartCommand',
      'UploadPartCommand',
      'CompleteMultipartUploadCommand',
    ]);
    // Studio footage is private: it goes to the main bucket, never the public products bucket.
    expect(sent.every((s) => s.input.Bucket === 'ai-crm-media')).toBe(true);
    expect(sent[0].input.ContentType).toBe('video/webm');
    expect(sent[1].input).toMatchObject({
      UploadId: 'up-1',
      PartNumber: 2,
      ContentLength: 2,
    });
    expect(sent[3].input.MultipartUpload.Parts).toEqual([
      { PartNumber: 1, ETag: '"etag-1"' },
      { PartNumber: 2, ETag: '"etag-2"' },
    ]);
  });

  it('aborts an upload', async () => {
    const { service, sent } = buildMultipart();
    await service.abortMultipartUpload('/studio/org/p/takes/t.webm', 'up-9');
    expect(sent[0]).toEqual({
      name: 'AbortMultipartUploadCommand',
      input: {
        Bucket: 'ai-crm-media',
        Key: 'studio/org/p/takes/t.webm',
        UploadId: 'up-9',
      },
    });
  });

  it('fails when storage returns no upload id or ETag', async () => {
    const service = new S3StorageService(new ConfigService(baseEnv));
    (service as any).client.send = jest.fn(async () => ({}));
    await expect(
      service.createMultipartUpload('studio/o/p/t.webm'),
    ).rejects.toThrow(/upload id/);
    await expect(
      service.uploadPart('studio/o/p/t.webm', 'up', 1, Buffer.from('x')),
    ).rejects.toThrow(/ETag/);
  });

  it('asks the bucket for a byte range and marks signed links inline when asked', async () => {
    const { service, sent } = buildMultipart();
    await service.readStream('studio/org/p/takes/t.webm', { start: 100 });
    await service.readStream('studio/org/p/takes/t.webm', { start: 0, end: 9 });
    expect(sent[0].input.Range).toBe('bytes=100-');
    expect(sent[1].input.Range).toBe('bytes=0-9');
    const link = await service.signedDownloadUrl('studio/org/p/takes/t.webm', {
      fileName: 'take 1.webm',
      contentType: 'video/webm',
      expiresInSeconds: 600,
      inline: true,
    });
    expect(decodeURIComponent(link!)).toContain(
      'inline; filename="take_1.webm"',
    );
  });
});
