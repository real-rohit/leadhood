import {
  NARRATION_FAILED,
  NARRATION_FAILED_BUSY,
  NARRATION_FAILED_KEY,
  narrationFailureMessage,
} from './studio-narrate.service';
import { readableError, stepFailedMessage, StudioPipelineError } from './video-studio.processor';
import { GEMINI_TTS_ATTEMPTS, geminiTtsRetryableStatus } from './tts/gemini-tts.provider';

describe('Studio errors a person can act on', () => {
  it('names the voice problem instead of "something went wrong"', () => {
    expect(narrationFailureMessage(new Error('Gemini voice failed (503): overloaded'))).toBe(NARRATION_FAILED_BUSY);
    expect(narrationFailureMessage(new Error('Gemini voice failed (429): quota'))).toBe(NARRATION_FAILED_BUSY);
    expect(narrationFailureMessage(new Error('The operation was aborted due to timeout'))).toBe(NARRATION_FAILED_BUSY);
    expect(narrationFailureMessage(new Error('A Gemini API key is needed for this voice (Settings → AI).'))).toBe(
      NARRATION_FAILED_KEY,
    );
    expect(narrationFailureMessage(new Error('Gemini did not return audio (OTHER). Try again.'))).toBe(NARRATION_FAILED);
  });

  it('an unexpected failure names the step it stopped at', () => {
    expect(readableError(new Error('boom'), stepFailedMessage('narrate'))).toMatch(/AI voice/);
    expect(readableError(new Error('boom'), stepFailedMessage('transcribe'))).toMatch(/recording/);
    expect(readableError(new Error('boom'), stepFailedMessage(null))).toMatch(/Something went wrong/);
    expect(readableError(new StudioPipelineError('Write the script first.'), stepFailedMessage('broll'))).toBe(
      'Write the script first.',
    );
  });

  it('retries Gemini voice only on busy / server errors', () => {
    expect(GEMINI_TTS_ATTEMPTS).toBeGreaterThanOrEqual(3);
    expect(geminiTtsRetryableStatus(429)).toBe(true);
    expect(geminiTtsRetryableStatus(500)).toBe(true);
    expect(geminiTtsRetryableStatus(503)).toBe(true);
    expect(geminiTtsRetryableStatus(400)).toBe(false);
    expect(geminiTtsRetryableStatus(403)).toBe(false);
    expect(geminiTtsRetryableStatus(404)).toBe(false);
  });
});

describe('A render the server killed', () => {
  it('is recognised (also through a cause) so the queue can try it again', () => {
    const { isKilledRender } = jest.requireActual('./video-studio.processor');
    expect(isKilledRender(Object.assign(new Error('ffmpeg failed (SIGKILL)'), { killedBySignal: 'SIGKILL' }))).toBe(true);
    expect(isKilledRender(new Error('wrap', { cause: { killedBySignal: 'SIGKILL' } }))).toBe(true);
    expect(isKilledRender(new Error('Video render took too long'))).toBe(false);
    expect(isKilledRender(null)).toBe(false);
  });
});
