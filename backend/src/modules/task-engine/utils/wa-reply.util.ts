/**
 * WhatsApp replies (docs/task-engine-phase2-plan.md S5), pure: read what a doer
 * typed, keep a day's numbering stable, and guess a help-slip category.
 */

export type WaCommand =
  | { type: 'done'; items: number[]; proofNumber: number | null }
  | { type: 'undo'; item: number | null }
  | { type: 'help'; item: number | null; problem: string }
  /** Q <task no.> <text> on a task, Q <text> to the office. */
  | { type: 'question'; item: number | null; text: string }
  | { type: 'list' }
  | { type: 'time'; text: string }
  | { type: 'unknown'; looksLikeCommand: boolean };

const DONE_WORDS = [
  'done',
  'dn',
  'dne',
  'ho gaya',
  'hogaya',
  'ho gya',
  'hogya',
  'hua',
  'ok done',
  // Hindi (Devanagari; nukta is stripped in clean()).
  'हो गया',
  'होगया',
  'हो गई',
  'हो गयी',
  'हुआ',
];
const COMMAND_HINTS =
  /\b(done|dn|help|list|kaam|undo|galat|wrong|madad|ho ?gaya|ho ?gya)\b|(^| )(मदद|गलत|सूची|लिस्ट|हो ?गया)( |$)/;

const DEVANAGARI_DIGITS = /[०-९]/g;

function clean(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\u093c/g, '') // nukta: ग़लत → गलत
    .normalize('NFC')
    .replace(DEVANAGARI_DIGITS, (d) => String(d.charCodeAt(0) - 0x0966))
    .toLowerCase()
    .replace(/[,;!?/\\]+|\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "5 baje", "kal 11", "17:30", "shaam 6 baje" — a promised time, nothing else. */
const TIME_ONLY =
  /^(aaj |kal |parso )?(subah |dopahar |shaam |raat )?(\d{1,2})([:.](\d{2}))? ?(baje|bje|am|pm)?( tak)?$/;

export function parseWaCommand(raw: string | null | undefined): WaCommand {
  const text = clean(raw ?? '');
  if (!text) return { type: 'unknown', looksLikeCommand: false };

  if (
    /^(list|kaam|kaam list|aaj ka kaam|aaj ke kaam|सूची|लिस्ट|काम|आज का काम|आज के काम)$/.test(
      text,
    )
  )
    return { type: 'list' };

  const undo = /^(undo|galat|wrong|गलत)( (\d{1,3}))?$/.exec(text);
  if (undo) return { type: 'undo', item: undo[3] ? Number(undo[3]) : null };

  const help = /^(help|madad|मदद)( (\d{1,3}))?( (.*))?$/.exec(text);
  if (help) {
    return {
      type: 'help',
      item: help[3] ? Number(help[3]) : null,
      problem: (raw ?? '')
        .replace(DEVANAGARI_DIGITS, (d) => String(d.charCodeAt(0) - 0x0966))
        .replace(/^\s*(help|madad|मदद)\s*(\d{1,3})?\s*/i, '')
        .trim(),
    };
  }

  const ask =
    /^(q|sawaal|sawal|poochho|puchho|pucho|सवाल)( (\d{1,3}))?( (.*))?$/.exec(
      text,
    );
  if (ask) {
    return {
      type: 'question',
      item: ask[3] ? Number(ask[3]) : null,
      text: (raw ?? '')
        .replace(DEVANAGARI_DIGITS, (d) => String(d.charCodeAt(0) - 0x0966))
        .replace(
          /^\s*(q|sawaal|sawal|poochho|puchho|pucho|सवाल)\b\s*(\d{1,3})?\s*/i,
          '',
        )
        .trim(),
    };
  }

  // "<numbers> <done word> [proof number]" or "<done word> <numbers>".
  const word = DONE_WORDS.find((w) => new RegExp(`(^| )${w}( |$)`).test(text));
  if (word) {
    const [before, after] = text.split(new RegExp(`(?:^| )${word}(?: |$)`));
    const nums = (s: string | undefined) =>
      (s ?? '')
        .split(' ')
        .filter((t) => /^\d{1,6}$/.test(t))
        .map(Number);
    const extra = (s: string | undefined) =>
      (s ?? '').split(' ').filter((t) => t && !/^\d{1,6}$/.test(t));
    const pre = nums(before);
    const post = nums(after);
    if (extra(before).length || extra(after).length)
      return { type: 'unknown', looksLikeCommand: true };
    if (pre.length) {
      if (post.length > 1) return { type: 'unknown', looksLikeCommand: true };
      if (post.length === 1 && pre.length !== 1)
        return { type: 'unknown', looksLikeCommand: true };
      return {
        type: 'done',
        items: [...new Set(pre)],
        proofNumber: post.length ? post[0] : null,
      };
    }
    if (post.length)
      return { type: 'done', items: [...new Set(post)], proofNumber: null };
    return { type: 'unknown', looksLikeCommand: true };
  }

  if (
    TIME_ONLY.test(text) &&
    /baje|bje|am|pm|:|kal|aaj|shaam|subah|raat|dopahar/.test(text)
  )
    return { type: 'time', text: (raw ?? '').trim() };

  return { type: 'unknown', looksLikeCommand: COMMAND_HINTS.test(text) };
}

export interface NumberedItem {
  n: number;
  taskId: string;
}

/**
 * Keep yesterday's… no — today's numbers: every task already numbered keeps its
 * number (done or not); a task new today gets the next number, in `open` order.
 */
export function assignNumbers(
  existing: NumberedItem[],
  openTaskIds: string[],
): NumberedItem[] {
  const out = [...existing];
  const known = new Set(existing.map((i) => i.taskId));
  let next = existing.reduce((m, i) => Math.max(m, i.n), 0);
  for (const id of openTaskIds) {
    if (known.has(id)) continue;
    out.push({ n: ++next, taskId: id });
    known.add(id);
  }
  return out;
}

/**
 * The help-slip category the problem talks about: the label whose words appear
 * in it (most words wins), else a category called "Other" / "Kuch aur", else none.
 */
export function guessCategory(
  problem: string,
  labels: string[],
): string | null {
  const said = ` ${clean(problem)} `;
  let best: { label: string; hits: number } | null = null;
  for (const label of labels) {
    const words = clean(label)
      .split(' ')
      .filter((w) => w.length >= 3);
    const hits = words.filter(
      (w) => said.includes(` ${w} `) || said.includes(` ${w}`),
    ).length;
    if (hits && (!best || hits > best.hits)) best = { label, hits };
  }
  if (best) return best.label;
  return (
    labels.find((l) => /^(other|others|kuch aur|anya)$/i.test(l.trim())) ?? null
  );
}
