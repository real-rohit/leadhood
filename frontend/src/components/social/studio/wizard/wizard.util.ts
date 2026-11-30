/**
 * The step-by-step Video Studio flow (owner's canvas "Leadhood Video Studio – step-by-step flow"):
 * which steps a video has, which one it waits on, and how the six ways map to the server's build
 * presets. Pure helpers; the screens are in this folder.
 */
import {
  studioBuildOf,
  studioProjectPipeline,
  type StudioAspect,
  type StudioBuildPreset,
  type StudioIssue,
  type StudioProjectDetail,
  type StudioScript,
  type StudioScriptLine,
} from '@/services/video-studio.service';

/** The six ways to make a video (step 1). */
export type WizardMethod = 'camera' | 'upload' | 'myavatar' | 'stockavatar' | 'faceless' | 'pureai';
export const WIZARD_METHODS: WizardMethod[] = ['camera', 'upload', 'myavatar', 'stockavatar', 'faceless', 'pureai'];

export const WIZARD_METHOD_INFO: Record<WizardMethod, { preset: StudioBuildPreset; minutes: string; cost: 'low' | 'mid' | 'high' }> = {
  camera: { preset: 'on_camera', minutes: '10–15', cost: 'low' },
  upload: { preset: 'on_camera', minutes: '5', cost: 'low' },
  myavatar: { preset: 'avatar', minutes: '5', cost: 'mid' },
  stockavatar: { preset: 'avatar', minutes: '5', cost: 'mid' },
  faceless: { preset: 'faceless', minutes: '3', cost: 'low' },
  pureai: { preset: 'pure_ai', minutes: '5–10', cost: 'high' },
};

/** Every step id. 'present' is record / upload / avatar / voice / sound, by the way picked. */
export type WizardStep =
  | 'method'
  | 'avatar'
  | 'listen'
  | 'preview'
  | 'about'
  | 'script'
  | 'scenes'
  | 'engine'
  | 'present'
  | 'level'
  | 'cost'
  | 'ai'
  | 'decorate'
  | 'check'
  | 'post';
/**
 * Recording yourself / AI voice / pure AI: the script step takes a pasted script (its language and
 * length are read from it) or a line for the AI to write one; there is no separate topic step.
 */
export const WIZARD_PROJECT_STEPS: WizardStep[] = ['method', 'script', 'scenes', 'engine', 'present', 'cost', 'ai', 'decorate', 'check', 'post'];
/**
 * "A video I already have": the video comes first, its spoken words become the script (they are
 * the captions), then the person picks how much the AI edits it.
 */
export const WIZARD_UPLOAD_STEPS: WizardStep[] = ['method', 'present', 'script', 'level', 'cost', 'ai', 'decorate', 'check', 'post'];

/**
 * "My AI avatar" / "A ready-made AI presenter" (the HeyGen way): the avatar, then paste the script
 * (its language and length are read from it), listen to the voice first and fix wrong words, then a
 * lip-sync clip (a 5 or 10 s test first if wanted), then how much the AI edits it.
 */
export const WIZARD_AVATAR_STEPS: WizardStep[] = ['method', 'avatar', 'script', 'listen', 'preview', 'level', 'cost', 'ai', 'decorate', 'check', 'post'];

/**
 * "I will speak myself": paste the script, record yourself (download a take any time), then pick
 * how much the AI edits it; background and face look are set in the Style step.
 */
export const WIZARD_CAMERA_STEPS: WizardStep[] = ['method', 'script', 'present', 'level', 'cost', 'ai', 'decorate', 'check', 'post'];

/** The steps of a video made this way. */
export function wizardStepsFor(method: WizardMethod | null | undefined): WizardStep[] {
  if (method === 'upload') return WIZARD_UPLOAD_STEPS;
  if (method === 'camera') return WIZARD_CAMERA_STEPS;
  if (method === 'myavatar' || method === 'stockavatar') return WIZARD_AVATAR_STEPS;
  return WIZARD_PROJECT_STEPS;
}

/** The presenter picked for an avatar video (the preview clip is made with it). */
export interface WizardAvatarPick {
  source: 'heygen' | 'studio';
  lookId?: string;
  lookName?: string;
  /** The HeyGen avatar's own voice (spoken by default, like HeyGen). */
  voiceId?: string;
  stockId?: string;
  backgroundId?: string;
}
const avatarKey = (projectId: string) => `studio.wizard.avatar.${projectId}`;
export function savedAvatarPick(projectId: string): WizardAvatarPick | null {
  try {
    const v = JSON.parse(read(avatarKey(projectId)) || 'null') as WizardAvatarPick | null;
    return v && (v.source === 'heygen' ? !!v.lookId : v.source === 'studio') ? v : null;
  } catch {
    return null;
  }
}
export function saveAvatarPick(projectId: string, pick: WizardAvatarPick) {
  write(avatarKey(projectId), JSON.stringify(pick));
}

/**
 * More than one avatar in a video (the HeyGen way): each script line (scene) can have its own
 * presenter. Kept per project as one pick (or null = the main avatar) per line, in line order.
 */
const sceneKey = (projectId: string) => `studio.wizard.scenes.${projectId}`;
export function savedSceneAvatars(projectId: string): Array<WizardAvatarPick | null> {
  try {
    const v = JSON.parse(read(sceneKey(projectId)) || '[]') as Array<WizardAvatarPick | null>;
    return Array.isArray(v) ? v.map((p) => (p && (p.source === 'heygen' ? !!p.lookId : p.source === 'studio') ? p : null)) : [];
  } catch {
    return [];
  }
}
export function saveSceneAvatars(projectId: string, picks: Array<WizardAvatarPick | null>) {
  write(sceneKey(projectId), JSON.stringify(picks));
}
/** One id per presenter ('heygen:<look>' / 'studio:<stock>:<background>'), to compare picks. */
export function avatarPickId(p: WizardAvatarPick | null | undefined): string {
  if (!p) return '';
  return p.source === 'heygen' ? `heygen:${p.lookId}` : `studio:${p.stockId ?? 'aarav'}:${p.backgroundId ?? 'studio'}`;
}
/** A scene's presenter as the server takes it. */
export interface AvatarSceneInput {
  lines: number;
  source: 'heygen' | 'studio';
  lookId?: string;
  stockId?: string;
  backgroundId?: string;
}
/**
 * The scenes to send with the clip: runs of lines with the same presenter. Null when every line
 * uses the main avatar (one presenter, the normal clip).
 */
export function avatarScenes(main: WizardAvatarPick, perLine: Array<WizardAvatarPick | null>, lineCount: number): AvatarSceneInput[] | null {
  const picks = Array.from({ length: lineCount }, (_, i) => perLine[i] ?? main);
  if (picks.every((p) => avatarPickId(p) === avatarPickId(main))) return null;
  const out: Array<AvatarSceneInput & { id: string }> = [];
  for (const p of picks) {
    const id = avatarPickId(p);
    const last = out[out.length - 1];
    if (last && last.id === id) last.lines += 1;
    else
      out.push({
        id,
        lines: 1,
        source: p.source,
        ...(p.source === 'heygen' ? { lookId: p.lookId } : { stockId: p.stockId ?? 'aarav', backgroundId: p.backgroundId ?? 'studio' }),
      });
  }
  return out.map((s) => {
    const { id, ...scene } = s;
    void id;
    return scene;
  });
}

/** How much the AI edits an uploaded video (studio-edit-level.util.ts on the server). */
export type WizardEditLevel = 'keep' | 'clean' | 'full';
export const WIZARD_EDIT_LEVELS: WizardEditLevel[] = ['keep', 'clean', 'full'];
export function editLevelOf(settings: unknown): WizardEditLevel | null {
  const v = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).editLevel : null;
  return WIZARD_EDIT_LEVELS.includes(v as WizardEditLevel) ? (v as WizardEditLevel) : null;
}

/** What the "present" step does for this video. */
export type WizardPresent = 'record' | 'upload' | 'avatar' | 'voice' | 'sound';

/** The three script languages the flow offers, with a sample line in each writing (rule 13). */
export const WIZARD_LANGUAGES = ['hinglish', 'hi', 'en'] as const;
export type WizardLanguage = (typeof WIZARD_LANGUAGES)[number];
/** Sample lines are written in the language itself (they show how the script will look). */
export const WIZARD_LANGUAGE_SAMPLE: Record<WizardLanguage, string> = {
  hinglish: 'Profit 4 guna karne ke liye jaadu nahi, sirf do din chahiye.',
  hi: 'मुनाफ़ा 4 गुना करने के लिए जादू नहीं, बस दो दिन चाहिए।',
  en: "You don't need magic to 4X your profit. Just two days.",
};

/** The flow's language of a project language code ('hi-IN' → 'hi', 'english' → 'en'). */
export function wizardLanguageOf(code: string | null | undefined): WizardLanguage {
  const s = String(code ?? '').toLowerCase();
  if (s.includes('hinglish') || s === 'hi-latn') return 'hinglish';
  if (s === 'hi' || s.startsWith('hi-') || s === 'hindi') return 'hi';
  return 'en';
}

export const WIZARD_SECONDS = [15, 30, 45, 60] as const;
export const WIZARD_ASPECTS: StudioAspect[] = ['9:16', '1:1', '16:9'];
export const aspectKey = (a: StudioAspect) => a.replace(':', '');

// ---------------------------------------------------------------- per-project memory (browser)

const methodKey = (projectId: string) => `studio.wizard.method.${projectId}`;
const visitedKey = (projectId: string) => `studio.wizard.visited.${projectId}`;
const viewKey = (projectId: string) => `studio.wizard.view.${projectId}`;

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage off (private window): the flow still works, it just forgets.
  }
};

export function rememberMethod(projectId: string, method: WizardMethod) {
  write(methodKey(projectId), method);
}

/** The way a project was made: what the person picked here, else read from its build. */
export function wizardMethodOf(detail: StudioProjectDetail): WizardMethod {
  const saved = read(methodKey(detail.project.id)) as WizardMethod | null;
  const build = studioBuildOf(detail.project);
  // An uploaded video keeps its way, also on another device (its edit level is saved on it).
  if (build.presenter === 'camera' && (saved === 'upload' || (!saved && editLevelOf(detail.project.settings)))) return 'upload';
  if (saved && WIZARD_METHODS.includes(saved) && WIZARD_METHOD_INFO[saved].preset === build.preset) return saved;
  if (build.preset === 'pure_ai') return 'pureai';
  if (build.presenter === 'avatar') return detail.project.avatar?.kind === 'stock' ? 'stockavatar' : 'myavatar';
  if (build.presenter === 'none') return 'faceless';
  return 'camera';
}

export function visitedSteps(projectId: string): Set<WizardStep> {
  try {
    return new Set(JSON.parse(read(visitedKey(projectId)) || '[]') as WizardStep[]);
  } catch {
    return new Set();
  }
}
export function markVisited(projectId: string, step: WizardStep) {
  const s = visitedSteps(projectId);
  if (s.has(step)) return;
  s.add(step);
  write(visitedKey(projectId), JSON.stringify([...s]));
}

/** 'steps' (default) or 'chat' for this project. */
export function savedView(projectId: string): 'steps' | 'chat' {
  return read(viewKey(projectId)) === 'chat' ? 'chat' : 'steps';
}
export function saveView(projectId: string, view: 'steps' | 'chat') {
  write(viewKey(projectId), view);
}

// ---------------------------------------------------------------- the steps of one video

export function wizardPresentOf(detail: StudioProjectDetail, method: WizardMethod): WizardPresent {
  const pipeline = studioProjectPipeline(detail.project);
  if (pipeline === 'avatar') return 'avatar';
  if (pipeline === 'faceless') return studioBuildOf(detail.project).voice === 'ai_voice' ? 'voice' : 'sound';
  return method === 'upload' ? 'upload' : 'record';
}

const issuesAt = (detail: StudioProjectDetail, step: StudioIssue['step']) => (detail.issues ?? []).filter((i) => i.step === step);

/** A camera take the AI can use: uploaded, not failed, and no warning left open on it. */
export function hasUsableTake(detail: StudioProjectDetail): boolean {
  const open = new Set(issuesAt(detail, 'record').filter((i) => i.takeId).map((i) => i.takeId));
  return detail.takes.some((t) => t.status !== 'uploading' && t.status !== 'failed' && !open.has(t.id));
}

/** True when the step's own work is finished (soft steps also need a visit). */
export function wizardStepDone(step: WizardStep, detail: StudioProjectDetail, present: WizardPresent, visited: Set<WizardStep>): boolean {
  const { project, takes } = detail;
  const approved = !!project.script?.lines?.length && project.status !== 'draft';
  const made = !!project.timeline && project.status !== 'processing';
  if (present === 'avatar') {
    const clip = takes.some((t) => t.device === 'avatar' && t.status !== 'failed' && t.status !== 'uploading');
    if (step === 'avatar') return !!savedAvatarPick(project.id) || clip;
    if (step === 'script') return approved;
    if (step === 'listen') return approved && (visited.has('listen') || clip);
    if (step === 'preview') return approved && clip && (visited.has('preview') || !!editLevelOf(project.settings));
    if (step === 'level') return clip && !!editLevelOf(project.settings) && (visited.has('level') || made);
  }
  if (present === 'record') {
    if (step === 'script') return approved;
    if (step === 'present') return approved && hasUsableTake(detail);
    if (step === 'level') return hasUsableTake(detail) && !!editLevelOf(project.settings) && (visited.has('level') || made);
  }
  if (present === 'upload') {
    // The words are heard from the video, so the script follows the upload.
    const heard = !!project.script?.lines?.length && hasUsableTake(detail);
    if (step === 'present') return hasUsableTake(detail);
    if (step === 'script') return heard && (visited.has('script') || !!editLevelOf(project.settings));
    if (step === 'level') return heard && !!editLevelOf(project.settings) && (visited.has('level') || made);
  }
  switch (step) {
    case 'method':
    case 'about':
      return true;
    case 'script':
      return approved;
    case 'scenes':
    case 'engine':
      return approved && (visited.has(step) || made);
    case 'present':
      if (!approved) return false;
      if (present === 'record' || present === 'upload') return hasUsableTake(detail);
      if (present === 'voice') return !!project.voice;
      if (present === 'avatar') return takes.some((t) => t.device === 'avatar' && t.status !== 'failed');
      return true;
    case 'cost':
      return made || project.status === 'processing';
    case 'ai':
      return made && project.status !== 'failed';
    case 'decorate':
      return made && (visited.has('decorate') || !!project.videoId);
    case 'check':
      // Approved after watching the preview (the AI edit's free render) or the final video.
      return visited.has('check') && (!!project.videoId || !!((project.timelineMeta ?? {}) as unknown as Record<string, unknown>).previewKey);
    case 'post':
      return !!project.socialPostId || project.status === 'posted';
    default:
      return false;
  }
}

/** The step the video waits on: the first one not done. */
export function wizardCurrentStep(detail: StudioProjectDetail, present: WizardPresent, visited: Set<WizardStep>): WizardStep {
  const steps =
    present === 'upload' ? WIZARD_UPLOAD_STEPS : present === 'avatar' ? WIZARD_AVATAR_STEPS : present === 'record' ? WIZARD_CAMERA_STEPS : WIZARD_PROJECT_STEPS;
  return steps.find((s) => !wizardStepDone(s, detail, present, visited)) ?? 'post';
}

/** A step shows "Needs a fix" when an error card of it is open. */
export function wizardStepHasError(step: WizardStep, detail: StudioProjectDetail): boolean {
  const map: Partial<Record<WizardStep, StudioIssue['step'][]>> = {
    present: ['record', 'voice', 'avatar'],
    cost: ['cost'],
    ai: ['ai_edit'],
    post: ['post'],
  };
  return (map[step] ?? []).some((s) => issuesAt(detail, s).some((i) => i.severity === 'error'));
}

/** The issue cards of a wizard step. */
export function wizardIssues(step: WizardStep, detail: StudioProjectDetail): StudioIssue[] {
  if (step === 'present') return [...issuesAt(detail, 'record'), ...issuesAt(detail, 'voice'), ...issuesAt(detail, 'avatar')];
  if (step === 'cost') return issuesAt(detail, 'cost');
  if (step === 'ai') return issuesAt(detail, 'ai_edit');
  if (step === 'post') return issuesAt(detail, 'post');
  return [];
}

/** The i18n key of a step's strip label (the present step names what it does). */
export function wizardStepKey(step: WizardStep, present: WizardPresent): string {
  if (step === 'present') return present === 'sound' ? 'voice' : present;
  // An uploaded video's script is what was heard in it.
  if (step === 'script' && present === 'upload') return 'heard';
  if (step === 'avatar') return 'pickAvatar';
  // An avatar video's script is pasted (or written by the AI) in one box.
  if (step === 'script' && (present === 'avatar' || present === 'record')) return 'paste';
  return step;
}

// ---------------------------------------------------------------- pasted script (avatar videos)

/** Spoken words per second (about 150 a minute): the video's length is read from the script. */
const WORDS_PER_SECOND = 2.6;
const HINGLISH_WORDS =
  /\b(hai|hain|kya|aap|aapka|aapke|apne|mein|nahi|nahin|hum|hamare|karo|karein|kijiye|ke|ki|ka|ko|se|bhi|aur|yeh|ye|woh|wo|tha|thi|raha|rahe|sakte|chahiye|liye|bahut|accha|achha)\b/gi;

/** Writing systems that name one language (share of the letters decides). */
const SCRIPT_RANGES: Array<[RegExp, string]> = [
  [/[ऀ-ॿ]/g, 'hi'],
  [/[ঀ-৿]/g, 'bn'],
  [/[਀-੿]/g, 'pa'],
  [/[઀-૿]/g, 'gu'],
  [/[஀-௿]/g, 'ta'],
  [/[ఀ-౿]/g, 'te'],
  [/[ಀ-೿]/g, 'kn'],
  [/[ഀ-ൿ]/g, 'ml'],
  [/[؀-ۿ]/g, 'ar'],
  [/[Ѐ-ӿ]/g, 'ru'],
  [/[぀-ヿ]/g, 'ja'],
  [/[가-힯]/g, 'ko'],
  [/[一-鿿]/g, 'zh'],
  [/[฀-๿]/g, 'th'],
];
/** Common short words of Latin-script languages (whole words, lower case). */
const LATIN_WORDS: Array<[string, RegExp]> = [
  ['es', /\b(el|la|los|las|que|de|y|en|un|una|para|con|por|es|su|más|tu|nuestro)\b/g],
  ['pt', /\b(o|os|as|que|de|e|em|um|uma|para|com|não|você|seu|sua|mais|nosso)\b/g],
  ['fr', /\b(le|la|les|des|que|de|et|en|un|une|pour|avec|vous|votre|nous|est|pas)\b/g],
  ['de', /\b(der|die|das|und|ist|nicht|mit|für|ein|eine|sie|wir|ihr|auch)\b/g],
  ['id', /\b(yang|dan|di|ini|itu|untuk|dengan|tidak|kami|anda|ada|dari|akan)\b/g],
  ['tr', /\b(ve|bir|bu|için|ile|çok|daha|sizin|biz|değil|olan)\b/g],
  ['vi', /\b(và|của|là|cho|với|không|một|những|các|bạn|chúng)\b/g],
  ['en', /\b(the|and|you|your|to|of|is|for|with|in|it|our|this|that|we|are)\b/g],
];

/**
 * The language a script is written in, as a language code ('hinglish' for Roman Hindi): read from
 * its writing system first, then from its common words. Any language, not only the three the old
 * picker offered.
 */
export function detectScriptLanguageCode(text: string): string {
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (!letters) return 'en';
  let best: [string, number] = ['', 0];
  for (const [re, code] of SCRIPT_RANGES) {
    const n = (text.match(re) ?? []).length;
    if (n > best[1]) best = [code, n];
  }
  if (best[1] / letters.length > 0.3) {
    // Urdu is written in the Arabic script; a few letters only Urdu uses tell it apart.
    if (best[0] === 'ar' && /[ٹڈڑںےۓھ]/.test(text)) return 'ur';
    // Marathi is written in Devanagari; a few of its common words tell it apart from Hindi.
    if (best[0] === 'hi' && (text.match(/(आहे|आणि|नाही|आपण|तुम्ही|करा)/g) ?? []).length >= 2) return 'mr';
    return best[0];
  }
  const lower = text.toLowerCase();
  const words = lower.split(/\s+/).filter(Boolean).length || 1;
  const hindiish = (lower.match(HINGLISH_WORDS) ?? []).length;
  if (hindiish / words >= 0.12) return 'hinglish';
  let latin: [string, number] = ['en', 0];
  for (const [code, re] of LATIN_WORDS) {
    const n = (lower.match(re) ?? []).length;
    if (n > latin[1]) latin = [code, n];
  }
  return latin[0];
}

/** A language code's name in the screen's language (Hinglish is not a code: its own word). */
export function languageName(code: string, uiLocale: string, hinglishWord: string): string {
  if (code === 'hinglish') return hinglishWord;
  try {
    const names = new Intl.DisplayNames([uiLocale || 'en', 'en'], { type: 'language' });
    return names.of(code) || code;
  } catch {
    return code;
  }
}

/** A production label at the start of a sentence: "Scene:", "SFX:", "Pop-up Icon:", "Shot 3 -". */
const DIRECTION_LABEL =
  /^\s*[[(]?\s*(?:scene|shot|visuals?|pop-?up(?:\s+icons?)?|icons?|transitions?|sfx|sound\s*effects?|music|bgm|camera(?:\s+move(?:ment)?)?|b-?roll|on-?screen(?:\s+text)?|text\s+overlay|overlay|graphics?|animation|cut\s+to|angle|stage\s+directions?|background|lighting)\s*\d*\s*(?::|\s[-–—]\s)/i;
/** Where the spoken words start in a brief: "... matching this voiceover script:", "Voiceover:". */
const SPOKEN_MARKER =
  /(?:\b(?:voice[\s-]?over|narration|dialogues?|spoken\s+(?:text|words|lines))(?:\s+(?:script|text|lines?))?|\b(?:this|the\s+following|below)\s+script|^\s*(?:vo|v\.o\.|script|narrator))\s*:/im;
const BRIEF_VERB =
  /^\s*(?:create|make|generate|produce|visuali[sz]e|avoid|keep|use|add|include|show|ensure|speak|film|shoot|design|render|style|do\s+not|don'?t)\b/i;
const BRIEF_WORD =
  /\b(?:video|scenes?|transitions?|sfx|sound\s+effects?|icons?|cuts?|camera|aspect\s+ratio|9:16|16:9|1:1|4:5|vertical|slow[\s-]?motion|b-?roll|voice[\s-]?over|tone|aesthetic|lighting|well-lit|frames?|segments?|animat\w*|music|captions?|subtitles?)\b/i;

/**
 * A pasted text split into what is said and what only guides the video (same rules as the
 * server's splitScriptDirections). A whole production brief pasted as the script ("Create a
 * 30-second video… voiceover script: … Scene: … SFX: …") counted every direction as spoken: a
 * 30 s video showed 193 s (Stone eXpert, 2026-11-22). A text with no directions comes back as is.
 */
export function splitPastedBrief(text: string): { spoken: string; directions: string } {
  const clean = (text ?? '').replace(/\r/g, '');
  const directions: string[] = [];
  let body = clean;
  const marker = SPOKEN_MARKER.exec(clean);
  if (marker) {
    const before = clean.slice(0, marker.index + marker[0].length).trim();
    if (before.replace(/^\s*(?:vo|v\.o\.|script|narrator|voice[\s-]?over)\s*:\s*$/i, '').trim()) directions.push(before);
    body = clean.slice(marker.index + marker[0].length);
  }
  const rows = body.split('\n');
  const labelled = rows.flatMap((r) => r.split(/(?<=[.!?।])\s+/)).filter((s) => DIRECTION_LABEL.test(s)).length;
  const brief = !!marker || labelled >= 2;
  const spokenRows: string[] = [];
  let prevDirection = false;
  let prevOpen = false;
  for (const row of rows) {
    const pieces = row.split(/(?<=[.!?।])\s+/).map((p) => p.trim()).filter(Boolean);
    const said: string[] = [];
    pieces.forEach((piece, i) => {
      const continues = prevDirection && (i > 0 || (prevOpen && /^[a-z]/.test(piece)));
      const isDirection =
        DIRECTION_LABEL.test(piece) ||
        continues ||
        /^\s*[[(][^\])]*[\])]\s*$/.test(piece) ||
        (brief && BRIEF_VERB.test(piece) && BRIEF_WORD.test(piece));
      if (isDirection) directions.push(piece);
      else said.push(piece.replace(/^\s*(?:vo|v\.o\.|voice[\s-]?over|narrator)\s*:\s*/i, ''));
      prevDirection = isDirection;
      prevOpen = !/[.!?।:]["')\]]?$/.test(piece);
    });
    if (said.length) spokenRows.push(said.join(' '));
  }
  const spoken = spokenRows.join('\n').trim();
  if (!spoken || !directions.length) return { spoken: clean.trim(), directions: '' };
  return { spoken, directions: directions.join('\n').trim() };
}

/** How many direction lines (Scene, SFX, Transition…) a pasted text has: they are not spoken. */
export function pastedDirectionCount(text: string): number {
  const d = splitPastedBrief(text).directions;
  return d ? d.split('\n').filter(Boolean).length : 0;
}

/** Seconds the script takes to say (whole seconds, at least 1; 0 when empty). Directions don't count. */
export function scriptSeconds(text: string): number {
  const words = splitPastedBrief(text).spoken.split(/\s+/).filter(Boolean).length;
  return words ? Math.max(1, Math.round(words / WORDS_PER_SECOND)) : 0;
}

/** The script's lines as one text, a line each (what the paste box shows). */
export function scriptText(script: Pick<StudioScript, 'lines'> | null | undefined): string {
  return (script?.lines ?? []).map((l) => l.text).join('\n');
}

/** A script line holds at most this many words (the server's limit: easy to read and to time). */
export const SCRIPT_LINE_MAX_WORDS = 14;

/** A long sentence cut into lines of at most 14 words: at commas first, then in even pieces. */
function shortLines(sentence: string): string[] {
  const count = (s: string) => s.split(/\s+/).filter(Boolean).length;
  if (count(sentence) <= SCRIPT_LINE_MAX_WORDS) return [sentence];
  const out: string[] = [];
  let cur = '';
  for (const piece of sentence.split(/(?<=,)\s+/)) {
    const next = cur ? `${cur} ${piece}` : piece;
    if (count(next) <= SCRIPT_LINE_MAX_WORDS) cur = next;
    else {
      if (cur) out.push(cur);
      cur = piece;
    }
  }
  if (cur) out.push(cur);
  return out.flatMap((p) => {
    const words = p.split(/\s+/).filter(Boolean);
    if (words.length <= SCRIPT_LINE_MAX_WORDS) return [p];
    const n = Math.ceil(words.length / SCRIPT_LINE_MAX_WORDS);
    const size = Math.ceil(words.length / n);
    return Array.from({ length: n }, (_, i) => words.slice(i * size, (i + 1) * size).join(' ')).filter(Boolean);
  });
}

/** The pasted text as script lines: one per sentence (or line), first = hook, last = call to action. */
export function scriptFromPasted(text: string, language: string, base?: Partial<StudioScript> | null): StudioScript {
  // Only the spoken words become lines; a brief's directions go to the video's instructions.
  text = splitPastedBrief(text).spoken;
  const parts = text
    .split(/\n+|(?<=[.!?।])\s+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap(shortLines);
  const lines: StudioScriptLine[] = parts.map((p, i) => ({
    id: `l${i + 1}`,
    text: p,
    role: i === 0 ? 'hook' : i === parts.length - 1 && parts.length > 2 ? 'cta' : 'body',
    estSeconds: Math.max(1, Math.round((p.split(/\s+/).length / WORDS_PER_SECOND) * 10) / 10),
  }));
  const code = language || 'en';
  return {
    title: base?.title || (parts[0] ?? '').slice(0, 80),
    hook: parts[0] ?? '',
    lines,
    brollSlots: [],
    cta: parts.length > 2 ? parts[parts.length - 1] : (base?.cta ?? ''),
    hashtags: base?.hashtags ?? [],
    language: code,
    estSeconds: scriptSeconds(text),
    editedByUser: true,
  };
}
