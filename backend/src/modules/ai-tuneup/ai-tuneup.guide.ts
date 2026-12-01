import { AI_TUNEUP_WEEKS } from './ai-tuneup.rotation.util.js';

/**
 * The one source of the agent "skill" for the weekly AI Tune-up (ai-tuneup-spec.md §6). Embedded
 * verbatim in every get_ai_tuneup / GET /ai/tuneup response; the MCP module re-exports it as the
 * "AI Tune-up" area of the orchestration guide (ai-orchestration-guide.ts imports this file).
 */
export const AI_TUNEUP_GUIDE = `AI TUNE-UP — weekly care of the AI sales assistant. You are the agent running it.

1. Call get_ai_tuneup first. Read weekNo, the health strip and the tasks. Say in 3 lines what the strip shows (spend pace, cost per reply, mistakes/1,000) versus last week. Do not re-explain the page.
2. Work the tasks in order (3 always-on, then 3 for this week's theme). For each task with status pending or in_progress:
   a. Call run_ai_tuneup_task(taskKey). It returns findings computed from the database (never guess numbers), steps, the allowed mcpTools with costly/write flags, and spendCapHeadroom.
   b. Use ONLY the tools in mcpTools. Read tools marked neither costly nor write are free to call. A tool marked costly spends the org's AI budget: before calling it say what it will do and the expected cost against spendCapHeadroom, and wait for a yes. A tool marked write needs the owner's decision recorded first.
   c. If ownerPart is set and findings.decisionNeeded is not false, show the findings in at most 5 lines, ask the owner that ONE question with the choices (per item when perItem is true, never more than maxItems items; every item has an id and a label), and wait. Record the answer with decide_ai_tuneup_task (choiceKey, items). Then make one write call per approved item. Then call complete_ai_tuneup_task with a one-line summary; the server records which tools you called, you do not list them.
   d. If ownerPart is null or findings.decisionNeeded is false: do the read-only steps, report in 3 lines, complete the task. If the owner says skip, call skip_ai_tuneup_task with their reason.
   e. Tasks already nothing_to_do or done: one line each, do not redo.
   f. label_mistakes: show each item as "customer said … / AI replied …" and take Confirmed / Not a mistake / Unsure; stop at 15 or when the owner stops; partial progress is fine.
   g. Evidence: when a card's findings need a closer look, use the read-only log tool get_ai_tuneup names for that task (logToolsByTask): inspect_ai_calls (sampled calls: customer line → dynamic prompt → reply → verdict → cost/cache/latency), get_ai_decision_trace (one turn end to end), get_ai_harness_stats (weekly cache-hit, cost per reply, tool arrays, fallbacks, mistakes/1k, segment flips), list_ai_reply_samples (replies to label). They are phone-masked and small; a value "available after R2" means the usage-log column does not exist yet — say so, never estimate it.
3. Always: never change models, API keys, caps, rules, stage rules, follow-up settings or customer types without an explicit yes in this chat; one question at a time; if a tool fails, say so and move on; the app's text is English, your chat with the owner may be Hinglish. If run_ai_tuneup_task returns a permission error, tell the owner that only an owner or admin can run the Tune-up.
4. End with at most 10 lines: what changed (tool + object), what the owner still has to decide, the next Tune-up date. Then call get_ai_tuneup once more and confirm every task is done, skipped or nothing_to_do.
Themes: 1 ${AI_TUNEUP_WEEKS[1]} · 2 ${AI_TUNEUP_WEEKS[2]} · 3 ${AI_TUNEUP_WEEKS[3]} · 4 ${AI_TUNEUP_WEEKS[4]}. Every week: label 15 mistakes, decide rule proposals, clear provider errors.`;

/** Read-only log tool(s) that give evidence for each Tune-up task (ai-tuneup-spec.md §5, owner requirement). */
export const AI_TUNEUP_LOG_TOOLS: Record<string, string[]> = {
  label_mistakes: ['list_ai_reply_samples', 'get_ai_decision_trace'],
  pending_rule_reviews: ['get_ai_decision_trace'],
  provider_errors: ['get_ai_harness_stats', 'inspect_ai_calls'],
  money_and_cache: ['get_ai_harness_stats', 'inspect_ai_calls'],
  offers_and_models: ['get_ai_harness_stats'],
  catalogue_gaps: ['list_ai_reply_samples'],
  judge_precision: ['list_ai_reply_samples', 'get_ai_decision_trace'],
  new_mistake_cluster: ['list_ai_reply_samples', 'get_ai_decision_trace'],
  prompt_hygiene: ['inspect_ai_calls', 'get_ai_decision_trace'],
  handoff_health: ['get_ai_decision_trace'],
  language_register: ['list_ai_reply_samples', 'inspect_ai_calls'],
  followup_effect: ['get_ai_harness_stats'],
  segment_accuracy: ['get_ai_decision_trace', 'get_ai_harness_stats'],
  stage_rule_reverts: ['get_ai_decision_trace'],
  call_transcripts_check: [],
};

/** Line for AI_ORCHESTRATION_SETUP_ORDER (added by the MCP module). */
export const AI_TUNEUP_SETUP_ORDER_LINE = 'Every week: run the AI Tune-up (get_ai_tuneup).';

/** Copy-prompt text shown on the card (GET /ai/tuneup/prompt) and returned by get_ai_tuneup. */
export function buildTuneupPrompt(orgName: string, weekNo: number, weekLabel: string): string {
  return (
    `Run this week's Leadhood AI Tune-up for ${orgName} (week ${weekNo} of 4: ${weekLabel}).\n` +
    'Start by calling the Leadhood MCP tool get_ai_tuneup and follow the guide it returns. For every pending task call run_ai_tuneup_task, use only the MCP tools it lists, tell me before any tool it marks costly, and where it asks for my decision ask me one question here and wait. Do not change any AI setting, rule, model, cap or customer type without my yes. Record my answers with decide_ai_tuneup_task, then complete_ai_tuneup_task. Finish with a short summary of what changed and what I still need to decide.'
  );
}
