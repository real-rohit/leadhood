import { studioIssues, studioIssueLines, takeWrongWay, type StudioIssuesInput } from './studio-issues.util';
import { detectScriptLanguage, languageForScript } from './studio-language.util';
import { parseVolumeDetect } from './studio-transcribe.service';

const hinglish = { lines: [{ text: 'Profit 4 guna karne ke liye jaadu nahi, sirf do din chahiye.' }, { text: 'Aakhiri Saturday ko plan, pehle Saturday ko review kijiye.' }] };
const english = { lines: [{ text: "You don't need magic to grow your profit. Just two days a month." }] };

const base = (over: Partial<StudioIssuesInput['project']> = {}, takes: StudioIssuesInput['takes'] = [], assets: StudioIssuesInput['assets'] = []): StudioIssuesInput => ({
  project: { status: 'ready_to_record', step: null, error: null, aspect: '9:16', language: 'en', script: english, pipeline: 'on_camera', ...over },
  takes,
  assets,
});

describe('script language (bug B2)', () => {
  it('reads Hinglish, Hindi and English scripts', () => {
    expect(detectScriptLanguage(hinglish)).toBe('hinglish');
    expect(detectScriptLanguage({ lines: [{ text: 'मुनाफ़ा 4 गुना करने के लिए जादू नहीं, बस दो दिन चाहिए।' }] })).toBe('hi');
    expect(detectScriptLanguage(english)).toBe('en');
    expect(detectScriptLanguage({ lines: [{ text: 'Hi' }] })).toBeNull();
  });

  it('switches an English project to the Hinglish script, never a Tamil one', () => {
    expect(languageForScript('en', hinglish)).toBe('hinglish');
    expect(languageForScript('hinglish', hinglish)).toBeNull();
    expect(languageForScript('ta', hinglish)).toBeNull();
  });
});

describe('error cards of a project', () => {
  it('a failed take is a card, not "no take" (B1, B4)', () => {
    const issues = studioIssues(base({ status: 'failed', step: 'transcribe', error: 'None of the takes could be read.' }, [
      { id: 't1', takeNumber: 1, status: 'failed', error: 'The words in this take could not be heard this time.', width: 720, height: 1280, device: 'web', checks: {} },
    ]));
    expect(issues.map((i) => i.code)).toEqual(['STT_EMPTY_TRANSCRIPT']);
    expect(issues[0].takeNumber).toBe(1);
    expect(issues[0].detail.sttLogged).toBe(false);
  });

  it('names a language mismatch and a provider error', () => {
    const take = { id: 't1', takeNumber: 1, status: 'failed', width: 720, height: 1280, device: 'web' };
    expect(studioIssues(base({ script: hinglish }, [{ ...take, checks: {} }]))[0].code).toBe('STT_LANG_MISMATCH');
    const stt = { at: '', provider: 'gemini', model: 'gemini-2.5-pro', language: 'en', meanDb: -20, maxDb: -3, words: 0, ok: false, error: 'Gemini word timings failed (404): model is no longer available', ms: 900 };
    expect(studioIssues(base({}, [{ ...take, checks: { stt } }]))[0].code).toBe('STT_PROVIDER_ERROR');
  });

  it('warns about a sideways take in a 9:16 video until it is kept (B6)', () => {
    const take = { id: 't1', takeNumber: 1, status: 'uploaded', width: 1280, height: 720, device: 'web', checks: {} };
    expect(studioIssues(base({}, [take])).map((i) => i.code)).toEqual(['TAKE_LANDSCAPE']);
    expect(studioIssues(base({}, [{ ...take, checks: { keep: ['landscape'] } }]))).toEqual([]);
    expect(takeWrongWay('16:9', 720, 1280)).toBe(true);
    expect(takeWrongWay('1:1', 1280, 720)).toBe(false);
  });

  it('flags a quiet take from its speech-to-text record', () => {
    const stt = { at: '', provider: 'gemini', model: 'm', language: 'en', meanDb: -55, maxDb: -30, words: 12, ok: true, error: null, ms: 1 };
    const issues = studioIssues(base({}, [{ id: 't1', takeNumber: 2, status: 'ready', width: 720, height: 1280, device: 'web', checks: { stt } }]));
    expect(issues.map((i) => i.code)).toEqual(['TAKE_LOW_AUDIO']);
    expect(issues[0].severity).toBe('warning');
  });

  it('no take yet on an on-camera video; nothing for a faceless one', () => {
    expect(studioIssues(base()).map((i) => i.code)).toEqual(['NO_TAKES']);
    expect(studioIssues(base({ pipeline: 'faceless' }))).toEqual([]);
  });

  it('a failed AI scene: timeout, Flow cap, Flow offline, spend cap; a filled slot is fine', () => {
    const a = (error: string, provider = 'veo', slotId = 's1') => ({ id: `a-${error.length}-${slotId}`, slotId, kind: 'ai_video', status: 'failed', error, provider, model: 'x' });
    const codes = (assets: StudioIssuesInput['assets']) => studioIssues(base({ status: 'editing', pipeline: 'faceless' }, [], assets)).map((i) => i.code);
    expect(codes([a('The operation was aborted due to timeout')])).toEqual(['BROLL_PROVIDER_TIMEOUT']);
    expect(codes([a("Today's Google Flow limit for your Chrome is reached.", 'flow')])).toEqual(['FLOW_DAILY_CAP']);
    expect(codes([a('Sign in to Flow in Chrome, then try again.', 'flow')])).toEqual(['FLOW_OFFLINE']);
    expect(codes([a('AI spend cap of this month reached')])).toEqual(['AI_CAP_REACHED']);
    expect(codes([a('timeout'), { id: 'p', slotId: 's1', kind: 'product_photo', status: 'ready' }])).toEqual([]);
  });

  it('a render failure and an expired channel sign-in', () => {
    expect(studioIssues(base({ status: 'failed', step: 'render', error: 'Video render took too long', pipeline: 'faceless' })).map((i) => i.code)).toEqual(['RENDER_FAILED']);
    const post = studioIssues({ ...base({ status: 'rendered', pipeline: 'faceless' }), post: { status: 'failed', error: 'Error validating access token: Session has expired' } });
    expect(post.map((i) => i.code)).toEqual(['POST_TOKEN_EXPIRED']);
  });

  it('gives the agent the same cards as short lines (B8)', () => {
    const lines = studioIssueLines(studioIssues(base()));
    expect(lines[0]).toMatch(/^NO_TAKES/);
  });
});

describe('ffmpeg volumedetect', () => {
  it('reads mean and max volume', () => {
    expect(parseVolumeDetect('[Parsed_volumedetect_0 @ 0x1] mean_volume: -38.4 dB\n[Parsed_volumedetect_0 @ 0x1] max_volume: -5.0 dB')).toEqual({ meanDb: -38.4, maxDb: -5 });
    expect(parseVolumeDetect('nothing')).toEqual({ meanDb: null, maxDb: null });
  });
});
