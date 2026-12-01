/**
 * Agent refusals (self-improving loop): decide whether one AI Agent turn was a refusal / "can't do
 * that" / no answer, which kind, and which tool would probably have answered it. Cheap rules only
 * (no model call); the agent loop adds explicit markers it already knows (round cap hit, a tool
 * failed or was refused, the tool search found nothing).
 */

export const REFUSAL_CATEGORIES = [
  'no_capability',
  'tool_error',
  'no_tool_match',
  'no_answer',
  'round_limit',
  'not_allowed',
  'partial_data',
] as const;
export type RefusalCategory = (typeof REFUSAL_CATEGORIES)[number];

export const REFUSAL_STATUSES = ['new', 'planned', 'fixed', 'wont_do'] as const;
export type RefusalStatus = (typeof REFUSAL_STATUSES)[number];

export type RefusalSignals = {
  ask: string;
  reply: string;
  /** The model wrote nothing and no card was shown (the member saw only "Done"). */
  emptyAnswer?: boolean;
  /** The turn used every tool round. */
  hitRoundCap?: boolean;
  failedTools?: Array<{ name: string; error: string }>;
  /** find_tools queries that found nothing. */
  noToolMatch?: string[];
};

export type RefusalVerdict = {
  category: RefusalCategory;
  reason: string;
  missingTool: string | null;
  fingerprint: string;
};

/** "I can't / no tool / not able" in English, Hinglish and Hindi. */
const CANT_RE = new RegExp(
  [
    "\\bi\\s*(?:can't|can’t|cannot|can not|am unable to|am not able to|couldn't|couldn’t|could not)\\b",
    "\\b(?:unable to|not able to|no way to)\\b",
    "\\bi\\s+(?:don't|don’t|do not)\\s+have\\s+(?:a|the|any)?\\s*(?:tool|access|way|option|permission)",
    "\\b(?:no|not a)\\s+tool\\b",
    "\\bisn't available|is not available|not available to you|not supported\\b",
    "\\bnahi\\s+(?:kar|dikha|bata|nikal|de|bhej|dekh|gin|pakad|filter kar)\\s*(?:sakta|sakti|sakte|paa?ya|paa?yi|paunga|paungi)\\b",
    "\\b(?:koi\\s+)?tool\\s+(?:mere paas\\s+)?nahi\\b",
    "\\bmere paas\\s+(?:koi\\s+)?(?:tool|tarika|access)\\s+nahi\\b",
    "नहीं\\s*(?:कर|दिखा|बता|निकाल)\\s*(?:सकता|सकती|सकते)",
  ].join('|'),
  'i',
);

/** Answered, but said the data is incomplete / not reliable. */
const PARTIAL_RE =
  /\b(?:partly reliable|only partly|incomplete|cut off|adhoora|adhura|pakka mat maan|bharosa nahi|verify nahi kiya|not verified|i can't confirm|can't confirm|confirm nahi)\b/i;

/** Ask words → the tool that answers it (best guess for the "missing tool" column). */
const INTENT_TOOLS: Array<[RegExp, string]> = [
  [/\b(?:source|kahan se|kahaan se|kaha se|where from|from where|meta|facebook|\bfb\b|indiamart|india mart|instagram)\b/i, 'get_lead_source_breakdown'],
  [/\b(?:follow.?ups?|followup)\b/i, 'list_followups'],
  [/\b(?:demo|visit|meeting|appointment)\b/i, 'list_calendar_events'],
  [/\b(?:widget|dashboard)\b/i, 'list_custom_widgets'],
  [/\b(?:studio|reel|video)\b/i, 'studio_list_projects'],
  [/\b(?:morning edition|edition|daily report|report)\b/i, 'refresh_agent_morning_edition'],
  [/\b(?:bot|ai reply|replied|baat nahi|reply nahi)\b/i, 'list_ai_reply_samples'],
  [/\b(?:sqft|sq ft|square feet|budget|quantity)\b/i, 'ai_filter_leads'],
  [/\b(?:call|calls)\b/i, 'get_calls_summary'],
  [/\b(?:task|tasks|overdue)\b/i, 'list_tasks'],
];

const STOP = new Set(
  'the a an and or of to for in on at is are was me my mujhe mera meri hai hain ho kya ka ki ke ko se ne bhi aur ye yeh vo woh do karo kar batao bata please pls tell show give can you i'.split(' '),
);

/** Lower-case words without numbers / names noise, unique, sorted: similar asks get the same key. */
export function refusalFingerprint(ask: string): string {
  const words = (ask || '')
    .toLowerCase()
    .replace(/[0-9]+/g, ' ')
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length > 2 && !STOP.has(w));
  const key = [...new Set(words)].sort().slice(0, 8).join(' ');
  return (key || 'empty').slice(0, 200);
}

export function guessMissingTool(ask: string, failedTools: Array<{ name: string }> = []): string | null {
  for (const [re, tool] of INTENT_TOOLS) if (re.test(ask || '')) return tool;
  return failedTools[0]?.name ?? null;
}

/** null = a normal answer; otherwise what kind of refusal it was. */
export function detectAgentRefusal(s: RefusalSignals): RefusalVerdict | null {
  const ask = (s.ask || '').trim();
  const reply = (s.reply || '').trim();
  if (!ask) return null;
  const failed = s.failedTools ?? [];
  const notAllowed = failed.find((f) => /not available to you|not allowed|forbidden|permission/i.test(f.error));
  let category: RefusalCategory | null = null;
  let reason = '';
  if (s.emptyAnswer) {
    category = s.hitRoundCap ? 'round_limit' : 'no_answer';
    reason = s.hitRoundCap ? 'Used every tool round and wrote no answer' : 'Wrote no answer';
  } else if (CANT_RE.test(reply)) {
    if (notAllowed) {
      category = 'not_allowed';
      reason = `Tool refused: ${notAllowed.name}`;
    } else if (failed.length) {
      category = 'tool_error';
      reason = `Tool failed: ${failed.map((f) => `${f.name} (${f.error})`).join('; ')}`.slice(0, 500);
    } else if (s.noToolMatch?.length) {
      category = 'no_tool_match';
      reason = `No tool found for: ${s.noToolMatch.filter(Boolean).join(' | ')}`.slice(0, 500);
    } else {
      category = 'no_capability';
      reason = 'Reply says it cannot do it';
    }
  } else if (s.hitRoundCap && failed.length) {
    category = 'tool_error';
    reason = `Tool failed: ${failed.map((f) => `${f.name} (${f.error})`).join('; ')}`.slice(0, 500);
  } else if (PARTIAL_RE.test(reply)) {
    category = 'partial_data';
    reason = 'Answered, but said the data is incomplete';
  }
  if (!category) return null;
  return {
    category,
    reason,
    missingTool: guessMissingTool(ask, failed),
    fingerprint: refusalFingerprint(ask),
  };
}
