import { FcmPushService } from '../notifications/fcm-push.service.js';
import { TaskEngineLanguageService } from '../task-engine/task-engine-language.service.js';
import { MobileAppReleaseService } from './mobile-app-release.service.js';
import { MobileAppUpdatePushService } from './mobile-app-update-push.service.js';

describe('MobileAppUpdatePushService', () => {
  const rows = [
    { userId: 'u1', organizationId: 'o1' },
    { userId: 'u2', organizationId: 'o2' },
  ];
  const make = (opts: { fcm?: boolean; failFor?: string } = {}) => {
    const sent: { userId: string; title: string; body: string; data?: Record<string, string> }[] = [];
    const fcm = {
      sendToUser: async (userId: string, p: { title: string; body: string; data?: Record<string, string> }) => {
        if (userId === opts.failFor) throw new Error('boom');
        sent.push({ userId, ...p });
        return { sent: 1, failed: 0 };
      },
    };
    const languages = { forUser: async (_org: string, user: string) => (user === 'u1' ? 'hinglish' : 'hindi') };
    const moduleRef = {
      get: (type: unknown) => {
        if (type === FcmPushService) {
          if (opts.fcm === false) throw new Error('missing');
          return fcm;
        }
        if (type === TaskEngineLanguageService) return languages;
        throw new Error('unknown');
      },
    };
    const db = { db: { execute: async () => rows } };
    return { svc: new MobileAppUpdatePushService(db as never, moduleRef as never), sent };
  };

  it('sends each phone the push in its own language', async () => {
    const { svc, sent } = make();
    const res = await svc.notifyPhones(141);
    expect(res).toEqual({ phones: 2, sent: 2 });
    expect(sent[0].title).toBe('Leadhood app ka naya update');
    expect(sent[1].title).toBe('Leadhood ऐप का नया अपडेट');
    expect(sent[0].data).toEqual({ type: 'app_update', build: '141' });
  });

  it('keeps going when one phone fails and does nothing without push set up', async () => {
    const one = make({ failFor: 'u1' });
    expect(await one.svc.notifyPhones(141)).toEqual({ phones: 2, sent: 1 });
    const none = make({ fcm: false });
    expect(await none.svc.notifyPhones(141)).toEqual({ phones: 0, sent: 0 });
  });
});

describe('MobileAppReleaseService.publish', () => {
  const apk = () => {
    const b = Buffer.alloc(2 * 1024 * 1024);
    b.writeUInt32LE(0x04034b50, 0);
    return b;
  };
  const make = (currentBuild: number | null) => {
    const calls: number[] = [];
    const current = currentBuild
      ? { buildNumber: currentBuild, storageKey: 'old.apk', versionName: '', sizeBytes: 1, sha256: '', notes: '', uploadedAt: '' }
      : null;
    const svc = new MobileAppReleaseService(
      {
        getMobileAppRelease: async () => current,
        setMobileAppRelease: async (r: unknown) => r,
      } as never,
      { uploadBuffer: async () => undefined, delete: async () => undefined } as never,
      { notifyPhones: async (n: number) => (calls.push(n), { phones: 0, sent: 0 }) } as never,
    );
    return { svc, calls };
  };

  it('tells phones about a newer build only', async () => {
    const newer = make(140);
    await newer.svc.publish(apk(), { buildNumber: 141 }, 'u1');
    expect(newer.calls).toEqual([141]);
    const same = make(141);
    await same.svc.publish(apk(), { buildNumber: 141 }, 'u1');
    expect(same.calls).toEqual([]);
  });
});
