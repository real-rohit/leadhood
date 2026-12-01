/**
 * Unit tests for the Video Studio recorder logic (no browser, no server):
 * `npx playwright test tests/video-recorder.unit.spec.ts`
 */
import { expect, test } from '@playwright/test';
import {
  addLineMark,
  canRecordMore,
  ChunkUploadError,
  clampMaxTakes,
  easeToward,
  extensionFor,
  followVoice,
  framingHints,
  lineAt,
  meanLuma,
  noiseFloorDb,
  pickMimeType,
  planChunks,
  prepareScript,
  rmsDb,
  scrollStep,
  splitSpoken,
  takesReducer,
  uploadInChunks,
  wordsMatch,
} from '../src/components/video-studio/recorder/logic';
import { createMockUpload } from '../src/components/video-studio/recorder/mockUpload';
import type { RecordedTake, UploadChunkMeta } from '../src/components/video-studio/recorder/types';

const SCRIPT = [
  'Looking for marble that stays bright?',
  { id: 'intro', text: 'I am Ravi, and today I will show you three slabs.' },
  { id: 'cta', text: 'Send us a WhatsApp message today.', cue: 'Point down' },
  '   ',
];

test.describe('script', () => {
  test('lines get ids, empty lines are dropped, words are normalised', () => {
    const s = prepareScript(SCRIPT);
    expect(s.lines.map((l) => l.id)).toEqual(['line-1', 'intro', 'cta']);
    expect(s.lines[2].cue).toBe('Point down');
    expect(s.words.slice(0, 6)).toEqual(['looking', 'for', 'marble', 'that', 'stays', 'bright']);
    expect(s.lines[1].firstWord).toBe(6);
    expect(s.wordLine[6]).toBe(1);
  });

  test('Devanagari words survive normalising', () => {
    expect(splitSpoken('नमस्ते, आप कैसे हैं?')).toEqual(['नमस्ते', 'आप', 'कैसे', 'हैं']);
  });

  test('lineAt maps a word position to a line and progress', () => {
    const s = prepareScript(SCRIPT);
    expect(lineAt(s, 0)).toEqual({ line: 0, frac: 0 });
    expect(lineAt(s, 3).line).toBe(0);
    expect(lineAt(s, 3).frac).toBeCloseTo(0.5);
    expect(lineAt(s, 6)).toEqual({ line: 1, frac: 0 });
    expect(lineAt(s, 999).line).toBe(2);
    expect(lineAt(prepareScript([]), 5)).toEqual({ line: 0, frac: 0 });
  });
});

test.describe('teleprompter scrolling', () => {
  test('fixed speed: 120 wpm moves 2 words a second, never past the end', () => {
    expect(scrollStep(0, 120, 1000, 100)).toBeCloseTo(2);
    expect(scrollStep(99.5, 120, 1000, 100)).toBe(100);
    expect(scrollStep(5, 120, 0, 100)).toBe(5);
  });

  test('easing gets close and then lands exactly', () => {
    let p = 0;
    for (let i = 0; i < 200; i++) p = easeToward(p, 10, 16);
    expect(p).toBe(10);
    expect(easeToward(0, 10, 180)).toBeCloseTo(5);
  });
});

test.describe('voice follow', () => {
  const s = prepareScript(SCRIPT);

  test('fuzzy word match', () => {
    expect(wordsMatch('marble', 'marble')).toBe(true);
    expect(wordsMatch('showing', 'show')).toBe(true);
    expect(wordsMatch('show', 'shoe')).toBe(false);
    expect(wordsMatch('whatsap', 'whatsapp')).toBe(true);
    expect(wordsMatch('slab', 'slabs')).toBe(true);
    expect(wordsMatch('a', 'i')).toBe(false);
  });

  test('moves to the word after what was said', () => {
    expect(followVoice(s.words, 0, ['looking', 'for', 'marble'])).toBe(3);
    expect(followVoice(s.words, 3, ['marble', 'that', 'stays', 'bright'])).toBe(6);
  });

  test('jumps ahead when the speaker skipped words', () => {
    // At word 0, speaker already says the start of line 2.
    expect(followVoice(s.words, 0, ['i', 'am', 'ravi', 'and'])).toBe(10);
  });

  test('a single common word does not jump far', () => {
    expect(followVoice(s.words, 0, ['today'])).toBe(0);
    expect(followVoice(s.words, 6, ['i'])).toBe(7);
  });

  test('never goes backward, ignores noise', () => {
    expect(followVoice(s.words, 12, ['looking', 'for'])).toBe(12);
    expect(followVoice(s.words, 4, ['banana', 'helicopter'])).toBe(4);
    expect(followVoice(s.words, 4, [])).toBe(4);
  });
});

test.describe('line marks', () => {
  test('one mark per line change, manual marks always added', () => {
    let marks = addLineMark([], 0, 'a', 0, 'start');
    marks = addLineMark(marks, 0, 'a', 500, 'scroll');
    marks = addLineMark(marks, 1, 'b', 1200.4, 'voice');
    marks = addLineMark(marks, 1, 'b', 1500, 'manual');
    expect(marks).toEqual([
      { lineIndex: 0, lineId: 'a', atMs: 0, source: 'start' },
      { lineIndex: 1, lineId: 'b', atMs: 1200, source: 'voice' },
      { lineIndex: 1, lineId: 'b', atMs: 1500, source: 'manual' },
    ]);
  });
});

test.describe('recording format', () => {
  test('prefers mp4 / h264, then webm', () => {
    expect(pickMimeType((t) => t.startsWith('video/mp4'))).toBe('video/mp4;codecs=avc1.42E01E,mp4a.40.2');
    expect(pickMimeType((t) => t === 'video/webm;codecs=vp9,opus' || t === 'video/webm')).toBe('video/webm;codecs=vp9,opus');
    expect(pickMimeType(() => false)).toBe('');
    expect(pickMimeType(undefined)).toBe('');
    expect(
      pickMimeType((t) => {
        if (t.includes('avc1.42E01E')) throw new Error('bad codec string');
        return t === 'video/mp4';
      }),
    ).toBe('video/mp4');
    expect(extensionFor('video/mp4;codecs=avc1')).toBe('mp4');
    expect(extensionFor('video/webm')).toBe('webm');
  });
});

test.describe('framing hints', () => {
  const centred = { x: 0.4, y: 0.2, w: 0.2, h: 0.3, eyeY: 0.33 };

  test('a centred face in good light and quiet room is good', () => {
    expect(framingHints({ face: centred, brightness: 0.5, noiseFloorDb: -60, peakDb: -20 })).toEqual(['good']);
  });

  test('directions are the speaker’s own (preview is mirrored)', () => {
    expect(framingHints({ face: { ...centred, x: 0.05 } })).toContain('moveLeft');
    expect(framingHints({ face: { ...centred, x: 0.7 } })).toContain('moveRight');
  });

  test('distance, eye line, light, sound', () => {
    expect(framingHints({ face: { ...centred, h: 0.1 } })).toContain('comeCloser');
    expect(framingHints({ face: { ...centred, h: 0.7, y: 0 } })).toContain('moveBack');
    expect(framingHints({ face: { ...centred, eyeY: 0.6 } })).toContain('eyesLow');
    expect(framingHints({ face: { ...centred, eyeY: 0.1 } })).toContain('eyesHigh');
    expect(framingHints({ face: undefined, brightness: 0.1 })).toEqual(['tooDark']);
    expect(framingHints({ face: undefined, brightness: 0.95 })).toEqual(['tooBright']);
    expect(framingHints({ face: undefined, noiseFloorDb: -30, peakDb: -10 })).toEqual(['tooNoisy']);
    expect(framingHints({ face: undefined, noiseFloorDb: -90, peakDb: -80 })).toEqual(['micSilent']);
    expect(framingHints({ face: null })).toEqual(['noFace']);
  });

  test('luma, rms and noise floor', () => {
    expect(meanLuma([255, 255, 255, 255, 0, 0, 0, 255])).toBeCloseTo(0.5);
    expect(rmsDb(new Float32Array(64))).toBe(-100);
    expect(rmsDb(new Float32Array(64).fill(1))).toBeCloseTo(0);
    expect(rmsDb(new Float32Array(64).fill(0.1))).toBeCloseTo(-20);
    expect(noiseFloorDb([-20, -60, -22, -58, -21, -59, -20, -20, -20, -20])).toBe(-59);
    expect(noiseFloorDb([])).toBe(-100);
  });
});

test.describe('takes', () => {
  const take = (id: string, number: number, state: RecordedTake['state'] = 'review'): RecordedTake => ({
    id,
    number,
    blob: new Blob(['x']),
    url: `blob:${id}`,
    mimeType: 'video/webm',
    durationMs: 1000,
    marks: [],
    createdAt: 0,
    state,
  });

  test('max takes is 1..3', () => {
    expect(clampMaxTakes(undefined)).toBe(3);
    expect(clampMaxTakes(9)).toBe(3);
    expect(clampMaxTakes(0)).toBe(1);
    expect(clampMaxTakes(2)).toBe(2);
  });

  test('keep, redo renumbers, limit and review block recording', () => {
    let list: RecordedTake[] = [];
    list = takesReducer(list, { type: 'add', take: take('a', 1) });
    expect(canRecordMore(list, 3)).toBe(false); // review first
    list = takesReducer(list, { type: 'keep', id: 'a' });
    expect(canRecordMore(list, 3)).toBe(true);
    list = takesReducer(list, { type: 'add', take: take('b', 2) });
    list = takesReducer(list, { type: 'keep', id: 'b' });
    list = takesReducer(list, { type: 'add', take: take('c', 3) });
    list = takesReducer(list, { type: 'keep', id: 'c' });
    expect(canRecordMore(list, 3)).toBe(false); // all three used
    list = takesReducer(list, { type: 'remove', id: 'a' });
    expect(list.map((t) => [t.id, t.number])).toEqual([
      ['b', 1],
      ['c', 2],
    ]);
    expect(canRecordMore(list, 3)).toBe(true);
    list = takesReducer(list, { type: 'add', take: take('d', 3) });
    list = takesReducer(list, { type: 'redo', id: 'd' });
    expect(list.map((t) => t.id)).toEqual(['b', 'c']);
  });
});

test.describe('chunked, resumable upload', () => {
  const blob = new Blob([new Uint8Array(1000).map((_, i) => i % 256)], { type: 'video/webm' });
  const meta = { takeId: 't1', takeNumber: 1, mimeType: 'video/webm', fileName: 'take-1.webm', durationMs: 5000, marks: [] };
  const noSleep = async () => undefined;

  test('plans chunks', () => {
    expect(planChunks(1000, 300)).toEqual([
      { index: 0, start: 0, end: 300 },
      { index: 1, start: 300, end: 600 },
      { index: 2, start: 600, end: 900 },
      { index: 3, start: 900, end: 1000 },
    ]);
    expect(planChunks(0, 300)).toEqual([{ index: 0, start: 0, end: 0 }]);
  });

  test('sends every chunk in order with the upload id and progress', async () => {
    const calls: Array<Omit<UploadChunkMeta, 'signal'> & { size: number }> = [];
    const progress: number[] = [];
    const res = await uploadInChunks({
      blob,
      chunkSize: 300,
      meta,
      signal: new AbortController().signal,
      sleep: noSleep,
      onProgress: (p) => progress.push(p.uploadedBytes),
      uploadTake: async (chunk, m) => {
        const { signal: _s, ...rest } = m;
        void _s;
        calls.push({ ...rest, size: chunk.size });
        return m.isLast ? { uploadId: 'u1', assetId: 'a1' } : { uploadId: 'u1' };
      },
    });
    expect(calls.map((c) => [c.chunkIndex, c.offset, c.size, c.isLast, c.uploadId])).toEqual([
      [0, 0, 300, false, null],
      [1, 300, 300, false, 'u1'],
      [2, 600, 300, false, 'u1'],
      [3, 900, 100, true, 'u1'],
    ]);
    expect(calls[0].chunkCount).toBe(4);
    expect(calls[0].totalBytes).toBe(1000);
    expect(progress).toEqual([0, 300, 600, 900, 1000]);
    expect(res).toEqual({ doneChunks: 4, uploadedBytes: 1000, uploadId: 'u1', result: { uploadId: 'u1', assetId: 'a1' } });
  });

  test('retries a chunk, then fails with progress, then resumes from that chunk', async () => {
    const mock = createMockUpload({ minMs: 0, msPerMb: 0, failChunks: [2] });
    let err: unknown;
    try {
      await uploadInChunks({ blob, chunkSize: 300, meta, signal: new AbortController().signal, sleep: noSleep, retries: 2, uploadTake: mock.uploadTake });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ChunkUploadError);
    const at = (err as ChunkUploadError).progress;
    expect(at.doneChunks).toBe(2);
    expect(at.uploadedBytes).toBe(600);
    expect(at.uploadId).toBeTruthy();

    mock.heal();
    const done = await uploadInChunks({
      blob,
      chunkSize: 300,
      meta,
      signal: new AbortController().signal,
      sleep: noSleep,
      uploadTake: mock.uploadTake,
      startAt: { doneChunks: at.doneChunks, uploadId: at.uploadId },
    });
    expect(done.doneChunks).toBe(4);
    expect(done.uploadId).toBe(at.uploadId);
    expect(done.result?.assetId).toBe(`mock-asset-${at.uploadId}`);
    const got = mock.received.get(at.uploadId!)!;
    expect(got.map((c) => c.chunkIndex)).toEqual([0, 1, 2, 3]);
    expect(got.reduce((n, c) => n + c.size, 0)).toBe(1000);
  });

  test('a transient failure is retried with backoff', async () => {
    let fails = 1;
    const waits: number[] = [];
    const res = await uploadInChunks({
      blob,
      chunkSize: 600,
      meta,
      signal: new AbortController().signal,
      sleep: async (ms) => {
        waits.push(ms);
      },
      uploadTake: async () => {
        if (fails-- > 0) throw new Error('flaky');
        return { uploadId: 'x' };
      },
    });
    expect(res.doneChunks).toBe(2);
    expect(waits).toEqual([1000]);
  });

  test('abort stops the upload', async () => {
    const ctrl = new AbortController();
    const p = uploadInChunks({
      blob,
      chunkSize: 300,
      meta,
      signal: ctrl.signal,
      uploadTake: async (_c, m) => {
        if (m.chunkIndex === 1) ctrl.abort();
        return { uploadId: 'u' };
      },
    });
    await expect(p).rejects.toThrow('Upload stopped');
  });
});
