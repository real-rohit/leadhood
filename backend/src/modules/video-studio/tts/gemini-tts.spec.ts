import {
  GEMINI_TTS_VOICES,
  estimateWordTimings,
  geminiSpeechBody,
  geminiSpeechPrompt,
  geminiTtsCostUsd,
  parseGeminiSpeech,
  pcmRateOf,
} from './gemini-tts.provider.js';
import { estimateTtsUsd, ttsModels } from './tts-price-table.js';
import { isTtsProviderId, STUDIO_TTS_PROVIDER_ORDER } from './tts.registry.js';

describe('Gemini voice (TTS)', () => {
  it('is a provider, listed first as the cheaper voice', () => {
    expect(isTtsProviderId('gemini')).toBe(true);
    expect(STUDIO_TTS_PROVIDER_ORDER[0]).toBe('gemini');
    expect(ttsModels('gemini').map((m) => m.id)).toEqual([
      'gemini-2.5-flash-preview-tts',
      'gemini-2.5-pro-preview-tts',
    ]);
    // Cheaper than ElevenLabs per character.
    expect(estimateTtsUsd('gemini', 'gemini-2.5-flash-preview-tts', 1000)).toBeLessThan(
      estimateTtsUsd('elevenlabs', 'eleven_multilingual_v2', 1000),
    );
    expect(GEMINI_TTS_VOICES.length).toBe(30);
  });

  it('builds the request with the voice and an AUDIO response', () => {
    const body = geminiSpeechBody({ text: 'नमस्ते', voiceId: 'Kore', model: 'm', language: 'hi', speed: 1.1 });
    expect(body.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Kore');
    expect(body.contents[0].parts[0].text).toMatch(/Hindi.*brisk pace:\nनमस्ते$/s);
    expect(geminiSpeechPrompt({ text: 'Hi', speed: 0.8 })).toMatch(/slowly/);
  });

  it('reads the audio and its rate, and refuses an empty answer', () => {
    const pcm = Buffer.alloc(48000);
    const r = parseGeminiSpeech({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } }] });
    expect(r.pcm.length).toBe(48000);
    expect(pcmRateOf(r.mime)).toBe(24000);
    expect(() => parseGeminiSpeech({ candidates: [{ finishReason: 'SAFETY' }] })).toThrow(/SAFETY/);
  });

  it('shares the time out over the words, Hindi too', () => {
    const w = estimateWordTimings('यह स्टूडियो वीडियो बनाता है।', 4000);
    expect(w).toHaveLength(5);
    expect(w[0].startMs).toBe(0);
    expect(w[w.length - 1].endMs).toBe(4000);
    for (let i = 1; i < w.length; i++) expect(w[i].startMs).toBe(w[i - 1].endMs);
  });
});

describe('Gemini voice cost from the real tokens', () => {
  it('Flash: $0.50 / 1M text in, $10 / 1M audio out; Pro twice that; nothing without counts', () => {
    const usage = { promptTokenCount: 200, candidatesTokenCount: 2000 };
    expect(geminiTtsCostUsd('gemini-2.5-flash-preview-tts', usage)).toBeCloseTo((200 * 0.5 + 2000 * 10) / 1e6, 8);
    expect(geminiTtsCostUsd('gemini-2.5-pro-preview-tts', usage)).toBeCloseTo((200 * 1 + 2000 * 20) / 1e6, 8);
    expect(geminiTtsCostUsd('gemini-2.5-flash-preview-tts', undefined)).toBe(0);
    expect(geminiTtsCostUsd('gemini-2.5-flash-preview-tts', {})).toBe(0);
  });
});
