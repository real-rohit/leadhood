/**
 * What a chat ask means for the studio agent, without a model: the common asks (in English,
 * Hinglish or Hindi) become a fixed recipe of studio tools, so "Hindi mein kar do" or "undo last
 * change" always do the same thing. Anything else goes to the model's tool loop.
 * Pure: no Nest, no I/O.
 */
import type { StudioAgentPlanStep, StudioAgentRefreshPart } from './studio-agent.types.js';

export type StudioAgentReplyLanguage = 'english' | 'hinglish' | 'hindi';

export type StudioAgentIntent =
  | { kind: 'confirm' }
  | { kind: 'cancel' }
  | { kind: 'undo' }
  | { kind: 'new_version' }
  | { kind: 'render_final' }
  | { kind: 'language'; language: string; languageName: string }
  | { kind: 'shorten'; targetSeconds: number | null }
  | { kind: 'lengthen'; targetSeconds: number | null }
  | { kind: 'hook' }
  | { kind: 'cta' }
  | { kind: 'tone'; tone: string }
  | { kind: 'explain_scene'; scene: number | null }
  | { kind: 'swap_broll'; scene: number | null }
  | { kind: 'change_voice' }
  | { kind: 'change_avatar' }
  | { kind: 'change_music' }
  | { kind: 'fix_caption'; from: string | null; to: string | null }
  | { kind: 'unknown' };

const DEVANAGARI = /[ऀ-ॿ]/;
const HINGLISH_WORDS =
  /\b(mein|me|kar|karo|kardo|krdo|kar do|karna|karde|hai|hain|nahi|nhi|thoda|thodi|zyada|jyada|wala|wali|chahiye|kya|ko|aur|bhi|isko|ise|yeh|ye|woh|bana|banao|badlo|badal|hata|lagao|accha|acha|theek|sahi|kyun|kyu|pehle|wapas|abhi|haan|ha|bilkul|chalo|bhai)\b/i;

/** The language the person wrote in: the agent answers in it. */
export function detectReplyLanguage(text: string): StudioAgentReplyLanguage {
  if (DEVANAGARI.test(text)) return 'hindi';
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const hits = words.filter((w) => HINGLISH_WORDS.test(w)).length;
  return hits >= 1 && (hits >= 2 || words.length <= 4) ? 'hinglish' : 'english';
}

/** Language names (English, Hinglish and Hindi spellings) → the script language code. */
const LANGUAGES: { code: string; name: string; re: RegExp }[] = [
  { code: 'hinglish', name: 'Hinglish', re: /\bhinglish\b|हिंग्लिश/i },
  { code: 'hi', name: 'Hindi', re: /\bhindi\b|हिंदी|हिन्दी/i },
  { code: 'en', name: 'English', re: /\benglish\b|\bangrezi\b|\bangreji\b|अंग्रेज़ी|अंग्रेजी|इंग्लिश/i },
  { code: 'gu', name: 'Gujarati', re: /\bgujarati\b|ગુજરાતી|गुजराती/i },
  { code: 'mr', name: 'Marathi', re: /\bmarathi\b|मराठी/i },
  { code: 'bn', name: 'Bengali', re: /\bbengali\b|\bbangla\b|বাংলা|बंगाली/i },
  { code: 'ta', name: 'Tamil', re: /\btamil\b|தமிழ்|तमिल/i },
  { code: 'te', name: 'Telugu', re: /\btelugu\b|తెలుగు|तेलुगु/i },
  { code: 'kn', name: 'Kannada', re: /\bkannada\b|ಕನ್ನಡ|कन्नड़/i },
  { code: 'ml', name: 'Malayalam', re: /\bmalayalam\b|മലയാളം|मलयालम/i },
  { code: 'pa', name: 'Punjabi', re: /\bpunjabi\b|ਪੰਜਾਬੀ|पंजाबी/i },
  { code: 'ur', name: 'Urdu', re: /\burdu\b|اردو|उर्दू/i },
  { code: 'ar', name: 'Arabic', re: /\barabic\b|العربية|अरबी/i },
  { code: 'es', name: 'Spanish', re: /\bspanish\b|español/i },
  { code: 'fr', name: 'French', re: /\bfrench\b|français/i },
  { code: 'pt', name: 'Portuguese', re: /\bportuguese\b|português/i },
  { code: 'ru', name: 'Russian', re: /\brussian\b|русский/i },
  { code: 'zh', name: 'Chinese', re: /\bchinese\b|\bmandarin\b|中文/i },
  { code: 'tr', name: 'Turkish', re: /\bturkish\b|türkçe/i },
  { code: 'id', name: 'Indonesian', re: /\bindonesian\b|bahasa indonesia/i },
  { code: 'vi', name: 'Vietnamese', re: /\bvietnamese\b|tiếng việt/i },
];

/** "make it Hindi", "Hindi mein kar do", "हिंदी में कर दो", "translate to English", "in Gujarati please". */
const LANGUAGE_ASK =
  /\b(mein|me|main|in|into|to)\b|\b(translate|translation|make it|convert|change( the)? language|bhasha|language)\b|में|मे|अनुवाद|भाषा|कर दो|कर दीजिए|बना दो/i;

export function languageAsk(text: string): { code: string; name: string } | null {
  if (!LANGUAGE_ASK.test(text)) return null;
  for (const l of LANGUAGES) if (l.re.test(text)) return { code: l.code, name: l.name };
  return null;
}

const norm = (t: string) => t.toLowerCase().replace(/[.!?,।]+/g, ' ').replace(/\s+/g, ' ').trim();

const CONFIRM =
  /^(yes|yeah|yep|yup|ok|okay|sure|go|go ahead|do it|confirm|confirmed|approve|proceed|haan|han|ha|haa|haan ji|ji haan|ji|theek hai|thik hai|sahi hai|kar do|karo|kardo|chalo|bilkul|done|हाँ|हां|जी|ठीक है|कर दो|चलो|बिलकुल)( (please|pls|ji|kar do|karo|go ahead|do it|chalo|bhai))*$/i;
const CANCEL =
  /^(no|nope|nah|cancel|stop|don't|dont|do not|leave it|skip|rehne do|mat karo|nahi|nahin|nhi|ruk|ruko|abhi nahi|नहीं|मत करो|रहने दो|रुको)( (please|pls|ji|it|bhai|abhi))*$/i;

export const isConfirmText = (text: string) => CONFIRM.test(norm(text));
export const isCancelText = (text: string) => CANCEL.test(norm(text));

const UNDO =
  /\bundo\b|\brevert\b|\broll ?back\b|\bgo back\b|\bput it back\b|\bwapas\b|\bpehle jaisa\b|\bpehle wala\b|\bpichla (change|badlav)\b|\bchange hata\b|वापस|पहले जैसा|पिछला बदलाव|अनडू/i;
const NEW_VERSION =
  /\bnew version\b|\bnaya version\b|\bnayi version\b|\bsave (a |this as a )?version\b|\banother version\b|\bversion (bana|save)|नया वर्ज़न|नया वर्जन/i;
const RENDER =
  /\brender\b|\bexport\b|\bfinal (video|cut|version)?\b|\bfinal bana|\bvideo bana(o| do)\b|\bmake the (final|video)\b|फ़ाइनल|फाइनल|रेंडर/i;
const SCENE_NUM =
  /\b(?:scene|shot|seen|clip|b-?roll|visual)\s*(?:no\.?|number|#)?\s*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:scene|shot|seen|clip)\b|(?:सीन|दृश्य)\s*(\d{1,2})|(\d{1,2})\s*(?:नंबर\s*)?(?:वाला\s*)?(?:सीन|दृश्य)/i;
const EXPLAIN =
  /\bwhy\b|\bkyun\b|\bkyu\b|\bwhat'?s wrong\b|\bkya (problem|dikkat|galat)\b|\blooks? (bad|off|wrong|weird|ugly)\b|\bbura\b|\bkharab\b|\bthik nahi\b|\btheek nahi\b|\baccha nahi\b|क्यों|खराब|अच्छा नहीं|ठीक नहीं/i;
const SWAP =
  /\b(swap|replace|change|badal|badlo|badal do|hatao|hata do|another|different|dusra|doosra|new)\b|बदल|हटा|दूसरा/i;
const VOICE = /\bvoice\b|\bawaaz\b|\baawaz\b|\bawaz\b|\bnarrator\b|\bnarration\b|\bvoiceover\b|आवाज़|आवाज|वॉइस/i;
const AVATAR = /\bavatar\b|\bpresenter\b|\banchor\b|अवतार|प्रेजेंटर/i;
const MUSIC = /\bmusic\b|\bbgm\b|\bsong\b|\bgaana\b|\bgana\b|\bbackground (track|score)\b|संगीत|म्यूज़िक|म्यूजिक|गाना/i;
const CAPTION = /\bcaptions?\b|\bsubtitles?\b|\bsubs\b|कैप्शन|सबटाइटल/i;
const SHORTEN =
  /\bshort(er|en)?\b|\bcut (it )?down\b|\btrim\b|\bless long\b|\bchhota\b|\bchota\b|\bkam kar\b|\bjaldi\b|\btoo long\b|\bbahut lamba\b|छोटा|कम कर/i;
const LENGTHEN = /\blonger\b|\blengthen\b|\bextend\b|\blamba\b|\bbada kar\b|\bmore detail\b|\bthoda aur\b|लंबा|बड़ा कर/i;
const HOOK = /\bhook\b|\bopening\b|\bfirst line\b|\bstart(ing)? line\b|\bshuruaat\b|\bshuru\b|शुरुआत|हुक/i;
const CTA = /\bcta\b|\bcall to action\b|\bending\b|\bend line\b|\blast line\b|\bclosing\b|\baakhri line\b|आखिरी लाइन|सीटीए/i;
const TONES: { tone: string; re: RegExp }[] = [
  { tone: 'funny', re: /\bfunny\b|\bhumou?r\b|\bmazedaar\b|\bmazaak\b|मज़ेदार|मजेदार/i },
  { tone: 'professional', re: /\bprofessional\b|\bformal\b|\bserious\b|प्रोफेशनल|गंभीर/i },
  { tone: 'energetic', re: /\benergetic\b|\bexciting\b|\bhype\b|\bjosh\b|\bpunchy\b|जोश/i },
  { tone: 'emotional', re: /\bemotional\b|\bheartfelt\b|\bbhavuk\b|भावुक/i },
  { tone: 'casual', re: /\bcasual\b|\bfriendly\b|\bdesi\b|\bdosti\b|दोस्ताना/i },
  { tone: 'luxury', re: /\bluxury\b|\bpremium\b|\bclassy\b|प्रीमियम/i },
];
const TONE_ASK = /\btone\b|\bfeel\b|\bmood\b|\bstyle\b|\bmore\b|\bzyada\b|\bjyada\b|\bthoda\b|\bmake it\b|\bbana do\b|\bkar do\b|टोन|बना दो|कर दो/i;

function sceneOf(text: string): number | null {
  const m = text.match(SCENE_NUM);
  const n = m ? Number(m[1] ?? m[2] ?? m[3] ?? m[4]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function secondsOf(text: string): number | null {
  const m = text.match(/(\d{1,3})\s*(s|sec|secs|second|seconds|seconds?|सेकंड)\b/i) ?? text.match(/(\d{1,3})\s*सेकंड/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n >= 5 && n <= 300 ? n : null;
}

/** "change 'helo' to 'hello'", "caption mein helo ko hello kar do". */
function captionFix(text: string): { from: string | null; to: string | null } {
  const q = text.match(/["'“‘]([^"'”’]{1,40})["'”’]\s*(?:to|->|→|ko|को)\s*["'“‘]([^"'”’]{1,40})["'”’]/i);
  if (q) return { from: q[1].trim(), to: q[2].trim() };
  const k = text.match(/\b([\p{L}\p{N}]{1,30})\s+(?:ko|को)\s+([\p{L}\p{N}]{1,30})\s+(?:kar|कर|likh|लिख|bana|बना)/iu);
  if (k) return { from: k[1], to: k[2] };
  const t = text.match(/\b(?:change|fix|replace)\s+([\p{L}\p{N}]{1,30})\s+(?:to|with)\s+([\p{L}\p{N}]{1,30})\b/iu);
  if (t) return { from: t[1], to: t[2] };
  return { from: null, to: null };
}

/** The ask, read without a model. Order matters: the more specific asks first. */
export function parseStudioAgentIntent(raw: string): StudioAgentIntent {
  const text = (raw ?? '').trim();
  if (!text) return { kind: 'unknown' };
  if (isConfirmText(text)) return { kind: 'confirm' };
  if (isCancelText(text)) return { kind: 'cancel' };
  if (UNDO.test(text)) return { kind: 'undo' };
  if (NEW_VERSION.test(text)) return { kind: 'new_version' };
  if (CAPTION.test(text)) {
    const lang = languageAsk(text);
    if (lang) return { kind: 'language', language: lang.code, languageName: lang.name };
    return { kind: 'fix_caption', ...captionFix(text) };
  }
  const lang = languageAsk(text);
  if (lang && !VOICE.test(text)) return { kind: 'language', language: lang.code, languageName: lang.name };
  const scene = sceneOf(text);
  if (scene !== null || /\bscene\b|\bshot\b|सीन/i.test(text)) {
    if (EXPLAIN.test(text) && !/\b(swap|replace|badal|hata)\b/i.test(text)) return { kind: 'explain_scene', scene };
    if (SWAP.test(text)) return { kind: 'swap_broll', scene };
    return { kind: 'explain_scene', scene };
  }
  if (AVATAR.test(text)) return { kind: 'change_avatar' };
  if (VOICE.test(text)) return { kind: 'change_voice' };
  if (MUSIC.test(text)) return { kind: 'change_music' };
  if (HOOK.test(text)) return { kind: 'hook' };
  if (CTA.test(text)) return { kind: 'cta' };
  if (SHORTEN.test(text)) return { kind: 'shorten', targetSeconds: secondsOf(text) };
  if (LENGTHEN.test(text)) return { kind: 'lengthen', targetSeconds: secondsOf(text) };
  if (TONE_ASK.test(text)) {
    for (const t of TONES) if (t.re.test(text)) return { kind: 'tone', tone: t.tone };
  }
  if (RENDER.test(text)) return { kind: 'render_final' };
  return { kind: 'unknown' };
}

// ---------------------------------------------------------------- tools: cost + refresh

/** Tools that spend AI credits, server render time or reach outside: they wait for a confirmed plan. */
export const STUDIO_AGENT_COSTLY_TOOLS = new Set([
  'studio_process_project',
  'studio_regenerate_broll',
  'studio_generate_broll',
  'studio_render_project',
  'studio_make_avatar_clip',
  'studio_translate_video',
  'studio_make_voiceover',
  'studio_handoff_project',
]);

export const isCostlyStudioTool = (name: string) => STUDIO_AGENT_COSTLY_TOOLS.has(name);

/** What the UI refetches after a tool ran. */
export function refreshPartsFor(tool: string): StudioAgentRefreshPart[] {
  switch (tool) {
    case 'agent_edit_script':
    case 'studio_write_script':
    case 'studio_update_script':
      return ['script', 'scenes'];
    case 'studio_update_project':
    case 'studio_set_project_brief':
    case 'studio_set_project_build':
      return ['project', 'script'];
    case 'studio_set_project_voice':
    case 'agent_match_voice':
      return ['voice'];
    case 'studio_set_project_avatar':
    case 'studio_make_avatar_clip':
      return ['avatar'];
    case 'studio_update_timeline':
      return ['timeline', 'captions', 'music', 'preview'];
    case 'agent_fix_caption':
      return ['captions', 'timeline', 'preview'];
    case 'agent_set_music':
      return ['music', 'timeline', 'preview'];
    case 'studio_swap_broll':
    case 'studio_regenerate_broll':
    case 'studio_generate_broll':
    case 'studio_place_project_assets':
      return ['scenes', 'timeline', 'preview'];
    case 'studio_process_project':
      return ['project', 'timeline', 'captions', 'scenes', 'preview'];
    case 'studio_render_project':
      return ['render', 'preview', 'project'];
    case 'studio_save_version':
    case 'studio_restore_version':
    case 'studio_approve_version':
      return ['versions', 'project'];
    case 'studio_translate_video':
      return ['project'];
    case 'studio_apply_comments':
      return ['timeline', 'captions', 'preview', 'versions'];
    case 'agent_undo':
      return ['project', 'script', 'scenes', 'timeline', 'voice', 'avatar', 'captions', 'music', 'preview'];
    default:
      return [];
  }
}

export function mergeRefresh(a: StudioAgentRefreshPart[], b: StudioAgentRefreshPart[]): StudioAgentRefreshPart[] {
  return [...new Set([...a, ...b])];
}

// ---------------------------------------------------------------- recipes

/** What the recipe needs to know about the project. */
export interface StudioAgentProjectFacts {
  /** on_camera | faceless | avatar | pure_ai | keep_edit (the pipeline the video uses). */
  pipeline: string;
  hasScript: boolean;
  hasTimeline: boolean;
  hasFinalVideo: boolean;
  language: string;
  busy: boolean;
}

export interface StudioAgentRecipe {
  /** i18n params of the plan (e.g. the language name). */
  params?: Record<string, string>;
  /** One line for the plan / message, English. */
  summary: string;
  /** Free steps that run at once. */
  now: StudioAgentPlanStep[];
  /** Costly steps: a plan the person confirms (empty = nothing to confirm). */
  plan: StudioAgentPlanStep[];
  /** Why part of the ask cannot be done (English, shown in the reply). */
  note?: string;
}

const step = (tool: string, label: string, args: Record<string, unknown> = {}): StudioAgentPlanStep => ({
  tool,
  label,
  costly: isCostlyStudioTool(tool),
  args,
});

/** Re-make the edit after the script changed, then a preview render. */
function remake(f: StudioAgentProjectFacts): StudioAgentPlanStep[] {
  if (!f.hasTimeline && f.pipeline === 'on_camera') return [];
  const fromStep = f.pipeline === 'faceless' || f.pipeline === 'pure_ai' ? 'narrate' : undefined;
  if (f.pipeline === 'on_camera') return [];
  return [
    step('studio_process_project', 'Re-make the voice, captions and scenes', fromStep ? { fromStep } : {}),
    step('studio_render_project', 'Render a preview', { quality: 'preview' }),
  ];
}

/**
 * The fixed recipe for a known ask, or null when the model must decide (swap a scene, voice,
 * avatar, music, explain a scene, anything unknown). Confirm / cancel / undo are handled by the
 * service, not here.
 */
export function studioAgentRecipe(intent: StudioAgentIntent, f: StudioAgentProjectFacts): StudioAgentRecipe | null {
  switch (intent.kind) {
    case 'language': {
      const label = `Translate the script to ${intent.languageName}`;
      if (f.pipeline === 'on_camera' && f.hasFinalVideo) {
        return {
          params: { language: intent.languageName },
          summary: `Make a ${intent.languageName} copy of the video (dubbed voice and captions)`,
          now: [step('studio_translate_quote', `Price the ${intent.languageName} copy`, { targets: [intent.language] })],
          plan: [step('studio_translate_video', `Dub the video into ${intent.languageName}`, { targets: [intent.language], confirm: true })],
        };
      }
      const now: StudioAgentPlanStep[] = [
        step('agent_edit_script', label, { language: intent.language, instruction: `Translate the whole script to ${intent.languageName}. Keep the meaning, the products, the line ids and the scene ids.` }),
      ];
      if (f.pipeline === 'faceless' || f.pipeline === 'pure_ai' || f.pipeline === 'avatar') {
        now.push(step('agent_match_voice', `Pick a ${intent.languageName} voice`, { language: intent.language }));
      }
      const plan = f.pipeline === 'avatar'
        ? [step('studio_make_avatar_clip', 'Make the avatar speak the new script'), step('studio_render_project', 'Render a preview', { quality: 'preview' })]
        : remake(f);
      return {
        params: { language: intent.languageName },
        summary: `Make it ${intent.languageName}: script, captions and voice, then re-render`,
        now,
        plan,
        note: f.pipeline === 'on_camera' && f.hasTimeline
          ? 'The recorded takes stay in their language: record the new script again, or render first and make a dubbed copy.'
          : undefined,
      };
    }
    case 'shorten':
    case 'lengthen': {
      const secs = intent.targetSeconds;
      const instruction = intent.kind === 'shorten'
        ? `Make the script shorter${secs ? ` (about ${secs} seconds)` : ' (about a third shorter)'}: keep the hook, the key product facts and the call to action.`
        : `Make the script longer${secs ? ` (about ${secs} seconds)` : ' (about a third longer)'} with real details only; never invent prices or offers.`;
      return {
        summary: intent.kind === 'shorten' ? 'Shorten the script and re-make the video' : 'Lengthen the script and re-make the video',
        now: [step('agent_edit_script', intent.kind === 'shorten' ? 'Shorten the script' : 'Lengthen the script', { instruction, ...(secs ? { targetSeconds: secs } : {}) })],
        plan: remake(f),
      };
    }
    case 'hook':
      return {
        summary: 'Write a stronger hook and re-make the video',
        now: [step('agent_edit_script', 'Rewrite the hook', { instruction: 'Rewrite only the hook (the first line) so it stops the scroll in the first 2 seconds. Keep every other line.' })],
        plan: remake(f),
      };
    case 'cta':
      return {
        summary: 'Write a new call to action and re-make the video',
        now: [step('agent_edit_script', 'Rewrite the call to action', { instruction: 'Rewrite only the call to action (the last line and the end card button) so it is clear and specific. Keep every other line.' })],
        plan: remake(f),
      };
    case 'tone':
      return {
        params: { tone: intent.tone },
        summary: `Make the tone ${intent.tone} and re-make the video`,
        now: [step('agent_edit_script', `Change the tone to ${intent.tone}`, { instruction: `Rewrite the script in a ${intent.tone} tone. Keep the facts, products, length, line ids and scene ids.` })],
        plan: remake(f),
      };
    case 'render_final':
      if (!f.hasTimeline) return null;
      return {
        summary: 'Render the final 1080p video',
        now: [],
        plan: [step('studio_render_project', 'Render the final video', { quality: 'final' })],
      };
    case 'new_version':
      if (!f.hasTimeline) return { summary: 'Save a new version', now: [], plan: [], note: 'A version needs the edit: make the video first.' };
      return { summary: 'Save a new version', now: [step('studio_save_version', 'Save a new version', { note: 'Saved from the chat' })], plan: [] };
    default:
      return null;
  }
}
