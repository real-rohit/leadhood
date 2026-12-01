'use client';

import { useQuery } from '@tanstack/react-query';
import type { AppKey, AppT } from '@/i18n/app';
import { APP_MESSAGES } from '@/i18n/app';
import { AiEmployeesV2Service, V2_KEYS, type TextRef } from '@/services/ai-employees-v2.service';

/** Is AI Employees v2 on for this org? Off (or an error) hides every v2 screen. */
export function useV2Status(enabled = true) {
  const q = useQuery({ queryKey: V2_KEYS.status, queryFn: () => AiEmployeesV2Service.status(), staleTime: 60_000, retry: false, enabled });
  return { status: q.data, on: q.data?.on === true, loading: q.isLoading };
}

/** "send_whatsapp_template" → "send whatsapp template" (tool names are shown as words). */
/** A tool name read as words: create_followup → "Create follow-up". */
export const toolLabel = (tool: string | null | undefined) => {
  if (!tool) return '';
  const words = tool.replace(/_/g, ' ').replace(/\bfollowups?\b/g, (m) => (m.endsWith('s') ? 'follow-ups' : 'follow-up'));
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A server text {kind, params} in the reader's language; unknown kinds fall back to `fallback`. */
export function textOf(t: AppT, ref: TextRef | null | undefined, fallback = ''): string {
  if (!ref?.kind) return fallback;
  const key = `webEmployeesText.${ref.kind}` as AppKey;
  if (!(key in APP_MESSAGES)) return fallback || ref.kind;
  const p = ref.params ?? {};
  const params: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(p)) params[k] = Array.isArray(v) ? v.join(', ') : v == null ? '' : typeof v === 'number' ? v : String(v);
  if (typeof p.tool === 'string') params.tool = toolLabel(p.tool);
  params.leadName = p.leadName ? ` · ${String(p.leadName)}` : '';
  return t(key, params);
}

export const inr = (n: number | null | undefined, locale = 'en-IN') =>
  `₹${Number(n ?? 0).toLocaleString(locale, { maximumFractionDigits: Number(n ?? 0) < 100 ? 2 : 0 })}`;

/** Days left in probation (0 when it ended). */
export function daysLeft(until: string | null | undefined): number {
  if (!until) return 0;
  return Math.max(0, Math.ceil((new Date(until).getTime() - Date.now()) / 86_400_000));
}
