import { deflateRawSync } from 'node:zlib';
import * as zlib from 'node:zlib';
import {
  SkillZipError,
  readSkillZip,
  safeZipPath,
  DEFAULT_ZIP_LIMITS,
} from './studio-skill-zip.util.js';
import {
  cleanSkillDraft,
  parsePromptTemplates,
  skillDraftFromText,
  skillDraftFromZip,
  templateSlots,
} from './studio-skill-parse.util.js';
import { starterSkills } from './studio-skill-starters.js';

// ---------------------------------------------------------------- tiny zip writer (tests only)

interface FakeEntry {
  name: string;
  data: Buffer;
  method?: 0 | 8;
  /** Lie about the unpacked size in the headers. */
  declaredSize?: number;
  encrypted?: boolean;
  symlink?: boolean;
}

function crc(data: Buffer): number {
  const fn = (zlib as unknown as { crc32?: (d: Buffer) => number }).crc32;
  if (fn) return fn(data) >>> 0;
  let c = ~0;
  for (const b of data) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function makeZip(entries: FakeEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(e.data) : e.data;
    const name = Buffer.from(e.name, 'utf8');
    const size = e.declaredSize ?? e.data.length;
    const flags = e.encrypted ? 1 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc(e.data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(e.symlink ? (3 << 8) | 20 : 20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(flags, 8);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt32LE(crc(e.data), 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(size, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(e.symlink ? (0xa1ff << 16) >>> 0 : 0, 38);
    cen.writeUInt32LE(offset, 42);
    centrals.push(cen, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 7),
]);

// ---------------------------------------------------------------- the owner's skill zip, rebuilt

const SKILL_MD = `---
name: ventaiq-flow-reel
description: Talking-head reel for Leadhood with Google Flow 3D cutaways and the real logo.
---

# Leadhood Flow Reel

Turn one raw talking-head take into a 30-45 second reel.

## Output (in order)

1. Variety pick: theme, colours, caption style and music, different from the last video
2. Trim list of the raw take (in / out times)
3. Clean script with timings
4. Beat sheet table \`line | seconds | on screen | type | SFX\`
5. Flow prompts for every cutaway
6. Assembly notes
7. Caption + hashtags
8. QA checklist
9. Cost log

## Brand rules

- Use only the real logo and app screenshots from assets/
- Never let AI generate a logo, text, numbers or dashboards

## QA checklist

- Hook in the first 2 seconds
- Captions never cover the face
- Logo reveal uses the real logo as the start frame

## Variety

- Different theme, colours, caption style and music from the last video
`;

const TEMPLATES_TXT = `Leadhood Flow prompt templates

=== A. STUDIO BACKGROUND ===
A clean [THEME] studio background in [COLOUR 1] and [COLOUR 2], soft light, no text.

=== B. 3D CUTAWAY CLIP ===
An 8-second 3D animation of [IDEA], glossy materials, [COLOUR 1] accents, slow orbit, no text, no numbers.

=== C. LOGO REVEAL (Frames to video, start frame = logo) ===
Start frame is the real logo. The logo [REVEAL STYLE] onto a [THEME] background. Do not change the logo.

RULES
- Never type text, numbers or a logo into a prompt
- Always use the real screenshot as the start frame for app shots
`;

function ownerZip(): Buffer {
  return makeZip([
    { name: 'ventaiq-flow-reel/SKILL.md', data: Buffer.from(SKILL_MD) },
    { name: 'ventaiq-flow-reel/2_Flow_Prompt_Templates.txt', data: Buffer.from(TEMPLATES_TXT) },
    { name: 'ventaiq-flow-reel/README_Team_Workflow.md', data: Buffer.from('# Team workflow\n\n1. Record\n2. Upload\n3. Review') },
    { name: 'ventaiq-flow-reel/1_Gemini_Gem_Instructions.txt', data: Buffer.from('You are the reel planner. Follow SKILL.md.') },
    { name: 'ventaiq-flow-reel/assets/logo.png', data: PNG },
    { name: 'ventaiq-flow-reel/assets/app_dashboard.png', data: PNG, method: 0 },
    { name: 'ventaiq-flow-reel/assets/app_inbox.png', data: PNG },
    { name: '__MACOSX/ventaiq-flow-reel/._SKILL.md', data: Buffer.from('junk') },
  ]);
}

describe('readSkillZip + skillDraftFromZip (owner fixture)', () => {
  const zip = readSkillZip(ownerZip());
  const keys = Object.fromEntries(zip.images.map((i) => [i.path, `studio/org/skills/pending/t/${i.path}`]));
  const { draft, notes } = skillDraftFromZip(zip, keys);

  it('strips the top folder and skips __MACOSX', () => {
    expect(zip.texts.map((t) => t.path).sort()).toEqual([
      '1_Gemini_Gem_Instructions.txt',
      '2_Flow_Prompt_Templates.txt',
      'README_Team_Workflow.md',
      'SKILL.md',
    ]);
    expect(zip.images.map((i) => i.path)).toHaveLength(3);
  });

  it('reads the frontmatter and the 9 output steps in order', () => {
    expect(draft.name).toBe('ventaiq-flow-reel');
    expect(draft.slug).toBe('ventaiq-flow-reel');
    expect(draft.source).toBe('zip');
    expect(draft.description).toMatch(/Google Flow/);
    expect(draft.outputSteps).toHaveLength(9);
    expect(draft.outputSteps[0]).toMatch(/^Variety pick/);
    expect(draft.outputSteps[3]).toMatch(/line \| seconds \| on screen \| type \| SFX/);
    expect(draft.outputSteps[8]).toBe('Cost log');
  });

  it('reads the three Flow prompt templates with their slots and the RULES list', () => {
    expect(draft.promptTemplates.map((t) => t.id)).toEqual([
      'a-studio-background',
      'b-3d-cutaway-clip',
      'c-logo-reveal-frames-to-video-start-frame-logo',
    ]);
    expect(draft.promptTemplates[0].slots).toEqual(['THEME', 'COLOUR 1', 'COLOUR 2']);
    expect(draft.promptTemplates[2].body).toMatch(/real logo/);
    expect(draft.brandRules).toEqual(
      expect.arrayContaining([
        'Never let AI generate a logo, text, numbers or dashboards',
        'Never type text, numbers or a logo into a prompt',
      ]),
    );
  });

  it('keeps QA, variety, the other text files as docs and the images with roles', () => {
    expect(draft.qaChecklist).toContain('Hook in the first 2 seconds');
    expect(draft.varietyRules[0]).toMatch(/Different theme/);
    expect(draft.docs.map((d) => d.path).sort()).toEqual([
      '1_Gemini_Gem_Instructions.txt',
      'README_Team_Workflow.md',
    ]);
    const roles = Object.fromEntries(draft.assets.map((a) => [a.name, a.role]));
    expect(roles).toEqual({
      'logo.png': 'logo',
      'app_dashboard.png': 'screenshot',
      'app_inbox.png': 'screenshot',
    });
    expect(notes.join(' ')).not.toMatch(/SKILL\.md/);
  });
});

describe('readSkillZip refuses unsafe zips', () => {
  it('refuses path traversal and absolute paths', () => {
    expect(() =>
      readSkillZip(makeZip([{ name: '../../etc/passwd.txt', data: Buffer.from('x') }])),
    ).toThrow(SkillZipError);
    expect(() =>
      readSkillZip(makeZip([{ name: '/abs/SKILL.md', data: Buffer.from('x') }])),
    ).toThrow(/Unsafe/);
    expect(() =>
      readSkillZip(makeZip([{ name: 'a\\..\\b.md', data: Buffer.from('x') }])),
    ).toThrow(/Unsafe/);
    expect(safeZipPath('C:/x.md')).toBeNull();
    expect(safeZipPath('ok/./SKILL.md')).toBe('ok/SKILL.md');
  });

  it('skips scripts, html, svg, fake images and symlinks; never keeps them', () => {
    const r = readSkillZip(
      makeZip([
        { name: 'SKILL.md', data: Buffer.from('---\nname: x\n---\nhi') },
        { name: 'run.sh', data: Buffer.from('rm -rf /') },
        { name: 'index.html', data: Buffer.from('<script>alert(1)</script>') },
        { name: 'assets/logo.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') },
        { name: 'assets/fake.svg', data: Buffer.from('#!/bin/sh') },
        { name: 'assets/fake.png', data: Buffer.from('MZ not a png at all') },
        { name: 'assets/link.png', data: PNG, symlink: true },
        { name: '.env', data: Buffer.from('SECRET=1') },
      ]),
    );
    expect(r.texts.map((t) => t.path)).toEqual(['SKILL.md']);
    // A real SVG is handed on as bytes only for the PNG conversion; nothing else image-like.
    expect(r.images.map((i) => [i.path, i.mime])).toEqual([['assets/logo.svg', 'image/svg+xml']]);
    expect(r.skipped.map((s) => s.path).sort()).toEqual(
      ['.env', 'assets/fake.png', 'assets/fake.svg', 'assets/link.png', 'index.html', 'run.sh'].sort(),
    );
  });

  it('stops a zip bomb and a lying size header', () => {
    const bomb = Buffer.alloc(DEFAULT_ZIP_LIMITS.maxTextBytes * 4, 0x41);
    expect(() =>
      readSkillZip(makeZip([{ name: 'SKILL.md', data: bomb, declaredSize: 100 }])),
    ).toThrow(SkillZipError);
    const big = readSkillZip(makeZip([{ name: 'big.md', data: bomb }]));
    expect(big.texts).toHaveLength(0);
    expect(big.skipped[0].reason).toMatch(/larger/);
  });

  it('refuses encrypted, too many entries, non-zip and oversized input', () => {
    expect(() =>
      readSkillZip(makeZip([{ name: 'SKILL.md', data: Buffer.from('x'), encrypted: true }])),
    ).toThrow(/Encrypted/);
    const many = Array.from({ length: DEFAULT_ZIP_LIMITS.maxEntries + 1 }, (_, i) => ({
      name: `f${i}.md`,
      data: Buffer.from('x'),
    }));
    expect(() => readSkillZip(makeZip(many))).toThrow(/more than/);
    expect(() => readSkillZip(Buffer.from('hello'))).toThrow(/not a zip/);
    expect(() =>
      readSkillZip(ownerZip(), { ...DEFAULT_ZIP_LIMITS, maxZipBytes: 100 }),
    ).toThrow(/larger than/);
  });
});

describe('skill text parsing', () => {
  it('reads a single SKILL.md', () => {
    const d = skillDraftFromText(SKILL_MD);
    expect(d.name).toBe('ventaiq-flow-reel');
    expect(d.source).toBe('markdown');
    expect(d.outputSteps).toHaveLength(9);
  });

  it('reads templates and slots', () => {
    expect(templateSlots('A [X] and [Y Z] and [X]')).toEqual(['X', 'Y Z']);
    expect(parsePromptTemplates(TEMPLATES_TXT).rules).toHaveLength(2);
  });

  it('cleans untrusted drafts', () => {
    const d = cleanSkillDraft({
      name: 'x'.repeat(500),
      source: 'evil',
      outputSteps: ['a', 'a', 3, 'b'],
      promptTemplates: [{ title: 'T', body: 'Shot of [THING]' }, { title: 'empty' }],
      assets: [{ key: 'k', role: 'boss', mime: 'text/html' }],
    });
    expect(d.name).toHaveLength(120);
    expect(d.source).toBe('manual');
    expect(d.outputSteps).toEqual(['a', 'b']);
    expect(d.promptTemplates).toHaveLength(1);
    expect(d.promptTemplates[0].slots).toEqual(['THING']);
    expect(d.assets[0]).toMatchObject({ role: 'other', mime: 'image/png' });
  });

  it('ships six English starter skills that are not brand-specific', () => {
    const s = starterSkills();
    expect(s).toHaveLength(6);
    for (const skill of s) {
      expect(skill.id.startsWith('starter:')).toBe(true);
      expect(JSON.stringify(skill)).not.toMatch(/ventaiq/i);
      expect(skill.qaChecklist.length).toBeGreaterThan(2);
    }
  });
});
