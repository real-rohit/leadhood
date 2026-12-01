import { createHash } from 'node:crypto';
import {
  DeviceScreenshotsService,
  checkUpload,
  mayViewScreenshot,
  screenshotKey,
} from './device-screenshots.service.js';
import { fakeDb } from './test-utils/fake-device-db.js';

const jpeg = (n = 100) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n)]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('DeviceScreenshotsService', () => {
  it('key layout browser/<org>/<yyyy>/<mm>/<dd>/<id>.jpg', () => {
    expect(screenshotKey('org-1', 'shot-1', new Date('2026-03-05T23:59:00Z'))).toBe('browser/org-1/2026/03/05/shot-1.jpg');
  });

  it('upload checks: size, JPEG and sha256', () => {
    const ok = jpeg();
    expect(checkUpload(ok, sha(ok))).toEqual({ ok: true, sha256: sha(ok) });
    expect(checkUpload(ok, 'f'.repeat(64))).toEqual({ ok: false, error: 'sha_mismatch' });
    const big = jpeg(600 * 1024);
    expect(checkUpload(big, sha(big))).toEqual({ ok: false, error: 'too_large' });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    expect(checkUpload(png, sha(png))).toEqual({ ok: false, error: 'not_jpeg' });
    expect(checkUpload('text', 'x')).toEqual({ ok: false, error: 'empty' });
  });

  it('signed URL only for the row owner or an org owner / admin', () => {
    const row = { organizationId: 'o1', userId: 'u1' };
    expect(mayViewScreenshot(row, { organizationId: 'o1', userId: 'u1', role: 'agent' })).toBe(true);
    expect(mayViewScreenshot(row, { organizationId: 'o1', userId: 'u2', role: 'agent' })).toBe(false);
    expect(mayViewScreenshot(row, { organizationId: 'o1', userId: 'u2', role: 'admin' })).toBe(true);
    expect(mayViewScreenshot(row, { organizationId: 'o2', userId: 'u2', role: 'owner' })).toBe(false);
  });

  it('upload stores the row with a 30-day expiry and the R2 key', async () => {
    const { database, calls } = fakeDb([[{ id: '11111111-1111-1111-1111-111111111111' }], []]);
    const storage = { uploadBuffer: jest.fn().mockResolvedValue({}) };
    const svc = new DeviceScreenshotsService(database, storage as never);
    const buf = jpeg();
    const before = Date.now();
    const out = await svc.upload({ id: 'd1', organizationId: 'o1', userId: 'u1' }, buf, { sha256: sha(buf), blurred: '2', idemKey: 'r:1:0' });
    expect(out.screenshotId).toBe('11111111-1111-1111-1111-111111111111');
    const values = calls.find((c) => c.op === 'values')!.args[0] as { expiresAt: Date; blurredFields: number; sha256: string };
    expect(values.blurredFields).toBe(2);
    expect(values.sha256).toBe(sha(buf));
    const days = (values.expiresAt.getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(29.99);
    expect(days).toBeLessThan(30.01);
    expect(storage.uploadBuffer.mock.calls[0][0]).toMatch(/^browser\/o1\/\d{4}\/\d{2}\/\d{2}\/11111111-1111-1111-1111-111111111111\.jpg$/);
  });

  it('retention deletes due files and marks rows deleted', async () => {
    const { database, calls } = fakeDb([[{ id: 'a', key: 'browser/o/1.jpg' }, { id: 'b', key: 'browser/o/2.jpg' }], []]);
    const storage = { delete: jest.fn().mockResolvedValue(undefined) };
    const svc = new DeviceScreenshotsService(database, storage as never);
    expect(await svc.retention(new Date())).toBe(2);
    expect(storage.delete).toHaveBeenCalledTimes(2);
    expect(calls.some((c) => c.op === 'set' && (c.args[0] as { deletedAt?: Date }).deletedAt instanceof Date)).toBe(true);
  });

  it('eraseFor removes a member’s screenshots and nulls their command args / results', async () => {
    const { database, calls } = fakeDb([[{ id: 'a', key: 'k1' }], [], [{ id: 'c1' }, { id: 'c2' }]]);
    const storage = { delete: jest.fn().mockResolvedValue(undefined) };
    const svc = new DeviceScreenshotsService(database, storage as never);
    expect(await svc.eraseFor({ organizationId: 'o1', userId: 'u1' })).toEqual({ screenshots: 1, commands: 2 });
    const nulled = calls.find((c) => c.op === 'set' && 'args' in (c.args[0] as object))!.args[0] as { args: unknown; result: unknown };
    expect(nulled.args).toEqual({});
    expect(nulled.result).toBeNull();
  });
});
