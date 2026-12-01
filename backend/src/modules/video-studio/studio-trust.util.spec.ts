import {
  STUDIO_AI_LABEL_TEXT,
  aiLabelArgs,
  aiLabelAss,
  aiLabelLayout,
  aiLabelMetadata,
  studioAiParts,
  studioNeedsAiLabel,
} from './studio-ai-label.util.js';
import {
  applyDictionaryToWords,
  applyPronunciation,
  cleanDictionary,
  fixCaptionWords,
  mergeDictionaries,
  normalizeHinglishText,
  normalizeHinglishWord,
  replaceCaptionWord,
} from './studio-hinglish.util.js';
import {
  findRealPeople,
  firstPassImpersonation,
  looksLikeImpersonation,
  scriptAiSceneTexts,
  scriptLineTexts,
} from './studio-impersonation.util.js';
import {
  CONSENT_ERRORS,
  avatarNeedsConsent,
  cleanConsentInput,
  consentFileMime,
  consentFileProblem,
  consentUnusable,
} from './studio-consent.util.js';
import {
  WHATSAPP_MAX_BYTES,
  whatsappArgs,
  whatsappLink,
  whatsappReady,
  whatsappVideoKbps,
} from './studio-whatsapp.util.js';
import {
  heygenDimension,
  heygenGenerateBody,
  wantedValue,
} from './providers/heygen-platform.client.js';
import { isStudioV2 } from './video-studio-flags.js';

const camera = { presenter: 'camera' as const, voice: 'take' as const };
const tl = (over: Record<string, unknown> = {}) =>
  ({
    aroll: [{ takeKey: 'studio/o/p/take1.mp4' }],
    broll: [],
    ...over,
  }) as never;

describe('FR-28 needs label?', () => {
  it('plain camera / upload edits get no label', () => {
    const parts = studioAiParts({
      build: camera,
      timeline: tl({
        broll: [
          { kind: 'product_photo' },
          { kind: 'product_video' },
          { kind: 'stock' },
        ],
      }),
      takes: [{ storageKey: 'studio/o/p/take1.mp4', device: 'phone' }],
    });
    expect(parts).toEqual([]);
    expect(studioNeedsAiLabel(parts)).toBe(false);
  });

  it('an avatar presenter is an AI person and an AI voice', () => {
    const parts = studioAiParts({
      build: { presenter: 'avatar', voice: 'ai_voice' },
      timeline: tl(),
    });
    expect(parts).toEqual(['ai_voice', 'avatar']);
    expect(studioNeedsAiLabel(parts)).toBe(true);
  });

  it('faceless (AI voice, no presenter) is labelled', () => {
    expect(
      studioAiParts({
        build: { presenter: 'none', voice: 'ai_voice' },
        timeline: tl(),
      }),
    ).toEqual(['ai_voice']);
  });

  it('music-only product slideshow is not labelled', () => {
    expect(
      studioAiParts({
        build: { presenter: 'none', voice: 'music' },
        timeline: tl(),
      }),
    ).toEqual([]);
  });

  it('pure-AI clips and AI pictures in a camera video are labelled', () => {
    const parts = studioAiParts({
      build: camera,
      timeline: tl({
        broll: [{ kind: 'ai_video', audio: 0.5 }, { kind: 'ai_image' }],
      }),
    });
    expect(parts).toEqual(['ai_audio', 'ai_image', 'ai_video']);
  });

  it('a synthetic take (avatar / TTS) on the A-roll counts, matched by key', () => {
    const avatarTake = studioAiParts({
      build: camera,
      timeline: tl(),
      takes: [
        { storageKey: 'x', proxyKey: 'studio/o/p/take1.mp4', device: 'avatar' },
      ],
    });
    expect(avatarTake).toEqual(['ai_voice', 'avatar']);
    const tts = studioAiParts({
      build: camera,
      timeline: tl(),
      takes: [{ storageKey: 'studio/o/p/take1.mp4', device: 'tts' }],
    });
    expect(tts).toEqual(['ai_voice']);
  });

  it('an AI background behind a real speaker is labelled', () => {
    expect(
      studioAiParts({
        build: camera,
        timeline: tl({ background: { fill: { kind: 'ai' } } }),
      }),
    ).toEqual(['ai_background']);
  });

  it('the label is readable on 9:16 and lasts past the end', () => {
    const l = aiLabelLayout(1080, 1920);
    expect(l.fontSize).toBeGreaterThanOrEqual(36);
    expect(l.marginTop).toBeGreaterThanOrEqual(86);
    expect(aiLabelLayout(480, 854).fontSize).toBeGreaterThanOrEqual(16);
    const ass = aiLabelAss(1080, 1920, 30_000);
    expect(ass).toContain('PlayResX: 1080');
    expect(ass).toContain(
      `Dialogue: 9,0:00:00.00,0:00:31.00,AiLabel,,0,0,0,,${STUDIO_AI_LABEL_TEXT}`,
    );
  });

  it('metadata carries the generation id and the tool; args burn the label with ffmpeg 5.1 filters', () => {
    const meta = aiLabelMetadata('gen-1', ['avatar']);
    expect(meta.generation_id).toBe('gen-1');
    expect(meta.ai_tool).toBe('Leadhood Video Studio');
    const args = aiLabelArgs({
      input: 'in.mp4',
      output: 'out.mp4',
      generationId: 'gen-1',
      parts: ['avatar'],
    });
    expect(args).toContain('ass=filename=ai-label.ass,format=yuv420p');
    expect(args).toContain('+faststart+use_metadata_tags');
    expect(args).toContain('generation_id=gen-1');
  });
});

describe('FR-32 Hinglish captions', () => {
  it('keeps Hindi words in Devanagari and English words in Roman', () => {
    expect(normalizeHinglishText('aapka naya किचन floor')).toBe(
      'आपका नया kitchen floor',
    );
    expect(normalizeHinglishWord('मार्बल,')).toBe('marble,');
    expect(normalizeHinglishWord('ऑफ़र')).toBe('offer');
    expect(normalizeHinglishWord('discount')).toBe('discount');
    expect(normalizeHinglishWord('घर')).toBe('घर');
    // Capitals are a name / brand: kept.
    expect(normalizeHinglishWord('KA')).toBe('KA');
    expect(normalizeHinglishWord('Aap')).toBe('आप');
  });

  it('applies brand words: heard forms and the spoken form become the written word', () => {
    const dict = cleanDictionary([
      { word: 'VentaIQ', say: 'Venta I Q', heard: ['venta iq', 'वेंटा'] },
    ]);
    const words = [
      { text: 'Try', startMs: 0, endMs: 100 },
      { text: 'Venta', startMs: 100, endMs: 200 },
      { text: 'I', startMs: 200, endMs: 300 },
      { text: 'Q!', startMs: 300, endMs: 400 },
      { text: 'वेंटा', startMs: 400, endMs: 500 },
    ];
    const out = applyDictionaryToWords(words, dict);
    expect(out.map((w) => w.text)).toEqual(['Try', 'VentaIQ!', 'VentaIQ']);
    expect(out[1]).toMatchObject({ startMs: 100, endMs: 400 });
    expect(applyPronunciation('VentaIQ se bechiye. ventaiq!', dict)).toBe(
      'Venta I Q se bechiye. Venta I Q!',
    );
  });

  it('fixCaptionWords: dictionary first, script rule only for hi / hinglish, brand words kept', () => {
    const dict = cleanDictionary([
      { word: 'Ghar Tiles' },
      { word: 'aap', heard: [] },
    ]);
    const w = (t: string) => ({ text: t, startMs: 0, endMs: 1 });
    expect(
      fixCaptionWords([w('aap'), w('मार्बल')], 'en', []).map((x) => x.text),
    ).toEqual(['aap', 'मार्बल']);
    expect(
      fixCaptionWords([w('hai'), w('मार्बल')], 'hinglish', []).map(
        (x) => x.text,
      ),
    ).toEqual(['है', 'marble']);
    expect(fixCaptionWords([w('aap')], 'hi', dict).map((x) => x.text)).toEqual([
      'aap',
    ]);
  });

  it('fixCaptionWords: a Roman Hinglish line stays Roman (no half-converted lines)', () => {
    const w = (t: string) => ({ text: t, startMs: 0, endMs: 1 });
    const line = 'Profit 4 guna karne ke liye jaadu nahi sirf mahine do Saturday chahiye'.split(' ');
    expect(fixCaptionWords(line.map(w), 'hinglish', []).map((x) => x.text)).toEqual(line);
    expect(
      fixCaptionWords([w('आपको'), w('hai'), w('मार्बल')], 'hi', []).map((x) => x.text),
    ).toEqual(['आपको', 'है', 'marble']);
  });

  it('cleans and merges dictionaries (org wins)', () => {
    const org = cleanDictionary({
      entries: [
        { word: ' Sparx ', say: 'Sparks' },
        { word: 'sparx' },
        { nope: 1 },
      ],
    });
    expect(org).toEqual([{ word: 'Sparx', say: 'Sparks' }]);
    const merged = mergeDictionaries(org, [
      { word: 'SPARX', say: 'S P A R X' },
      { word: 'VentaIQ' },
    ]);
    expect(merged.map((e) => e.word)).toEqual(['Sparx', 'VentaIQ']);
  });

  it('"Fix a word" replaces every match and counts them', () => {
    const words = [
      { text: 'marbel', startMs: 0, endMs: 1 },
      { text: 'floor', startMs: 1, endMs: 2 },
      { text: 'Marbel.', startMs: 2, endMs: 3 },
    ];
    const { words: next, changed } = replaceCaptionWord(
      words,
      'marbel',
      'marble',
    );
    expect(changed).toBe(2);
    expect(next.map((x) => x.text)).toEqual(['marble', 'floor', 'marble.']);
    expect(replaceCaptionWord(words, 'xyz', 'abc').changed).toBe(0);
  });
});

describe('FR-30 look-alike block', () => {
  it('finds real people in Roman and Devanagari', () => {
    expect(findRealPeople('Make Shah Rukh Khan say this')).toEqual([
      'Shah Rukh Khan',
    ]);
    expect(findRealPeople('मोदी जी कहते हैं')).toEqual(['Narendra Modi']);
    expect(findRealPeople('Our big b-roll of marble')).toEqual([]);
  });

  it('a name in an AI picture prompt blocks at once; in a script it asks the AI', () => {
    expect(
      firstPassImpersonation({ visuals: ['Virat Kohli holding our tiles'] }),
    ).toMatchObject({ blocked: true, reason: 'visual' });
    expect(
      firstPassImpersonation({ speech: ['Like Virat Kohli, play strong'] }),
    ).toMatchObject({ blocked: false, askAi: true });
    expect(
      firstPassImpersonation({ speech: ['Best marble in Kishangarh'] }),
    ).toMatchObject({ blocked: false, askAi: false });
  });

  it('without the AI, cue words decide', () => {
    expect(
      looksLikeImpersonation('Main Amitabh Bachchan hoon, ye tiles lijiye'),
    ).toBe(true);
    expect(
      looksLikeImpersonation('PM Modi scheme ke under subsidy milti hai'),
    ).toBe(false);
  });

  it('reads script lines and AI scene prompts', () => {
    const script = {
      hook: 'Hook',
      lines: [{ text: 'Line 1' }, { text: '' }],
      cta: 'Call now',
      brollSlots: [
        { kind: 'ai_video', description: 'A kitchen' },
        { kind: 'product_photo', description: 'skip' },
      ],
    };
    expect(scriptLineTexts(script)).toEqual(['Hook', 'Line 1', 'Call now']);
    expect(scriptAiSceneTexts(script)).toEqual(['A kitchen']);
    expect(scriptLineTexts(null)).toEqual([]);
  });
});

describe('FR-29 consent records', () => {
  it('checks the person, purpose and kind', () => {
    expect(cleanConsentInput({ personName: 'A', purpose: 'Ads' }).error).toBe(
      CONSENT_ERRORS.personName,
    );
    expect(cleanConsentInput({ personName: 'Ankit', purpose: '' }).error).toBe(
      CONSENT_ERRORS.purpose,
    );
    expect(
      cleanConsentInput({
        personName: 'Ankit',
        purpose: 'Sales reels',
        subjectKind: 'x',
      }).error,
    ).toBe(CONSENT_ERRORS.kind);
    expect(
      cleanConsentInput({ personName: ' Ankit  Jain ', purpose: 'Sales reels' })
        .value,
    ).toEqual({
      personName: 'Ankit Jain',
      purpose: 'Sales reels',
      subjectKind: 'avatar',
    });
  });

  it('accepts photo / PDF / video / voice files by their bytes', () => {
    const jpg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(20),
    ]);
    expect(consentFileMime(jpg, 'text/html')).toBe('image/jpeg');
    const pdf = Buffer.from('%PDF-1.7 0000000000000');
    expect(consentFileMime(pdf, null)).toBe('application/pdf');
    const webm = Buffer.concat([
      Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
      Buffer.alloc(20),
    ]);
    expect(consentFileMime(webm, 'audio/webm')).toBe('audio/webm');
    expect(
      consentFileMime(Buffer.from('<html><body>hi</body>'), 'application/pdf'),
    ).toBeNull();
    expect(consentFileProblem(Buffer.alloc(0), 'image/png')).toBe(
      CONSENT_ERRORS.fileEmpty,
    );
    expect(consentFileProblem(jpg, null)).toBe(CONSENT_ERRORS.fileType);
    expect(consentFileProblem(jpg, 'image/jpeg')).toBeNull();
  });

  it('a record needs its file and must not be withdrawn; only real-person avatars need one', () => {
    expect(consentUnusable(null)).toBe(CONSENT_ERRORS.notFound);
    expect(consentUnusable({ assetKey: null })).toBe(CONSENT_ERRORS.noFile);
    expect(consentUnusable({ assetKey: 'k', revokedAt: new Date() })).toBe(
      CONSENT_ERRORS.revoked,
    );
    expect(consentUnusable({ assetKey: 'k' })).toBeNull();
    expect(avatarNeedsConsent('photo')).toBe(true);
    expect(avatarNeedsConsent('vrm')).toBe(true);
    expect(avatarNeedsConsent('stock')).toBe(false);
  });
});

describe('FR-33 WhatsApp copy', () => {
  it('sends a small vertical render as it is', () => {
    expect(whatsappReady({ sizeBytes: 8_000_000, aspect: '9:16' })).toBe(true);
    expect(
      whatsappReady({ sizeBytes: WHATSAPP_MAX_BYTES + 1, aspect: '9:16' }),
    ).toBe(false);
    expect(whatsappReady({ sizeBytes: 1_000, aspect: '16:9' })).toBe(false);
  });

  it('picks a bitrate that fits 16 MB and pads to 720x1280', () => {
    const k60 = whatsappVideoKbps(60_000);
    // video + audio for 60 s stays under the target
    expect(((k60 + 96) * 1000 * 60) / 8).toBeLessThan(16 * 1024 * 1024);
    expect(whatsappVideoKbps(60_000, 0.5)).toBeLessThan(k60);
    expect(whatsappVideoKbps(1_000)).toBe(4000);
    const args = whatsappArgs('in.mp4', 'out.mp4', 30_000);
    expect(args.join(' ')).toContain(
      'scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280',
    );
    expect(args).toContain('-map_metadata');
  });

  it('builds the wa.me fallback', () => {
    expect(whatsappLink('https://x.test/v.mp4', 'New tiles')).toBe(
      'https://wa.me/?text=New%20tiles%0Ahttps%3A%2F%2Fx.test%2Fv.mp4',
    );
  });
});

describe('FR-24 HeyGen platform account', () => {
  it('reads the wanted args and builds the generate body', () => {
    const wanted = [
      { aliases: ['avatarId', 'avatar_id'], value: 'av1' },
      { aliases: ['audioUrl', 'audio_url'], value: 'https://a.test/v.mp3' },
    ];
    expect(wantedValue(wanted, 'avatar_id')).toBe('av1');
    expect(heygenDimension('16:9')).toEqual({ width: 1920, height: 1080 });
    const body = heygenGenerateBody({
      avatarId: 'av1',
      audioUrl: 'https://a.test/v.mp3',
      aspect: '9:16',
    }) as {
      video_inputs: Array<{ voice: Record<string, unknown> }>;
      dimension: unknown;
    };
    expect(body.video_inputs[0].voice).toEqual({
      type: 'audio',
      audio_url: 'https://a.test/v.mp3',
    });
    expect(body.dimension).toEqual({ width: 1080, height: 1920 });
  });
});

describe('studioV2 flag', () => {
  it('is off unless a Super Admin turned it on', () => {
    expect(isStudioV2({})).toBe(true);
    expect(isStudioV2({ enabledModules: { studioV2: false } })).toBe(false);
    expect(isStudioV2({ enabledModules: { studioV2: true } })).toBe(true);
  });
});
