#!/usr/bin/env node
// AI Tune-up i18n completeness (docs/ai-tuneup.md §8 / §11): every catalogue task key has
// `webTuneup.task.<key>.title`, `.why`, `.question` (when the task asks the owner something) and a
// `.choice.<k>` for each of its choice keys; every health tile has `.label` + `.def`; no
// `webTuneup.task.*` key points at an unknown task or choice.
// The task → choice map is read from the backend catalogue (ai-tuneup.catalogue.ts), never copied
// by hand, so a renamed choice key fails here instead of falling back to English on the page.
//   node scripts/check-tuneup-i18n.mjs
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CATALOGUE = resolve(root, '../backend/src/modules/ai-tuneup/ai-tuneup.catalogue.ts');

function readMessages(src) {
  const text = readFileSync(src, 'utf8');
  const start = text.indexOf('m({');
  const end = text.lastIndexOf('});');
  return new Function(`return (${text.slice(start + 2, end + 1)});`)();
}

/**
 * { taskKey: { choices: string[], hasQuestion: boolean } } from the catalogue source: each entry of
 * AI_TUNEUP_CATALOGUE starts with `key: '<key>'`; its owner part is `ownerPart: null` or a block
 * with `C('<choice>', …)` calls.
 */
export function readCatalogue(src = CATALOGUE) {
  const text = readFileSync(src, 'utf8');
  const start = text.indexOf('export const AI_TUNEUP_CATALOGUE');
  if (start < 0) throw new Error(`AI_TUNEUP_CATALOGUE not found in ${src}`);
  const body = text.slice(start, text.indexOf('\n];', start));
  const parts = body.split(/\n\s{2,4}\{\n\s+key:\s*'/).slice(1);
  const tasks = {};
  for (const part of parts) {
    const key = part.slice(0, part.indexOf("'"));
    const ownerStart = part.indexOf('ownerPart:');
    const ownerEnd = part.indexOf('mcpTools:');
    const owner = ownerStart >= 0 ? part.slice(ownerStart, ownerEnd > ownerStart ? ownerEnd : undefined) : '';
    const hasQuestion = owner.length > 0 && !/ownerPart:\s*null/.test(owner);
    const choices = hasQuestion ? [...owner.matchAll(/\bC\('([a-z_]+)'/g)].map((m) => m[1]) : [];
    tasks[key] = { choices, hasQuestion };
  }
  if (Object.keys(tasks).length < 15) throw new Error(`Only ${Object.keys(tasks).length} tasks parsed from the catalogue`);
  return tasks;
}

const TILES = ['spend', 'cost_per_reply', 'cache_hit', 'mistakes_per_1k', 'validator_blocked', 'followups', 'waiting_on_humans'];

const TASKS = readCatalogue();
const messages = readMessages(resolve(root, 'src/i18n/app/webTuneup.ts'));
const errors = [];
const need = (key) => {
  if (!messages[key]) errors.push(`missing ${key}`);
};

for (const [task, def] of Object.entries(TASKS)) {
  for (const part of ['title', 'why']) need(`webTuneup.task.${task}.${part}`);
  if (def.hasQuestion) need(`webTuneup.task.${task}.question`);
  for (const c of def.choices) need(`webTuneup.task.${task}.choice.${c}`);
}
for (const tile of TILES) {
  need(`webTuneup.health.tile.${tile}.label`);
  need(`webTuneup.health.tile.${tile}.def`);
}
for (let n = 1; n <= 4; n += 1) need(`webTuneup.week.${n}`);
for (let d = 1; d <= 7; d += 1) need(`webTuneup.settings.weekday.${d}`);
for (const key of ['enabled', 'weekday', 'hour', 'recipients', 'whatsapp', 'notifierInstance', 'reminder', 'anchorWeekStart']) need(`webTuneup.settings.${key}`);

const taskKeyRe = /^webTuneup\.task\.([a-z_]+)\.(title|why|question|choice\.[a-z_]+)$/;
for (const key of Object.keys(messages)) {
  if (!key.startsWith('webTuneup.')) errors.push(`wrong prefix ${key}`);
  const m = key.match(taskKeyRe);
  if (m && !TASKS[m[1]]) errors.push(`orphan task text ${key}`);
  if (m && TASKS[m[1]] && m[2].startsWith('choice.') && !TASKS[m[1]].choices.includes(m[2].slice('choice.'.length))) errors.push(`orphan choice ${key}`);
  for (const lang of ['english', 'hinglish', 'hindi']) {
    if (typeof messages[key]?.[lang] !== 'string' || !messages[key][lang].trim()) errors.push(`${key} has no ${lang}`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`webTuneup: ${Object.keys(messages).length} keys, ${Object.keys(TASKS).length} tasks (from the catalogue), ${TILES.length} tiles — complete`);
