import { BadRequestException } from '@nestjs/common';
import { marketingVideos } from '../../../core/database/schema/marketing_videos';
import {
  studioTakes,
  studioTranslations,
} from '../../../core/database/schema/video_studio';
import { STUDIO_JOBS } from '../studio.types';
import { StudioTranslationService } from './studio-translation.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const NEW_PROJECT = '33333333-3333-4333-8333-333333333333';
const LIB = '44444444-4444-4444-8444-444444444444';

/**
 * A tiny stand-in for drizzle: selects answer from per-table fixtures, inserts and updates
 * change the in-memory rows (one translation row at a time is enough here).
 */
function fakeDb(fixtures: { libraryVideo?: Record<string, unknown> | null }) {
  const rows: { translations: any[]; takes: any[] } = { translations: [], takes: [] };
  let n = 0;
  const chain = (resolve: () => unknown) => {
    const c: any = {};
    for (const m of ['from', 'innerJoin', 'where', 'orderBy', 'limit', 'for', 'set', 'values', 'returning']) {
      c[m] = (arg?: unknown) => {
        if (m === 'from') c._table = arg;
        if (m === 'set') c._set = arg;
        if (m === 'values') c._values = arg;
        return c;
      };
    }
    c.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve()
        .then(() => resolve.call(c))
        .then(ok, bad);
    return c;
  };
  const db = {
    select: () => {
      const c = chain(function (this: any) {
        if (this._table === studioTranslations) return rows.translations;
        if (this._table === marketingVideos) return fixtures.libraryVideo ? [fixtures.libraryVideo] : [];
        return [];
      });
      return c;
    },
    insert: (table: unknown) => {
      const c = chain(function (this: any) {
        const row = {
          id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
          createdAt: new Date(),
          polls: 0,
          meta: {},
          ...this._values,
        };
        if (table === studioTranslations) rows.translations.push(row);
        if (table === studioTakes) rows.takes.push(row);
        return [row];
      });
      return c;
    },
    update: (table: unknown) => {
      const c = chain(function (this: any) {
        if (table !== studioTranslations || !rows.translations.length) return [];
        const row = rows.translations[rows.translations.length - 1];
        // The claim for 'submitting' only takes a queued row.
        if (this._set.status === 'submitting' && row.status !== 'queued') return [];
        Object.assign(row, this._set);
        return [{ ...row }];
      });
      return c;
    },
  };
  return { db, rows };
}

function project(over: Record<string, unknown> = {}) {
  return {
    id: PROJECT,
    organizationId: ORG,
    title: 'Marble tour',
    language: 'hi',
    aspect: '9:16',
    mode: 'custom',
    settings: {},
    status: 'editing',
    videoId: null,
    deletedAt: null,
    ...over,
  };
}

function setup(
  opts: {
    dryRun?: boolean;
    heygen?: boolean;
    eleven?: boolean;
    libraryVideo?: any;
    versionFails?: boolean;
    /** The ElevenLabs key is one the org saved itself. */
    ownKey?: boolean;
    /** System Console "elevenlabs:dubbing" price per language (USD), else the table price. */
    overrideUsd?: number;
  } = {},
) {
  process.env.VIDEO_STUDIO_AI_DRY_RUN = opts.dryRun === false ? 'false' : 'true';
  const { db, rows } = fakeDb({ libraryVideo: opts.libraryVideo });
  const created: any[] = [];
  const studio = {
    assertEnabled: jest.fn(async () => ({})),
    isEnabled: jest.fn(async () => true),
    findProject: jest.fn(async (_o: string, id: string) =>
      id === PROJECT ? project() : created.find((p) => p.id === id) ?? null,
    ),
    takesOf: jest.fn(async (id: string) =>
      id === PROJECT
        ? [{ id: 't1', status: 'ready', storageKey: `studio/${ORG}/${PROJECT}/takes/t1.mp4`, durationSec: '75', mimeType: 'video/mp4' }]
        : rows.takes.filter((t) => t.projectId === id),
    ),
    createProject: jest.fn(async (_o: string, _a: unknown, input: any) => {
      const p = project({ id: NEW_PROJECT, title: input.title, language: input.language ?? 'en', settings: { build: input.build } });
      created.push(p);
      return { id: p.id };
    }),
    setState: jest.fn(async (_o: string, id: string, set: any) => {
      const p = created.find((x) => x.id === id);
      if (p) Object.assign(p, set);
      return p ?? null;
    }),
    projectView: jest.fn((row: any) => ({ id: row.id, title: row.title, settings: row.settings })),
    process: jest.fn(async (_o: string, _a: unknown, id: string) => ({ id, status: 'processing' })),
    deleteProject: jest.fn(async () => undefined),
  };
  const storage = {
    downloadToFile: jest.fn(async (_k: string, file: string) => {
      await require('node:fs/promises').writeFile(file, Buffer.from('fake-video'));
      return true;
    }),
    uploadFile: jest.fn(async () => ({})),
    buildObjectKey: jest.fn((...parts: string[]) => parts.join('/')),
    signedDownloadUrl: jest.fn(async () => 'https://bucket.example/video.mp4?sig=1'),
    mimeTypeForKey: jest.fn(() => 'video/mp4'),
    getPublicUrl: jest.fn(() => ''),
  };
  const ai = {
    estimateCredits: jest.fn(async (usd: number) => Math.round(usd * 100)),
    assertStudioSpendAllowed: jest.fn(async () => ({})),
    logMediaUsage: jest.fn(async () => 0),
    mediaQuoteUsd: jest.fn(async (_v: string, _m: string, _a: unknown, tableUsd: number) => opts.overrideUsd ?? tableUsd),
  };
  const queue = { add: jest.fn(async () => ({})) };
  const heygen = {
    isAvailable: jest.fn(async () => !!opts.heygen),
    languages: jest.fn(async () => ['English', 'Hindi']),
    minuteCap: jest.fn(async () => null),
    start: jest.fn(),
    poll: jest.fn(),
  };
  const eleven = {
    isAvailable: jest.fn(async () => !!opts.eleven),
    ownKey: jest.fn(async () => !!opts.ownKey),
    start: jest.fn(async () => ({ jobId: 'dub_abc123' })),
    poll: jest.fn(async () => {
      const file = require('node:path').join(require('node:os').tmpdir(), `dub-${Date.now()}.mp4`);
      await require('node:fs/promises').writeFile(file, Buffer.from('fake-dub'));
      return { done: true, file: { path: file, mime: 'video/mp4' } };
    }),
  };
  const review = {
    createVersion: jest.fn(async () => {
      if (opts.versionFails) throw new Error('This video has no timeline yet. Run the AI edit first.');
      return { id: 'v1', number: 3 };
    }),
  };
  const svc = new StudioTranslationService(
    { db } as never,
    storage as never,
    studio as never,
    ai as never,
    queue as never,
    heygen as never,
    eleven as never,
    undefined,
    review as never,
  );
  return { svc, rows, studio, storage, ai, queue, heygen, eleven, review };
}

const actor = { userId: '55555555-5555-4555-8555-555555555555', role: 'owner' };

afterEach(() => {
  delete process.env.VIDEO_STUDIO_AI_DRY_RUN;
});

describe('StudioTranslationService quote / confirm', () => {
  it('refuses lip sync without HeyGen, before anything is sent', async () => {
    const { svc, queue } = setup({ dryRun: false, heygen: false, eleven: true });
    await expect(svc.quote(ORG, PROJECT, { targets: ['en'], lipSync: true })).rejects.toThrow('Lip sync needs HeyGen');
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('HeyGen costs 0 Leadhood credits; the quote names the source and languages', async () => {
    const { svc, heygen } = setup({ dryRun: false, heygen: true });
    const q = await svc.quote(ORG, PROJECT, { targets: ['en'] });
    expect(q.provider).toBe('heygen');
    expect(q.quote).toMatchObject({ costKind: 'own_plan', totalUsd: 0 });
    expect(q.credits).toBe(0);
    expect(q.source).toEqual({ kind: 'take', seconds: 75 });
    expect(q.targets).toEqual([{ id: 'en', code: 'en', name: 'English' }]);
    expect(heygen.start).not.toHaveBeenCalled();
  });

  it('refuses the language the video is already in', async () => {
    const { svc } = setup({ dryRun: false, heygen: true });
    await expect(svc.quote(ORG, PROJECT, { targets: ['hi'] })).rejects.toThrow('already in Hindi');
  });

  it('needs confirm: true to start', async () => {
    const { svc, queue, rows } = setup({ dryRun: false, heygen: true });
    const err = await svc.start(ORG, actor, PROJECT, { targets: ['en'] }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({ code: 'TRANSLATE_CONFIRM_REQUIRED' });
    expect(rows.translations).toHaveLength(0);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('the paid path needs the quoted amount confirmed and passes the spend check', async () => {
    const { svc, ai, queue, rows } = setup({ dryRun: false, heygen: false, eleven: true });
    const low = await svc
      .start(ORG, actor, PROJECT, { targets: ['en'], lipSync: false, confirm: true, confirmCostUsd: 0.1 })
      .catch((e) => e);
    expect((low as BadRequestException).getResponse()).toMatchObject({ code: 'TRANSLATE_COST_NOT_CONFIRMED' });
    expect(ai.assertStudioSpendAllowed).not.toHaveBeenCalled();
    const ok = await svc.start(ORG, actor, PROJECT, {
      targets: ['en'],
      lipSync: false,
      confirm: true,
      confirmCostUsd: 2.86,
    });
    // 75 s → 1.3 min at Dubbing v2's $2.20 a minute.
    expect(ai.assertStudioSpendAllowed).toHaveBeenCalledWith(ORG, 2.86, 'video_studio_translate', { ownKey: false });
    expect(rows.translations[0]).toMatchObject({ provider: 'elevenlabs', lipSync: false, status: 'queued', targetLanguage: 'en' });
    expect(queue.add).toHaveBeenCalledWith(STUDIO_JOBS.translate, expect.objectContaining({ orgId: ORG }), expect.any(Object));
    expect(ok.translations).toHaveLength(1);
  });
});

describe('StudioTranslationService ElevenLabs costing', () => {
  it('the quote reads the System Console override, and the charge is that same price', async () => {
    const { svc, ai, rows } = setup({ dryRun: false, eleven: true, overrideUsd: 1.5 });
    const q = await svc.quote(ORG, PROJECT, { targets: ['en'], lipSync: false });
    expect(ai.mediaQuoteUsd).toHaveBeenCalledWith('elevenlabs', 'dubbing', { seconds: 78 }, 2.86);
    expect(q.quote).toMatchObject({ costKind: 'paid', perLanguageUsd: 1.5, totalUsd: 1.5 });
    expect(q.credits).toBe(150);
    await svc.start(ORG, actor, PROJECT, { targets: ['en'], lipSync: false, confirm: true, confirmCostUsd: 1.5 });
    const id = rows.translations[0].id;
    expect(await svc.runJob({ orgId: ORG, translationId: id })).toEqual({ status: 'translating' });
    expect(await svc.runJob({ orgId: ORG, translationId: id })).toEqual({ status: 'done' });
    expect(ai.logMediaUsage).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({ vendor: 'elevenlabs', model: 'dubbing', costUsd: 1.5, ownKey: false }),
    );
    expect(rows.translations[0].costUsd).toBe('1.5');
  });

  it("the org's own ElevenLabs key: 0 credits quoted, no credit check, billed as its own key", async () => {
    const { svc, ai, rows } = setup({ dryRun: false, eleven: true, ownKey: true });
    const q = await svc.quote(ORG, PROJECT, { targets: ['en'], lipSync: false });
    expect(q.quote).toMatchObject({ ownKey: true, totalUsd: 2.86 });
    expect(q.credits).toBe(0);
    expect(ai.estimateCredits).not.toHaveBeenCalled();
    await svc.start(ORG, actor, PROJECT, { targets: ['en'], lipSync: false, confirm: true, confirmCostUsd: 2.86 });
    expect(ai.assertStudioSpendAllowed).toHaveBeenCalledWith(ORG, 2.86, 'video_studio_translate', { ownKey: true });
    const id = rows.translations[0].id;
    await svc.runJob({ orgId: ORG, translationId: id });
    expect(rows.translations[0].meta.ownKey).toBe(true);
    await svc.runJob({ orgId: ORG, translationId: id });
    expect(ai.logMediaUsage).toHaveBeenCalledWith(ORG, expect.objectContaining({ costUsd: 2.86, ownKey: true }));
  });
});

describe('StudioTranslationService job (mock provider)', () => {
  it('queued → translating → done: a new "(English)" keep-edit project whose edit starts', async () => {
    const { svc, rows, studio, queue, storage, review } = setup({ dryRun: true });
    await svc.start(ORG, actor, PROJECT, { targets: ['en'], confirm: true });
    const id = rows.translations[0].id;

    expect(await svc.runJob({ orgId: ORG, translationId: id })).toEqual({ status: 'translating' });
    expect(rows.translations[0].providerJobId).toMatch(/^mock-tr-/);
    expect(queue.add).toHaveBeenLastCalledWith(
      STUDIO_JOBS.translate,
      { orgId: ORG, translationId: id },
      expect.objectContaining({ delay: 30_000 }),
    );

    expect(await svc.runJob({ orgId: ORG, translationId: id })).toEqual({ status: 'done' });
    const row = rows.translations[0];
    expect(row).toMatchObject({ status: 'done', resultProjectId: NEW_PROJECT, costUsd: '0' });
    expect(studio.createProject).toHaveBeenCalledWith(
      ORG,
      expect.anything(),
      expect.objectContaining({ title: 'Marble tour (English)', language: 'en' }),
    );
    const made = await studio.findProject(ORG, NEW_PROJECT);
    expect(made.settings.build).toMatchObject({ presenter: 'camera', keepEdit: true });
    expect(made.settings.translation).toMatchObject({ fromProjectId: PROJECT, language: 'English' });
    expect(storage.uploadFile).toHaveBeenCalled();
    expect(studio.process).toHaveBeenCalledWith(ORG, expect.anything(), NEW_PROJECT, { fromStep: 'proxy' });

    // The source project's history shows the translation.
    expect(review.createVersion).toHaveBeenCalledWith(
      ORG,
      expect.anything(),
      PROJECT,
      'Translated to English → Marble tour (English)',
    );
    expect(rows.translations[0].meta.sourceVersionNumber).toBe(3);

    // A late duplicate run changes nothing.
    expect(await svc.runJob({ orgId: ORG, translationId: id })).toEqual({ status: 'done' });
  });

  it('still finishes when the source has no timeline to save a version of', async () => {
    const { svc, rows, review } = setup({ dryRun: true, versionFails: true });
    await svc.start(ORG, actor, PROJECT, { targets: ['en'], confirm: true });
    const id = rows.translations[0].id;
    await svc.runJob({ orgId: ORG, translationId: id });
    expect(await svc.runJob({ orgId: ORG, translationId: id })).toEqual({ status: 'done' });
    expect(review.createVersion).toHaveBeenCalled();
    expect(rows.translations[0].meta.sourceVersionNumber).toBeUndefined();
  });

  it('fails a row that died while sending instead of sending again', async () => {
    const { svc, rows } = setup({ dryRun: true });
    await svc.start(ORG, actor, PROJECT, { targets: ['en'], confirm: true });
    rows.translations[0].status = 'submitting';
    expect(await svc.runJob({ orgId: ORG, translationId: rows.translations[0].id })).toEqual({ status: 'failed' });
    expect(rows.translations[0].error).toContain('Check your HeyGen');
  });
});

describe('StudioTranslationService import ("Edit my video")', () => {
  it('copies a library video into a keep-edit project and starts its edit', async () => {
    const { svc, studio, storage, rows } = setup({
      dryRun: true,
      libraryVideo: {
        id: LIB,
        aspect: '9:16',
        status: 'done',
        durationSeconds: '31.5',
        name: 'Showroom walk',
        storageKey: `marketing/${ORG}/showroom.mp4`,
        mimeType: 'video/mp4',
        fileSize: 1000,
      },
    });
    const out = await svc.importVideo(ORG, actor, { libraryVideoId: LIB });
    expect(out.next).toBe('processing');
    expect(storage.downloadToFile).toHaveBeenCalledWith(`marketing/${ORG}/showroom.mp4`, expect.any(String));
    expect(rows.takes[0]).toMatchObject({ projectId: NEW_PROJECT, takeNumber: 1, status: 'uploaded', device: 'import' });
    const made = await studio.findProject(ORG, NEW_PROJECT);
    expect(made.title).toBe('Showroom walk');
    expect(made.settings.build.keepEdit).toBe(true);
    expect(made.settings.importedFrom).toEqual({ libraryVideoId: LIB });
    expect(studio.process).toHaveBeenCalledWith(ORG, expect.anything(), NEW_PROJECT, { fromStep: 'proxy' });
  });

  it('refuses a library video of another org (not found)', async () => {
    const { svc } = setup({ dryRun: true, libraryVideo: null });
    await expect(svc.importVideo(ORG, actor, { libraryVideoId: LIB })).rejects.toThrow('Library video not found');
  });

  it('with nothing given, makes an empty project to upload into', async () => {
    const { svc, studio } = setup({ dryRun: true });
    const out = await svc.importVideo(ORG, actor, { title: 'My reel' });
    expect(out.next).toBe('upload');
    expect(studio.process).not.toHaveBeenCalled();
  });
});
