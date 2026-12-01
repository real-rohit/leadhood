/**
 * Turns an uploaded skill (zip files, one SKILL.md or a text file) into the editable parts of a
 * skill, and cleans a skill draft from the web / MCP. Pure: no storage, no AI.
 */
import { randomUUID } from 'node:crypto';
import {
  SKILL_LIMITS,
  STUDIO_SKILL_ASSET_ROLES,
  STUDIO_SKILL_SOURCES,
  type StudioSkillAsset,
  type StudioSkillAssetRole,
  type StudioSkillDoc,
  type StudioSkillDraft,
  type StudioSkillPromptTemplate,
  type StudioSkillSource,
} from './studio-skill.types.js';
import type { ZipReadResult } from './studio-skill-zip.util.js';
import { cleanAutoEdit } from './studio-skill-auto-edit.util.js';

const LIST_ITEM = /^\s*(?:[-*+•]|\d{1,2}[.)])\s+(.+?)\s*$/;
const SLOT = /\[([A-Z0-9][A-Z0-9 _/&'-]{0,40})\]/g;

export function slugify(raw: string): string {
  return (
    String(raw ?? '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'skill'
  );
}

/** `[BRACKET]` slots of a template, in order, without duplicates. */
export function templateSlots(body: string): string[] {
  const out: string[] = [];
  for (const m of String(body ?? '').matchAll(SLOT)) {
    const s = m[1].trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(0, 20);
}

/** `---\nkey: value\n---` at the top. */
export function parseFrontmatter(text: string): {
  meta: Record<string, string>;
  body: string;
} {
  const m = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line.trim());
    if (kv) meta[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, '').trim();
  }
  return { meta, body: text.slice(m[0].length) };
}

interface MdSection {
  heading: string;
  lines: string[];
}

function sections(body: string): MdSection[] {
  const out: MdSection[] = [{ heading: '', lines: [] }];
  for (const line of body.split('\n')) {
    // "## Output (in order)" or a bold / plain label line "Output (in order):".
    const h =
      /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line) ??
      /^\s*\*{0,2}([A-Z][^:*\n]{2,60}):\*{0,2}\s*$/.exec(line);
    if (h) out.push({ heading: h[1].trim(), lines: [] });
    else out[out.length - 1].lines.push(line);
  }
  return out;
}

function listItems(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const m = LIST_ITEM.exec(line);
    if (m) out.push(m[1].replace(/\*\*/g, '').trim());
    else if (out.length && /^\s{2,}\S/.test(line)) {
      out[out.length - 1] = `${out[out.length - 1]} ${line.trim()}`;
    }
  }
  return out.filter(Boolean);
}

type Bucket = 'output' | 'qa' | 'variety' | 'rules' | null;

function bucketOf(heading: string): Bucket {
  const h = heading.toLowerCase();
  if (/\boutput\b/.test(h)) return 'output';
  if (/\bqa\b|checklist|quality check/.test(h)) return 'qa';
  if (/variety|vary|rotation/.test(h)) return 'variety';
  if (/rule|brand|never|do not|don't|guardrail/.test(h)) return 'rules';
  return null;
}

const uniq = (items: string[], max: number = SKILL_LIMITS.listItems) => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = raw.replace(/\s+/g, ' ').trim().slice(0, SKILL_LIMITS.listItemChars);
    const k = item.toLowerCase();
    if (item && !seen.has(k)) {
      seen.add(k);
      out.push(item);
    }
    if (out.length >= max) break;
  }
  return out;
};

export interface ParsedSkillText {
  name: string;
  description: string;
  instructions: string;
  outputSteps: string[];
  qaChecklist: string[];
  varietyRules: string[];
  brandRules: string[];
}

/** One SKILL.md (or a markdown / text file read like one). */
export function parseSkillMarkdown(text: string, fallbackName = 'New skill'): ParsedSkillText {
  const { meta, body } = parseFrontmatter(String(text ?? ''));
  const out: ParsedSkillText = {
    name: (meta.name || '').slice(0, SKILL_LIMITS.nameChars),
    description: (meta.description || '').slice(0, SKILL_LIMITS.descriptionChars),
    instructions: body.trim().slice(0, SKILL_LIMITS.instructionsChars),
    outputSteps: [],
    qaChecklist: [],
    varietyRules: [],
    brandRules: [],
  };
  for (const s of sections(body)) {
    const bucket = bucketOf(s.heading);
    const items = listItems(s.lines);
    if (bucket === 'output') out.outputSteps.push(...items);
    else if (bucket === 'qa') out.qaChecklist.push(...items);
    else if (bucket === 'variety') out.varietyRules.push(...items);
    else if (bucket === 'rules') out.brandRules.push(...items);
    if (!out.name && s.heading && !bucket) out.name = s.heading.slice(0, SKILL_LIMITS.nameChars);
  }
  // Inline "variety" / "never let AI" sentences anywhere count too.
  for (const line of body.split('\n')) {
    const item = (LIST_ITEM.exec(line)?.[1] ?? line).trim();
    if (/never let (the )?ai|use only the real|never generate/i.test(item)) out.brandRules.push(item);
    if (/different (theme|colou?rs?|caption|music).*(last|previous)/i.test(item)) out.varietyRules.push(item);
  }
  if (!out.description) {
    const first = body.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#') && !LIST_ITEM.test(l));
    out.description = (first ?? '').slice(0, SKILL_LIMITS.descriptionChars);
  }
  out.name = out.name || fallbackName;
  out.outputSteps = uniq(out.outputSteps);
  out.qaChecklist = uniq(out.qaChecklist);
  out.varietyRules = uniq(out.varietyRules);
  out.brandRules = uniq(out.brandRules);
  return out;
}

/** `=== A. STUDIO BACKGROUND ===` sections of a prompt template file; a RULES section gives rules. */
export function parsePromptTemplates(text: string): {
  templates: StudioSkillPromptTemplate[];
  rules: string[];
} {
  const lines = String(text ?? '').split('\n');
  const parts: Array<{ title: string; lines: string[] }> = [];
  let current: { title: string; lines: string[] } | null = null;
  for (const line of lines) {
    const h = /^\s*={2,}\s*(.+?)\s*={2,}\s*$/.exec(line);
    const rulesHead = /^\s*(RULES|GLOBAL RULES)\s*:?\s*$/i.exec(line);
    if (h || rulesHead) {
      current = { title: (h ? h[1] : rulesHead![1]).trim(), lines: [] };
      parts.push(current);
    } else if (current) current.lines.push(line);
  }
  const templates: StudioSkillPromptTemplate[] = [];
  const rules: string[] = [];
  for (const part of parts) {
    if (/^(global )?rules\b/i.test(part.title)) {
      rules.push(...listItems(part.lines));
      continue;
    }
    const body = part.lines.join('\n').trim().slice(0, SKILL_LIMITS.templateChars);
    if (!body) continue;
    const title = part.title.replace(/^[A-Z][.)]\s*/, '').slice(0, 200);
    templates.push({
      id: slugify(part.title).slice(0, 60),
      title: title.charAt(0) + title.slice(1).toLowerCase(),
      body,
      slots: templateSlots(body),
    });
    if (templates.length >= SKILL_LIMITS.templates) break;
  }
  return { templates, rules: uniq(rules) };
}

export function assetRoleFor(path: string): StudioSkillAssetRole {
  const n = path.toLowerCase().split('/').pop() ?? '';
  if (/logo/.test(n)) return 'logo';
  if (/end[-_ ]?card|outro|endscreen|end[-_ ]?screen/.test(n)) return 'end_card';
  if (/screen|shot|app|dashboard|ui/.test(n)) return 'screenshot';
  return 'other';
}

/** Draft from a read zip; `assetKeys` maps an image path to its stored key (set by the service). */
export function skillDraftFromZip(
  zip: ZipReadResult,
  assetKeys: Record<string, string>,
): { draft: StudioSkillDraft; notes: string[] } {
  const notes: string[] = [];
  const skillMd =
    zip.texts.find((t) => t.path.toLowerCase() === 'skill.md') ??
    zip.texts.find((t) => /(^|\/)skill\.md$/i.test(t.path));
  if (!skillMd) notes.push('No SKILL.md in the zip: the first text file was used for the name.');
  const main = parseSkillMarkdown(
    skillMd?.text ?? zip.texts[0]?.text ?? '',
    'New skill',
  );
  const templates: StudioSkillPromptTemplate[] = [];
  const rules = [...main.brandRules];
  const docs: StudioSkillDoc[] = [];
  const qa = [...main.qaChecklist];
  const variety = [...main.varietyRules];
  for (const file of zip.texts) {
    if (file === skillMd) continue;
    const parsed = parsePromptTemplates(file.text);
    if (parsed.templates.length) {
      templates.push(...parsed.templates);
      rules.push(...parsed.rules);
      continue;
    }
    if (parsed.rules.length) rules.push(...parsed.rules);
    const md = parseSkillMarkdown(file.text, file.path);
    qa.push(...md.qaChecklist);
    variety.push(...md.varietyRules);
    if (docs.length < SKILL_LIMITS.docs) {
      docs.push({
        path: file.path.slice(0, 200),
        title: file.path.split('/').pop()!.replace(/\.(md|markdown|txt|json)$/i, '').replace(/[_-]+/g, ' ').trim(),
        content: file.text.slice(0, SKILL_LIMITS.docChars),
      });
    } else notes.push(`Skipped ${file.path}: at most ${SKILL_LIMITS.docs} extra text files.`);
  }
  const assets: StudioSkillAsset[] = zip.images
    .filter((img) => assetKeys[img.path])
    .slice(0, SKILL_LIMITS.assets)
    .map((img) => ({
      id: randomUUID(),
      key: assetKeys[img.path],
      name: img.path.split('/').pop()!.slice(0, 120),
      role: assetRoleFor(img.path),
      mime: img.mime === 'image/svg+xml' ? 'image/png' : img.mime,
      bytes: img.data.length,
    }));
  for (const s of zip.skipped) notes.push(`Skipped ${s.path}: ${s.reason}.`);
  const draft = cleanSkillDraft({
    name: main.name,
    slug: slugify(main.name),
    description: main.description,
    source: 'zip',
    instructions: main.instructions,
    outputSteps: main.outputSteps,
    promptTemplates: templates,
    brandRules: rules,
    qaChecklist: qa,
    varietyRules: variety,
    docs,
    assets,
  });
  return { draft, notes };
}

/** Draft from one SKILL.md or a plain text / markdown file. */
export function skillDraftFromText(text: string, fileName = 'SKILL.md'): StudioSkillDraft {
  const md = parseSkillMarkdown(text, fileName.replace(/\.(md|markdown|txt|json)$/i, '') || 'New skill');
  const t = parsePromptTemplates(text);
  return cleanSkillDraft({
    ...md,
    slug: slugify(md.name),
    source: 'markdown',
    promptTemplates: t.templates,
    brandRules: [...md.brandRules, ...t.rules],
    docs: [],
    assets: [],
  });
}

const str = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max) : '';
const strList = (v: unknown, max: number = SKILL_LIMITS.listItems) =>
  uniq(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [], max);

/**
 * A skill draft from untrusted input (web form, MCP, parse result): known keys, text limits.
 * Asset keys are checked by the service (they must be this org's skill files).
 */
export function cleanSkillDraft(raw: unknown): StudioSkillDraft {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = str(r.name, SKILL_LIMITS.nameChars) || 'New skill';
  const source = STUDIO_SKILL_SOURCES.includes(r.source as StudioSkillSource)
    ? (r.source as StudioSkillSource)
    : 'manual';
  const templates = (Array.isArray(r.promptTemplates) ? r.promptTemplates : [])
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
    .slice(0, SKILL_LIMITS.templates)
    .map((t, i) => {
      const body = str(t.body, SKILL_LIMITS.templateChars);
      const title = str(t.title, 200) || `Template ${i + 1}`;
      return {
        id: slugify(str(t.id, 60) || title).slice(0, 60),
        title,
        body,
        slots: templateSlots(body),
      };
    })
    .filter((t) => t.body);
  const docs = (Array.isArray(r.docs) ? r.docs : [])
    .filter((d): d is Record<string, unknown> => !!d && typeof d === 'object')
    .slice(0, SKILL_LIMITS.docs)
    .map((d) => ({
      path: str(d.path, 200),
      title: str(d.title, 200) || str(d.path, 200) || 'Notes',
      content: str(d.content, SKILL_LIMITS.docChars),
    }))
    .filter((d) => d.content);
  const assets = (Array.isArray(r.assets) ? r.assets : [])
    .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
    .slice(0, SKILL_LIMITS.assets)
    .map((a) => ({
      id: /^[0-9a-f-]{36}$/i.test(String(a.id)) ? String(a.id) : randomUUID(),
      key: str(a.key, 500),
      name: str(a.name, 120) || 'image',
      role: STUDIO_SKILL_ASSET_ROLES.includes(a.role as StudioSkillAssetRole)
        ? (a.role as StudioSkillAssetRole)
        : 'other',
      mime: ['image/png', 'image/jpeg', 'image/webp'].includes(String(a.mime)) ? String(a.mime) : 'image/png',
      bytes: Math.max(0, Math.round(Number(a.bytes) || 0)),
    }))
    .filter((a) => a.key);
  return {
    name,
    slug: slugify(str(r.slug, 80) || name),
    description: str(r.description, SKILL_LIMITS.descriptionChars),
    source,
    instructions: str(r.instructions, SKILL_LIMITS.instructionsChars),
    outputSteps: strList(r.outputSteps),
    promptTemplates: templates,
    brandRules: strList(r.brandRules),
    qaChecklist: strList(r.qaChecklist),
    varietyRules: strList(r.varietyRules),
    docs,
    assets,
    autoEdit: cleanAutoEdit(r.autoEdit),
  };
}
