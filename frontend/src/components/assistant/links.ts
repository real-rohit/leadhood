/** Where the AI Agent's buttons go on the web. */
export const agentLinks = {
  /**
   * The inbox reads ?conversation= (or ?conversationId=). `agent: true` opens the chat with the
   * AI tab / panel open (`&agent=1`) — every nudge deep link uses it (CONTRACT §7 additions).
   */
  chat: (conversationId: string, opts: { agent?: boolean } = {}) =>
    `/dashboard/inbox?conversation=${encodeURIComponent(conversationId)}${opts.agent ? '&agent=1' : ''}`,
  /** A nudge / handoff: the chat with the AI panel open. */
  chatWithAgent: (conversationId: string) => `/dashboard/inbox?conversation=${encodeURIComponent(conversationId)}&agent=1`,
  lead: (leadId: string) => `/dashboard/leads/${encodeURIComponent(leadId)}`,
  task: (taskId: string) => `/dashboard/tasks?task=${encodeURIComponent(taskId)}`,
  form: (formId: string) => `/dashboard/operations/forms/${encodeURIComponent(formId)}`,
};

export function openTargetHref(target: 'chat' | 'lead' | 'task' | 'form', id: string): string {
  return agentLinks[target](id);
}

/** Where a WatchItem opens: its chat (with the AI panel), else its lead, else its task, else the agent home. */
export function watchItemHref(item: { conversationId?: string | null; leadId?: string | null; taskId?: string | null }): string {
  if (item.conversationId) return agentLinks.chatWithAgent(item.conversationId);
  if (item.leadId) return agentLinks.lead(item.leadId);
  if (item.taskId) return agentLinks.task(item.taskId);
  return '/dashboard/agent';
}

/** Digits (and a leading +) for a tel: link. */
export function telHref(phone: string): string {
  const clean = phone.replace(/[^\d+]/g, '');
  return `tel:${clean}`;
}
