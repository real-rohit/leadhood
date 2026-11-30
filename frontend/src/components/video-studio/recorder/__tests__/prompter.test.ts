/**
 * Teleprompter rules: when the text scrolls at the set speed while voice-follow is on, where
 * voice-follow searches from, and the starting settings on a phone.
 * Run: npm run test:recorder   (node:test through tsx)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHONE_MAX_FONT_PX,
  VOICE_QUIET_MS,
  followVoice,
  initialPrompterSettings,
  prepareScript,
  prompterAutoScrolls,
  voiceSearchFrom,
} from '../logic';
import type { PrompterSettings } from '../types';

const DEFAULTS: PrompterSettings = {
  wpm: 140,
  fontSize: 32,
  mirror: false,
  highlight: true,
  voiceFollow: true,
  placement: 'overlay',
  countdown: true,
  guide: true,
};

test('no take running: the text never moves by itself', () => {
  assert.equal(prompterAutoScrolls({ running: false, voiceListening: false, msSinceVoice: 99_999 }), false);
  assert.equal(prompterAutoScrolls({ running: false, voiceListening: true, msSinceVoice: 99_999 }), false);
});

test('voice-follow off, unsupported or failed: the text scrolls at the set speed', () => {
  assert.equal(prompterAutoScrolls({ running: true, voiceListening: false, msSinceVoice: 0 }), true);
});

test('voice heard recently: the voice drives the text', () => {
  assert.equal(prompterAutoScrolls({ running: true, voiceListening: true, msSinceVoice: 500 }), false);
  assert.equal(prompterAutoScrolls({ running: true, voiceListening: true, msSinceVoice: VOICE_QUIET_MS - 1 }), false);
});

test('a recognizer that "listens" but hears nothing no longer freezes the teleprompter', () => {
  assert.equal(prompterAutoScrolls({ running: true, voiceListening: true, msSinceVoice: VOICE_QUIET_MS }), true);
  assert.equal(prompterAutoScrolls({ running: true, voiceListening: true, msSinceVoice: 60_000 }), true);
  assert.equal(prompterAutoScrolls({ running: true, voiceListening: true, msSinceVoice: 2000, quietMs: 1000 }), true);
});

test('voice search starts at the text while the voice drives it', () => {
  assert.equal(voiceSearchFrom(10, 12, false), 12);
  assert.equal(voiceSearchFrom(0, -3, false), 0);
});

test('while scrolling at the set speed the search starts behind the text, not before the last match', () => {
  assert.equal(voiceSearchFrom(5, 60, true), 40);
  assert.equal(voiceSearchFrom(50, 60, true), 50);
  assert.equal(voiceSearchFrom(0, 8, true), 0);
  // Never ahead of the text.
  assert.equal(voiceSearchFrom(70, 60, true), 60);
});

test('the speaker can pull the text back after it scrolled ahead of them', () => {
  const script = prepareScript([
    'one two three four five six seven eight nine ten',
    'eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
    'alpha bravo charlie delta echo foxtrot golf hotel india juliet',
  ]);
  // The text scrolled to word 25 while the speaker is only at "thirteen fourteen" (word 13-14).
  const target = 25;
  const from = voiceSearchFrom(0, target, true);
  const next = followVoice(script.words, from, ['twelve', 'thirteen', 'fourteen']);
  assert.equal(next, 14);
  assert.ok(next < target);
});

test('saved settings win over the defaults; unset ones keep the defaults', () => {
  const s = initialPrompterSettings(DEFAULTS, { wpm: 140, fontSize: 36, voiceFollow: true, countdown: true, mirror: undefined }, 1440);
  assert.equal(s.fontSize, 36);
  assert.equal(s.mirror, false);
  assert.equal(s.voiceFollow, true);
});

test('on a phone the saved text size is capped so a line holds more than a word or two', () => {
  const s = initialPrompterSettings(DEFAULTS, { fontSize: 36 }, 390);
  assert.equal(s.fontSize, PHONE_MAX_FONT_PX);
  assert.equal(initialPrompterSettings(DEFAULTS, { fontSize: 20 }, 390).fontSize, 20);
});

test('a broken saved speed or size falls back to the default', () => {
  const s = initialPrompterSettings(DEFAULTS, { wpm: Number.NaN, fontSize: 0 }, 1200);
  assert.equal(s.wpm, 140);
  assert.equal(s.fontSize, 32);
});
