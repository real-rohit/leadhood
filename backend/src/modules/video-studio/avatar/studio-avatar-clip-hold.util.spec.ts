import { avatarClipEstimateSeconds, spokenLines, trimScriptForTest } from './studio-avatar-clip.util.js';
import { narrationText, stripSpeechTags } from '../tts/tts.util.js';
import { cleanSpokenLine } from '../studio-script.util.js';

describe('pasted pause tags (Market Simplified, 2026-11-23)', () => {
  const script = {
    lines: [
      { id: 'l1', estSeconds: 3, text: 'आपके शेयर्स और पैसा कितना सेफ़ है?' },
      { id: 'l2', estSeconds: 3, text: '<break time=0.7s/> जब भी कोई नया इन्वेस्टर मुझसे जुड़ता है,' },
      { id: 'l3', estSeconds: 1, text: '<break time="0.5s"/>' },
    ],
  };

  it('never reaches the voice or the scene lines', () => {
    expect(narrationText(script)).toBe('आपके शेयर्स और पैसा कितना सेफ़ है? जब भी कोई नया इन्वेस्टर मुझसे जुड़ता है,');
    expect(spokenLines(script)).toHaveLength(2);
    expect(trimScriptForTest(script, 5)?.lines?.[1]?.text).not.toContain('break');
  });

  it('is dropped when a line is cleaned, quoted or not', () => {
    expect(cleanSpokenLine('<break time="0.7s"/> Hello there')).toBe('Hello there');
    expect(stripSpeechTags('<speak>Hi <emphasis level="strong">you</emphasis></speak>')).toBe('Hi you');
    expect(stripSpeechTags('5 < 6 and 7 > 3')).toBe('5 < 6 and 7 > 3');
  });
});

describe('avatarClipEstimateSeconds', () => {
  it('holds credits for the test length, not a minute', () => {
    expect(avatarClipEstimateSeconds({ lines: [{ text: 'a b c' }] }, 5)).toBe(5);
    expect(avatarClipEstimateSeconds({ lines: [{ text: 'a b c' }] }, 10)).toBe(10);
  });

  it('holds the script length (+20%) for the full clip, between 5 s and 3 min', () => {
    const words = Array.from({ length: 130 }, () => 'word').join(' ');
    expect(avatarClipEstimateSeconds({ lines: [{ text: words }] }, null)).toBe(60);
    expect(avatarClipEstimateSeconds({ lines: [{ text: 'hi' }] }, null)).toBe(5);
    expect(avatarClipEstimateSeconds({ lines: [{ text: `${words} ${words} ${words} ${words}` }] }, null)).toBe(180);
  });
});
