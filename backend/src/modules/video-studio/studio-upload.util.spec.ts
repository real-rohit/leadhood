import {
  STUDIO_MAX_TAKE_BYTES,
  STUDIO_UPLOAD_PART_BYTES,
} from './studio.types.js';
import {
  clampKeepRawTakesDays,
  effectiveMaxTakes,
  expectedPartCount,
  expectedPartSize,
  isStudioKeyOfOrg,
  isUuid,
  mergeUploadPart,
  missingUploadParts,
  nextTakeNumber,
  normalizeTakeDevice,
  normalizeTakeMime,
  normalizeUploadParts,
  projectAcceptsTakes,
  projectStatusAfterTake,
  sanitizeTakeChecks,
  studioPartError,
  studioRawFilesExpired,
  studioTakeFileName,
  studioTakeStartError,
  uploadExpired,
  uploadReceivedBytes,
} from './studio-upload.util.js';

const MB = 1024 * 1024;
const PART = STUDIO_UPLOAD_PART_BYTES;

describe('take type and size', () => {
  it('accepts recorder containers and strips codec parameters', () => {
    expect(normalizeTakeMime('video/webm;codecs=vp9,opus')).toBe('video/webm');
    expect(normalizeTakeMime('VIDEO/MP4')).toBe('video/mp4');
    expect(normalizeTakeMime('video/quicktime')).toBe('video/quicktime');
    expect(normalizeTakeMime('video/m4v')).toBe('video/x-m4v');
    expect(normalizeTakeMime('video/x-matroska;codecs=avc1')).toBe(
      'video/x-matroska',
    );
  });

  it('refuses anything that is not a take video', () => {
    expect(normalizeTakeMime('image/png')).toBeNull();
    expect(normalizeTakeMime('application/octet-stream')).toBeNull();
    expect(normalizeTakeMime(undefined)).toBeNull();
  });

  it('explains why an upload cannot start', () => {
    expect(
      studioTakeStartError({ mimeType: 'video/webm', totalBytes: 50 * MB }),
    ).toBeNull();
    expect(
      studioTakeStartError({ mimeType: 'audio/mpeg', totalBytes: 50 * MB }),
    ).toMatch(/not supported/);
    expect(
      studioTakeStartError({ mimeType: 'video/mp4', totalBytes: 0 }),
    ).toMatch(/totalBytes/);
    expect(
      studioTakeStartError({ mimeType: 'video/mp4', totalBytes: 'abc' }),
    ).toMatch(/totalBytes/);
    expect(
      studioTakeStartError({
        mimeType: 'video/mp4',
        totalBytes: STUDIO_MAX_TAKE_BYTES + 1,
      }),
    ).toMatch(/400 MB/);
    expect(
      studioTakeStartError({
        mimeType: 'video/mp4',
        totalBytes: STUDIO_MAX_TAKE_BYTES,
      }),
    ).toBeNull();
  });

  it('names the stored file by take number and container', () => {
    expect(studioTakeFileName(2, 'video/webm;codecs=vp8', 'ab12-cd34')).toBe(
      'take-2-ab12-cd34.webm',
    );
    expect(studioTakeFileName(1, 'video/quicktime', '../x')).toBe(
      'take-1-x.mov',
    );
  });

  it('normalises the device and the recorder checks', () => {
    expect(normalizeTakeDevice('ios')).toBe('ios');
    expect(normalizeTakeDevice('desktop')).toBe('web');
    expect(sanitizeTakeChecks({ lightOk: true, noiseDb: -48 })).toEqual({
      lightOk: true,
      noiseDb: -48,
    });
    expect(sanitizeTakeChecks('x')).toEqual({});
    expect(sanitizeTakeChecks([1, 2])).toEqual({});
    expect(sanitizeTakeChecks({ blob: 'x'.repeat(5000) })).toEqual({});
  });
});

describe('take slots', () => {
  it('never allows more takes than the product limit', () => {
    expect(effectiveMaxTakes(2)).toBe(2);
    expect(effectiveMaxTakes(9)).toBe(3);
    expect(effectiveMaxTakes(undefined, 1)).toBe(1);
    expect(effectiveMaxTakes(undefined, null)).toBe(3);
    expect(effectiveMaxTakes(0, 2)).toBe(2);
    expect(effectiveMaxTakes('2')).toBe(2);
  });

  it('gives the lowest free take number', () => {
    expect(nextTakeNumber([], 3)).toBe(1);
    expect(nextTakeNumber([1, 3], 3)).toBe(2);
    expect(nextTakeNumber([1, 2, 3], 3)).toBeNull();
    expect(nextTakeNumber([1, 2], 2)).toBeNull();
  });

  it('blocks recording while the queue works and moves the project to recorded after', () => {
    expect(projectAcceptsTakes('ready_to_record')).toBe(true);
    expect(projectAcceptsTakes('processing')).toBe(false);
    expect(projectAcceptsTakes('rendering')).toBe(false);
    expect(projectStatusAfterTake('ready_to_record')).toBe('recorded');
    expect(projectStatusAfterTake('editing')).toBe('recorded');
    expect(projectStatusAfterTake('rendered')).toBeNull();
    expect(projectStatusAfterTake('posted')).toBeNull();
  });
});

describe('parts', () => {
  const total = 2 * PART + 5;

  it('counts parts and sizes the last one', () => {
    expect(expectedPartCount(1)).toBe(1);
    expect(expectedPartCount(PART)).toBe(1);
    expect(expectedPartCount(PART + 1)).toBe(2);
    expect(expectedPartCount(total)).toBe(3);
    expect(expectedPartSize(1, total)).toBe(PART);
    expect(expectedPartSize(3, total)).toBe(5);
    expect(expectedPartSize(2, 2 * PART)).toBe(PART);
  });

  it('accepts only parts that fit the upload', () => {
    expect(studioPartError(1, PART, total)).toBeNull();
    expect(studioPartError(3, 5, total)).toBeNull();
    expect(studioPartError(0, PART, total)).toMatch(/between 1 and 3/);
    expect(studioPartError(4, PART, total)).toMatch(/between 1 and 3/);
    expect(studioPartError(1.5, PART, total)).toMatch(/between/);
    expect(studioPartError(2, PART - 1, total)).toMatch(/must be/);
    expect(studioPartError(3, PART, total)).toMatch(/must be 5 bytes/);
  });

  it('replaces a part that is sent again and keeps the order', () => {
    let parts = mergeUploadPart([], { n: 2, etag: 'b', size: PART });
    parts = mergeUploadPart(parts, { n: 1, etag: 'a', size: PART });
    parts = mergeUploadPart(parts, { n: 2, etag: 'b2', size: PART });
    expect(parts).toEqual([
      { n: 1, etag: 'a', size: PART },
      { n: 2, etag: 'b2', size: PART },
    ]);
    expect(uploadReceivedBytes(parts)).toBe(2 * PART);
    expect(missingUploadParts(parts, total)).toEqual([3]);
    expect(
      missingUploadParts(
        mergeUploadPart(parts, { n: 3, etag: 'c', size: 5 }),
        total,
      ),
    ).toEqual([]);
  });

  it('cleans stored parts', () => {
    expect(
      normalizeUploadParts([
        { n: 2, etag: 'b', size: 10 },
        { n: 1, etag: 'a', size: 10 },
        { n: 2, etag: 'b2', size: 12 },
        { n: 'x', etag: 'c', size: 1 },
        { n: 3, etag: '', size: 1 },
        null,
      ]),
    ).toEqual([
      { n: 1, etag: 'a', size: 10 },
      { n: 2, etag: 'b2', size: 12 },
    ]);
    expect(normalizeUploadParts('nope')).toEqual([]);
  });

  it('knows when an upload has expired', () => {
    const now = new Date('2026-11-11T10:00:00Z');
    expect(uploadExpired(new Date('2026-11-11T09:59:59Z'), now)).toBe(true);
    expect(uploadExpired(new Date('2026-11-11T10:00:01Z'), now)).toBe(false);
  });

  it('checks ids before they reach the database', () => {
    expect(isUuid('3f2b8c1e-9a4d-4c1b-8f6e-2d7a1b9c0e5f')).toBe(true);
    expect(isUuid('not-an-id')).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});

describe('cleanup rules', () => {
  const now = new Date('2026-11-11T00:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 3600 * 1000);
  const base = {
    fileCreatedAt: daysAgo(40),
    projectUpdatedAt: daysAgo(40),
    projectDeletedAt: null,
    projectStatus: 'rendered',
    keepDays: 30,
    now,
  };

  it('clamps the keep-days setting', () => {
    expect(clampKeepRawTakesDays(undefined)).toBe(30);
    expect(clampKeepRawTakesDays('abc')).toBe(30);
    expect(clampKeepRawTakesDays(0)).toBe(1);
    expect(clampKeepRawTakesDays(7.9)).toBe(7);
    expect(clampKeepRawTakesDays(9999)).toBe(365);
  });

  it('deletes only private studio footage of the same org', () => {
    expect(isStudioKeyOfOrg('studio/org1/p1/takes/take-1.webm', 'org1')).toBe(
      true,
    );
    expect(isStudioKeyOfOrg('studio/org2/p1/takes/take-1.webm', 'org1')).toBe(
      false,
    );
    expect(isStudioKeyOfOrg('products/org1/marketing/final.mp4', 'org1')).toBe(
      false,
    );
    expect(isStudioKeyOfOrg('studio/org1/../org2/x.webm', 'org1')).toBe(false);
    expect(isStudioKeyOfOrg(null, 'org1')).toBe(false);
  });

  it('expires raw files after the keep-days when the project is idle too', () => {
    expect(studioRawFilesExpired(base)).toBe(true);
    expect(studioRawFilesExpired({ ...base, fileCreatedAt: daysAgo(10) })).toBe(
      false,
    );
    expect(
      studioRawFilesExpired({ ...base, projectUpdatedAt: daysAgo(2) }),
    ).toBe(false);
    expect(studioRawFilesExpired({ ...base, keepDays: 60 })).toBe(false);
  });

  it('never touches a project the queue is working on', () => {
    expect(
      studioRawFilesExpired({ ...base, projectStatus: 'processing' }),
    ).toBe(false);
    expect(studioRawFilesExpired({ ...base, projectStatus: 'rendering' })).toBe(
      false,
    );
  });

  it('removes files of a deleted project after one day', () => {
    const fresh = {
      ...base,
      fileCreatedAt: daysAgo(3),
      projectUpdatedAt: daysAgo(2),
    };
    expect(
      studioRawFilesExpired({ ...fresh, projectDeletedAt: daysAgo(2) }),
    ).toBe(true);
    expect(
      studioRawFilesExpired({ ...fresh, projectDeletedAt: daysAgo(0.5) }),
    ).toBe(false);
  });
});
