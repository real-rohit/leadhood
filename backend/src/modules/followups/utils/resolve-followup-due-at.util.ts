/**
 * Parses a customer-stated (or AI-summarized) follow-up timing hint — an ISO date, or free text like
 * "2 months", "kal", "next week" — into a concrete `Date` to schedule a follow-up against.
 *
 * Moved here (out of `leads-action.registrar.ts`, which still re-exports it for backward
 * compatibility) so it's reusable outside the CAPTURE_OUTCOME/park_for_later path — specifically by
 * the `schedule_followup` Act-loop tool, which needs the exact same free-text parsing (the LLM's
 * system prompt does not currently include today's date, so asking it for a precomputed ISO
 * timestamp would be guesswork — see `06-current-state-and-resume-guide.md` §10b for why).
 *
 * "Tomorrow"/"kal"/"today"/"aaj"/"parso" patterns were added alongside this move — the original
 * version only recognized month/week/day COUNTS ("2 months", "3 din"), so a bare "kal" or "tomorrow"
 * fell through every branch and silently resolved to the +1-month default. That's a real gap fixed
 * here, not just relocated: it affected `park_for_later` too, before `schedule_followup` existed.
 */
export function resolveFutureFollowupDueAt(resumeAt?: string | null): Date {
  const raw = (resumeAt || '').trim();
  if (raw) {
    const direct = Date.parse(raw);
    if (!Number.isNaN(direct) && direct > Date.now()) {
      return new Date(direct);
    }
    const lower = raw.toLowerCase();

    if (/\b(day after tomorrow|parso)\b/.test(lower)) {
      const d = new Date();
      d.setDate(d.getDate() + 2);
      return d;
    }
    if (/\b(tomorrow|kal)\b/.test(lower)) {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      return d;
    }
    if (/\b(today|aaj)\b/.test(lower)) {
      const d = new Date();
      d.setHours(d.getHours() + 3);
      return d;
    }

    const months = lower.match(/(\d+)\s*(month|mahine|mahina)s?/i);
    if (months) {
      const d = new Date();
      d.setMonth(d.getMonth() + Math.min(24, Math.max(1, parseInt(months[1], 10))));
      return d;
    }
    const weeks = lower.match(/(\d+)\s*(week|hafte|hafta)/i);
    if (weeks) {
      const d = new Date();
      d.setDate(d.getDate() + Math.min(52, Math.max(1, parseInt(weeks[1], 10))) * 7);
      return d;
    }
    const hours = lower.match(/(\d+)\s*(hour|ghanta|ghante)/i);
    if (hours) {
      const d = new Date();
      d.setHours(d.getHours() + Math.min(72, Math.max(1, parseInt(hours[1], 10))));
      return d;
    }
    const days = lower.match(/(\d+)\s*(day|din)/i);
    if (days) {
      const d = new Date();
      d.setDate(d.getDate() + Math.min(365, Math.max(1, parseInt(days[1], 10))));
      return d;
    }
  }
  const nextMonth = new Date();
  nextMonth.setMonth(nextMonth.getMonth() + 1);
  return nextMonth;
}
