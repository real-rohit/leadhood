/**
 * Skills + reference styles + variety memory → the guidance every AI step gets
 * (docs/video-studio/skills-references-review.md §1, §3). Pure, so it is spec'd.
 * Also: @product mentions in brief / script / comments, and a pasted script made into lines.
 */
import type { StudioSkillView } from './skills/studio-skill.types.js';
import type { StyleProfile } from './references/studio-style-profile.util.js';
import { NEVER_COPY_RULE } from './references/studio-style-profile.util.js';

/** What one approved video used, per skill (studio_skill_variety.picks). */
export interface StudioVarietyPicks {
  theme?: string | null;
  captionStyle?: string | null;
  captionColours?: string[];
  music?: string | null;
  prompts?: string[];
  /** The background behind the speaker (auto edit: "ai:<prompt>", "library:<id>", "blur"). */
  background?: string | null;
}

export interface StudioGuidanceInput {
  skills: StudioSkillView[];
  references: Array<{ title: string; profile: StyleProfile }>;
  /** Newest first, per skill id. */
  variety?: Record<string, StudioVarietyPicks[]>;
  /** The person's own words for this video: they lead the script, the scenes and the checks. */
  instructions?: string | null;
}

export interface StudioGuidance {
  /** For brainstorm and the script writer. */
  scriptRules: string[];
  /** Added to every AI scene prompt (Flow, Veo, fal, pictures). */
  sceneRules: string[];
  /** A prompt template from the skill to follow for AI scenes, if any. */
  sceneTemplate: string | null;
  /** For the post caption. */
  captionRules: string[];
  /** Music tracks the last videos of these skills used. */
  avoidMusic: string[];
  /** QA items: each skill checklist item and brand rule, with where it comes from. */
  qa: Array<{ item: string; source: string }>;
  /** True when any skill or reference is picked. */
  active: boolean;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const MAX_SCRIPT_RULE_CHARS = 9000;

function capTotal(lines: string[], max: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const l of lines) {
    if (used + l.length > max) break;
    out.push(l);
    used += l.length;
  }
  return out;
}

function lastPicksLine(picks: StudioVarietyPicks[] | undefined): string | null {
  if (!picks?.length) return null;
  const recent = picks.slice(0, 3);
  const parts = new Set<string>();
  for (const p of recent) {
    if (p.theme) parts.add(`look "${p.theme}"`);
    if (p.captionStyle) parts.add(`caption style "${p.captionStyle}"`);
    for (const c of p.captionColours ?? []) parts.add(`colour ${c}`);
    if (p.music) parts.add(`music "${p.music}"`);
    if (p.background) parts.add(`background "${p.background.replace(/^ai:/, '')}"`);
  }
  if (!parts.size) return null;
  return `The last videos with this skill used ${[...parts].slice(0, 10).join(', ')}: pick something different.`;
}

/** Picks a skill template for AI scenes: a cutaway / scene / clip one first, never a logo reveal. */
export function sceneTemplateOf(skills: StudioSkillView[]): string | null {
  for (const s of skills) {
    const t =
      s.promptTemplates.find((x) => /cutaway|scene|clip|b-?roll|shot/i.test(x.title) && !/logo/i.test(x.title)) ??
      s.promptTemplates.find((x) => !/logo|background/i.test(x.title));
    if (t) return clip(t.body, 1200);
  }
  return null;
}

export function buildGuidance(input: StudioGuidanceInput): StudioGuidance {
  const script: string[] = [];
  const scene: string[] = [];
  const caption: string[] = [];
  const qa: Array<{ item: string; source: string }> = [];
  const avoidMusic = new Set<string>();
  const asked = (input.instructions ?? '').replace(/\s+/g, ' ').trim();
  if (asked) {
    script.push(`The person asks for this video: ${clip(asked, 1500)}`);
    scene.push(`The person asks: ${clip(asked, 600)}`);
    caption.push(`The person asks: ${clip(asked, 300)}`);
    qa.push({ item: clip(asked, 300), source: "the person's request" });
  }
  for (const s of input.skills) {
    script.push(`Skill "${s.name}": ${clip(s.description || '', 300)}`);
    if (s.instructions) script.push(`${s.name} instructions: ${clip(s.instructions.replace(/\s+/g, ' '), 2500)}`);
    if (s.outputSteps.length) script.push(`${s.name} plan order: ${s.outputSteps.map((x, i) => `${i + 1}) ${clip(x, 120)}`).join(' ')}`);
    const rules = [...s.brandRules, ...s.learnedRules.map((r) => r.text)];
    for (const r of rules) script.push(`Rule: ${clip(r, 300)}`);
    for (const r of rules) scene.push(clip(r, 240));
    for (const r of s.varietyRules) script.push(`Variety: ${clip(r, 240)}`);
    const last = lastPicksLine(input.variety?.[s.id]);
    if (last && s.varietyRules.length) script.push(last);
    for (const p of input.variety?.[s.id] ?? []) if (p.music) avoidMusic.add(p.music);
    for (const item of s.qaChecklist) qa.push({ item, source: s.name });
    for (const r of rules) qa.push({ item: r, source: `${s.name} rule` });
    if (s.assets.some((a) => a.role === 'logo'))
      scene.push('Never draw a logo: the real logo file is placed by the editor.');
  }
  for (const r of input.references) {
    script.push(`Reference style "${r.title}": ${r.profile.rules.filter((x) => x !== NEVER_COPY_RULE).join(' ')}`);
    if (r.profile.look.grade) scene.push(`Look like: ${r.profile.look.grade}.`);
    if (r.profile.cameraMoves.length) scene.push(`Camera moves in this style: ${r.profile.cameraMoves.join(', ')}.`);
    if (r.profile.captions.position !== 'none')
      caption.push(`Caption style of the reference: ${r.profile.captions.position}${r.profile.captions.casing === 'upper' ? ', upper case' : ''}.`);
  }
  if (input.references.length) {
    script.push(NEVER_COPY_RULE);
    scene.push(NEVER_COPY_RULE);
  }
  for (const s of input.skills) {
    if (/hashtag|caption/i.test(s.outputSteps.join(' ')))
      caption.push(`Follow the caption step of "${s.name}".`);
  }
  return {
    scriptRules: capTotal([...new Set(script)], MAX_SCRIPT_RULE_CHARS),
    sceneRules: [...new Set(scene)].slice(0, 12),
    sceneTemplate: sceneTemplateOf(input.skills),
    captionRules: [...new Set([...caption, ...input.skills.flatMap((s) => s.brandRules.slice(0, 3))])].slice(0, 8),
    avoidMusic: [...avoidMusic],
    qa: dedupeQa(qa),
    active: input.skills.length + input.references.length > 0 || !!asked,
  };
}

function dedupeQa(items: Array<{ item: string; source: string }>) {
  const seen = new Set<string>();
  return items
    .filter((x) => {
      const k = x.item.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 40);
}

// ---------------------------------------------------------------- @product mentions

/** `@[Alaska Granite](product:<uuid>)`: what the web inserts for an @product chip. */
const MENTION = /@\[([^\]\n]{1,120})\]\(product:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

export function parseProductMentions(text: string | null | undefined): {
  productIds: string[];
  plain: string;
} {
  const ids: string[] = [];
  const plain = String(text ?? '').replace(MENTION, (_m, name: string, id: string) => {
    const lower = id.toLowerCase();
    if (!ids.includes(lower)) ids.push(lower);
    return name;
  });
  return { productIds: ids, plain };
}

// ---------------------------------------------------------------- the person's own script

/** A production label at the start of a sentence: "Scene:", "SFX:", "Pop-up Icon:", "Shot 3 -". */
const DIRECTION_LABEL =
  /^\s*[[(]?\s*(?:scene|shot|visuals?|pop-?up(?:\s+icons?)?|icons?|transitions?|sfx|sound\s*effects?|music|bgm|camera(?:\s+move(?:ment)?)?|b-?roll|on-?screen(?:\s+text)?|text\s+overlay|overlay|graphics?|animation|cut\s+to|angle|stage\s+directions?|background|lighting)\s*\d*\s*(?::|\s[-–—]\s)/i;
/** Where the spoken words start in a brief: "... matching this voiceover script:", "Voiceover:". */
const SPOKEN_MARKER =
  /(?:\b(?:voice[\s-]?over|narration|dialogues?|spoken\s+(?:text|words|lines))(?:\s+(?:script|text|lines?))?|\b(?:this|the\s+following|below)\s+script|^\s*(?:vo|v\.o\.|script|narrator))\s*:/im;
/** "Create a 30-second vertical video…", "Avoid slow motion; keep every cut snappy…". */
const BRIEF_VERB =
  /^\s*(?:create|make|generate|produce|visuali[sz]e|avoid|keep|use|add|include|show|ensure|speak|film|shoot|design|render|style|do\s+not|don'?t)\b/i;
const BRIEF_WORD =
  /\b(?:video|scenes?|transitions?|sfx|sound\s+effects?|icons?|cuts?|camera|aspect\s+ratio|9:16|16:9|1:1|4:5|vertical|slow[\s-]?motion|b-?roll|voice[\s-]?over|tone|aesthetic|lighting|well-lit|frames?|segments?|animat\w*|music|captions?|subtitles?)\b/i;

/**
 * A pasted text split into what is said and what only guides the video. People paste a whole
 * production brief ("Create a 30-second video… Speak in Hindi matching this voiceover script: …
 * Scene: … SFX: … Transition: …") as their script; every direction was counted as spoken and a
 * 30 s video showed 193 s (Stone eXpert, 2026-11-22). A text with no directions comes back as is.
 */
export function splitScriptDirections(text: string): { spoken: string; directions: string } {
  const clean = (text ?? '').replace(/\r/g, '');
  const directions: string[] = [];
  let body = clean;
  const marker = SPOKEN_MARKER.exec(clean);
  if (marker) {
    const before = clean.slice(0, marker.index + marker[0].length).trim();
    // Only a real brief before the marker moves out ("Script:" on top of a script keeps nothing).
    if (before.replace(/^\s*(?:vo|v\.o\.|script|narrator|voice[\s-]?over)\s*:\s*$/i, '').trim()) directions.push(before);
    body = clean.slice(marker.index + marker[0].length);
  }
  const rows = body.split('\n');
  const labelled = rows.flatMap((r) => r.split(/(?<=[.!?।])\s+/)).filter((s) => DIRECTION_LABEL.test(s)).length;
  const brief = !!marker || labelled >= 2;
  const spokenRows: string[] = [];
  let prevDirection = false;
  let prevOpen = false; // the previous piece ended mid-sentence (no . ! ? :)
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
  // Nothing left to say: keep the text, a wrong guess must never empty the script.
  if (!spoken || !directions.length) return { spoken: clean.trim(), directions: '' };
  return { spoken, directions: directions.join('\n').trim() };
}

/**
 * A pasted script as teleprompter lines (no AI): one line per sentence or row, long ones split at
 * about 14 words, first = hook, last = call to action. The normaliser gives ids and timings.
 */
export function userScriptLines(text: string): string[] {
  const rows = splitScriptDirections(parseProductMentions(text).plain)
    .spoken
    // Delivery directions ("[pause]", "[lowering their voice]") are not spoken words. Removed
    // before splitting: one split across two lines was spoken and shown in the captions
    // (owner report 2026-11-20). Leading [00:12] timestamps are handled per row below.
    .replace(/\[(?![0-9:.\s-]+\])[^\]\n]{1,80}\]/g, ' ')
    .split('\n')
    .map((r) => r.replace(/^\s*(?:[-*•]|\d+[.)]|\[[0-9:.\s-]+\])\s*/, '').trim())
    .filter(Boolean);
  const lines: string[] = [];
  for (const row of rows) {
    for (const sentence of row.split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/)) {
      const words = sentence.trim().split(/\s+/).filter(Boolean);
      for (let i = 0; i < words.length; i += 14) lines.push(words.slice(i, i + 14).join(' '));
    }
  }
  return lines.slice(0, 80);
}
