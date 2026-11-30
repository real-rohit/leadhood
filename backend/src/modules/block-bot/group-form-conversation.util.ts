export type FormConversationIntent = {
  intent: 'collect' | 'list' | 'question' | 'edit' | 'delete' | 'help';
  index: number;
  from: string;
  to: string;
  search: string;
};

const validDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export function normalizeFormIntent(raw: unknown): FormConversationIntent {
  const r = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  return {
    intent: ['list', 'question', 'edit', 'delete', 'help'].includes(String(r.intent)) ? r.intent as FormConversationIntent['intent'] : 'collect',
    index: r.index === undefined || r.index === '' || Number(r.index) === 0 ? 0 : Number.isInteger(Number(r.index)) && Number(r.index) > 0 && Number(r.index) <= 20 ? Number(r.index) : -1,
    from: validDate(r.from) ? r.from : '', to: validDate(r.to) ? r.to : '',
    search: typeof r.search === 'string' ? r.search.trim().slice(0, 100) : '',
  };
}

export type FormListContext = { runIds: string[]; messageId: string | null; selectedId?: string; createdAt: number };
export function selectListedRun(context: FormListContext | null, index: number, quotedId: string | null, now = Date.now()): string | null {
  if (index < 0 || !context || now - context.createdAt > 30 * 60_000 || (quotedId && quotedId !== context.messageId)) return null;
  if (index > 0) return context.runIds[index - 1] || null;
  return context.selectedId && context.runIds.includes(context.selectedId) ? context.selectedId : null;
}
