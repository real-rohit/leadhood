'use client';

import { Badge } from '@mantine/core';
import type { AppKey, AppT } from '@/i18n/app';
import type { FixbotJob, FixbotJobStatus, SupportPriority, SupportStatus } from '@/services/support-desk.service';

/** Statuses where the owners can still say YES or NO. */
export const DECIDABLE: SupportStatus[] = ['researching', 'awaiting_approval'];

export const errMsg = (e: unknown): string => {
  const anyErr = e as { response?: { data?: { message?: unknown } }; message?: unknown } | null;
  const m = anyErr?.response?.data?.message ?? anyErr?.message;
  if (Array.isArray(m)) return m.join(', ');
  return typeof m === 'string' && m ? m : String(e);
};

export function fmtDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** "5 min", "2 h 10 min", "3 d" between two times (end = now when missing). */
export function fmtDuration(start: string | null | undefined, end: string | null | undefined, t: AppT): string {
  if (!start) return '—';
  const ms = (end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const min = Math.round(ms / 60_000);
  if (min < 1) return t('webSupportDesk.dur.lessMin');
  if (min < 60) return t('webSupportDesk.dur.min', { n: min });
  const h = Math.floor(min / 60);
  if (h < 48) return t('webSupportDesk.dur.hMin', { h, m: min % 60 });
  return t('webSupportDesk.dur.days', { n: Math.round(h / 24) });
}

const STATUS_COLOR: Record<SupportStatus, string> = {
  open: 'info',
  researching: 'info',
  awaiting_approval: 'caution',
  approved: 'primary',
  fixing: 'primary',
  fixed: 'success',
  blocked: 'danger',
  rejected: 'neutral',
  cancelled: 'neutral',
};

export const statusLabel = (t: AppT, s: string) => t(`webSupportDesk.status.${s}` as AppKey) || s;

export function StatusBadge({ status, t }: { status: SupportStatus; t: AppT }) {
  return (
    <Badge variant="light" color={STATUS_COLOR[status] ?? 'neutral'}>
      {statusLabel(t, status)}
    </Badge>
  );
}

const PRIORITY_COLOR: Record<SupportPriority, string> = {
  critical: 'danger',
  high: 'warning',
  medium: 'caution',
  low: 'neutral',
};

export function PriorityBadge({ priority, t }: { priority: SupportPriority; t: AppT }) {
  return (
    <Badge variant={priority === 'critical' ? 'filled' : 'light'} color={PRIORITY_COLOR[priority] ?? 'neutral'}>
      {t(`webSupportDesk.priority.${priority}` as AppKey)}
    </Badge>
  );
}

const JOB_COLOR: Record<FixbotJobStatus, string> = {
  running: 'info',
  fixed: 'success',
  blocked: 'danger',
  nothing: 'neutral',
  failed: 'danger',
  stopped: 'neutral',
  done: 'success',
};

export function JobStatusBadge({ status, t }: { status: FixbotJobStatus; t: AppT }) {
  return (
    <Badge variant="light" color={JOB_COLOR[status] ?? 'neutral'}>
      {t(`webSupportDesk.jobStatus.${status}` as AppKey)}
    </Badge>
  );
}

export const kindLabel = (t: AppT, kind: FixbotJob['kind'] | string | undefined) =>
  kind ? t(`webSupportDesk.kind.${kind}` as AppKey) : '—';
