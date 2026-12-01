import {
  inferAudioMimeType,
  probeAmrDurationSeconds,
  probeAudioDurationSeconds,
  probeWavDurationSeconds,
  sanitizeAudioDurationSeconds,
} from './audio-duration.util.js';

function silentWav(seconds: number, sampleRate = 8000): Buffer {
  const numSamples = seconds * sampleRate;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

function amrNb(frames: number): Buffer {
  const header = Buffer.from('#!AMR\n');
  const body = Buffer.alloc(frames * 32);
  for (let i = 0; i < frames; i++) {
    body[i * 32] = 7 << 3; // FT=7 → 12.2 kbps, 32-byte frames
  }
  return Buffer.concat([header, body]);
}

describe('audio-duration.util', () => {
  it('sanitizes invalid and huge values', () => {
    expect(sanitizeAudioDurationSeconds(null)).toBeNull();
    expect(sanitizeAudioDurationSeconds(0)).toBeNull();
    expect(sanitizeAudioDurationSeconds(-3)).toBeNull();
    expect(sanitizeAudioDurationSeconds(NaN)).toBeNull();
    expect(sanitizeAudioDurationSeconds(7 * 60 * 60)).toBeNull();
    expect(sanitizeAudioDurationSeconds(12.4)).toBe(12);
    expect(sanitizeAudioDurationSeconds(0.4)).toBe(1);
  });

  it('infers mime from filename when header mime is missing', () => {
    expect(inferAudioMimeType(null, 'call_9812516907_20260912_101010.m4a')).toBe(
      'audio/mp4',
    );
    expect(inferAudioMimeType('', 'recording.amr')).toBe('audio/amr');
    expect(inferAudioMimeType('audio/mpeg; charset=binary', 'x.m4a')).toBe(
      'audio/mpeg',
    );
  });

  it('counts AMR-NB 20ms frames', () => {
    expect(probeAmrDurationSeconds(amrNb(50))).toBe(1);
    expect(probeAmrDurationSeconds(amrNb(150))).toBe(3);
    expect(probeAmrDurationSeconds(Buffer.from('not-amr'))).toBeNull();
  });

  it('reads duration from a WAV header', () => {
    expect(probeWavDurationSeconds(silentWav(2))).toBe(2);
    expect(probeWavDurationSeconds(Buffer.from('not-wav'))).toBeNull();
  });

  it('probes WAV duration from the file, not caller timestamps', async () => {
    const duration = await probeAudioDurationSeconds(silentWav(2), {
      mimeType: 'audio/wav',
      fileName: 'call.wav',
    });
    expect(duration).toBe(2);
  });

  it('probes AMR via magic bytes even when mime is wrong', async () => {
    const duration = await probeAudioDurationSeconds(amrNb(100), {
      mimeType: 'application/octet-stream',
      fileName: 'call_unknown.bin',
    });
    expect(duration).toBe(2);
  });
});
