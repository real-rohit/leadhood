'use client';

import type { ReactNode } from 'react';
import { Button, Group, Loader, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowBackUp, IconBook2, IconCheck, IconChecklist, IconClockPause, IconHistory, IconRosette, IconX } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { agoLabel } from '@/components/assistant/brain/brainFormat';
import { textOf, toolLabel, daysLeft } from '@/components/assistant/employees/v2/v2Util';
import { AiEmployeesService, EMPLOYEE_KEYS } from '@/services/ai-employees.service';
import { AiEmployeesV2Service, V2_KEYS, type Hold } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';

/**
 * A glass widget on the employee's desktop, built like the main desktop's widgets: a small
 * coloured icon tile and title on top, then its content. `tone="alert"` = something waits for the owner.
 */
export function Widget({ title, icon, children, testId, tone, kind }: { title: string; icon?: ReactNode; children: ReactNode; testId?: string; tone?: 'alert'; kind?: string }) {
  return (
    <section className={tone ? `vq-de-widget is-${tone}` : 'vq-de-widget'} data-kind={kind} data-testid={testId} aria-label={title}>
      <header className="vq-de-widget__head">
        {icon ? <span className="vq-de-widget__icon">{icon}</span> : null}
        <h3>{title}</h3>
      </header>
      <div className="vq-de-widget__body">{children}</div>
    </section>
  );
}

const Empty = ({ k }: { k: AppKey }) => {
  const { t } = useT();
  return (
    <Text size="md" c="dimmed">
      {t(k)}
    </Text>
  );
};

const DUTY_KEY: Record<string, AppKey> = {
  check_in: 'desktopEmployees.now.check_in',
  audit: 'desktopEmployees.now.audit',
  report: 'desktopEmployees.now.report',
  task: 'desktopEmployees.now.task',
};

/** Brand names keep their casing in tool names made from snake_case ("send whatsapp template"). */
const brandCase = (s: string) => s.replace(/\bwhatsapp\b/gi, 'WhatsApp').replace(/\binstagram\b/gi, 'Instagram').replace(/\bindiamart\b/gi, 'IndiaMART');

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();

const WORK_TILES: Array<{ id: 'done' | 'held' | 'problems'; key: AppKey; tone: string }> = [
  { id: 'done', key: 'desktopEmployees.w.workDone', tone: 'done' },
  { id: 'held', key: 'desktopEmployees.w.workWaiting', tone: 'waiting' },
  { id: 'problems', key: 'desktopEmployees.w.workProblems', tone: 'failed' },
];

/**
 * Work today, as counts only (no money anywhere on the employee desktop): Done / Waiting /
 * Problems from today's diary, the latest run in words, and customer messages sent today against
 * the daily send limit (the send guard's per-employee cap) as a thin meter.
 */
export function WorkTodayWidget({ employeeId, active, v2On }: { employeeId: string; active: boolean; v2On: boolean }) {
  const { t, locale } = useT();
  const today = new Date().toISOString().slice(0, 10);
  const diary = useQuery({ queryKey: V2_KEYS.diary(employeeId, today), queryFn: () => AiEmployeesV2Service.diary(employeeId), enabled: active && v2On, retry: false });
  const budget = useQuery({ queryKey: V2_KEYS.budget(employeeId), queryFn: () => AiEmployeesV2Service.budget(employeeId), enabled: active && v2On, refetchInterval: 60_000, retry: false });
  const runs = useQuery({ queryKey: EMPLOYEE_KEYS.runs(employeeId), queryFn: () => AiEmployeesService.runs(employeeId), enabled: active, refetchInterval: 30_000, retry: false });
  const counts = diary.data?.counts;
  const b = budget.data;
  const limit = b?.perEmployeePerDay ?? 0;
  const sent = b?.sentToday ?? 0;
  const pct = limit > 0 ? Math.min(100, Math.round((sent / limit) * 100)) : 0;
  const latest = (runs.data?.runs ?? []).find((r) => isToday(r.startedAt));
  return (
    <Widget title={t('desktopEmployees.w.work')} icon={<IconChecklist size={16} stroke={2} />} kind="today" testId="widget-work-today">
      {!v2On ? (
        <Empty k="desktopEmployees.w.v2off" />
      ) : !counts || !b ? (
        <Loader size="sm" type="dots" />
      ) : (
        <>
          <div className="vq-de-counts">
            {WORK_TILES.map((w) => (
              <div key={w.id} className={`vq-de-count is-${w.tone}`} data-testid={`work-${w.id}`}>
                <span className="vq-de-count__label">{t(w.key)}</span>
                <span className="vq-de-count__n">{(counts[w.id] ?? 0).toLocaleString(locale)}</span>
              </div>
            ))}
          </div>
          <div className="vq-de-meter" data-tone={pct >= 90 ? 'danger' : pct >= 60 ? 'warning' : 'ok'} data-testid="work-messages">
            <div className="vq-de-meter__row">
              <span className="vq-de-meter__label">{t('desktopEmployees.w.messages')}</span>
              <span className="vq-de-list__when">{t('desktopEmployees.w.messagesOf', { sent, limit })}</span>
            </div>
            <span className="vq-de-meter__track" role="meter" aria-label={t('desktopEmployees.w.messages')} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={sent}>
              <span className="vq-de-meter__fill" style={{ width: `${pct}%` }} />
            </span>
          </div>
          {latest ? (
            <p className="vq-de-latest">
              <span className="vq-de-latest__text">{latest.outcome?.summary || t(DUTY_KEY[latest.dutyKind] ?? 'desktopEmployees.now.task')}</span>
              <span className="vq-de-list__when">{agoLabel(latest.startedAt, locale, t)}</span>
            </p>
          ) : null}
        </>
      )}
    </Widget>
  );
}

function holdLine(t: ReturnType<typeof useT>['t'], h: Hold): string {
  const what = typeof h.preview?.text === 'string' && h.preview.text ? h.preview.text : textOf(t, h.reason, toolLabel(h.tool));
  return h.leadName && !what.includes(h.leadName) ? `${what} · ${h.leadName}` : what;
}

/** Waiting for you: its pending holds with big Approve / Reject. */
export function WaitingWidget({ employeeId, active, v2On }: { employeeId: string; active: boolean; v2On: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: V2_KEYS.holds('pending', employeeId), queryFn: () => AiEmployeesV2Service.holds('pending', employeeId), enabled: active && v2On, refetchInterval: 30_000, retry: false });
  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'reject' }) => AiEmployeesV2Service.decide(id, { action }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ai-employees-v2', 'holds'] });
      void qc.invalidateQueries({ queryKey: V2_KEYS.summaries });
    },
    onError: (err) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) }),
  });
  const holds = q.data?.holds ?? [];
  return (
    <Widget title={t('desktopEmployees.w.waiting')} icon={<IconClockPause size={16} stroke={2} />} kind="waiting" testId="widget-waiting" tone={holds.length ? 'alert' : undefined}>
      {!v2On ? <Empty k="desktopEmployees.w.v2off" /> : q.isLoading ? <Loader size="sm" type="dots" /> : !holds.length ? <Empty k="desktopEmployees.w.waitingEmpty" /> : null}
      <Stack gap="sm">
        {holds.map((h) => {
          const busy = decide.isPending && decide.variables?.id === h.id;
          return (
            <div key={h.id} className="vq-de-hold">
              <Text size="sm" fw={600} lh={1.35}>
                {brandCase(holdLine(t, h))}
              </Text>
              <Group gap={8} mt={8} grow>
                <Button size="sm" radius="xl" color="success" leftSection={<IconCheck size={16} />} loading={busy && decide.variables?.action === 'approve'} disabled={busy} onClick={() => decide.mutate({ id: h.id, action: 'approve' })}>
                  {t('desktopEmployees.w.approve')}
                </Button>
                <Button size="sm" radius="xl" color="danger" variant="light" leftSection={<IconX size={16} />} loading={busy && decide.variables?.action === 'reject'} disabled={busy} onClick={() => decide.mutate({ id: h.id, action: 'reject' })}>
                  {t('desktopEmployees.w.reject')}
                </Button>
              </Group>
            </div>
          );
        })}
      </Stack>
    </Widget>
  );
}

/** Diary: today's lines from `GET …/:id/diary`. */
export function DiaryWidget({ employeeId, active, v2On }: { employeeId: string; active: boolean; v2On: boolean }) {
  const { t } = useT();
  const today = new Date().toISOString().slice(0, 10);
  const q = useQuery({ queryKey: V2_KEYS.diary(employeeId, today), queryFn: () => AiEmployeesV2Service.diary(employeeId), enabled: active && v2On, retry: false });
  const items = (q.data?.items ?? []).slice(0, 6);
  return (
    <Widget title={t('desktopEmployees.w.diary')} icon={<IconBook2 size={16} stroke={2} />} kind="diary" testId="widget-diary">
      {!v2On ? <Empty k="desktopEmployees.w.v2off" /> : q.isLoading ? <Loader size="sm" type="dots" /> : !items.length ? <Empty k="desktopEmployees.w.diaryEmpty" /> : null}
      <ul className="vq-de-list">
        {items.map((it, i) => (
          <li key={`${it.at}-${i}`}>
            {/* One status word per row (critique r2 #26): a held row is Waiting, a refused one Refused. */}
            <span className={`vq-de-pill is-${it.section}`}>
              {it.section === 'held'
                ? t(it.kind === 'diary.refused' ? 'desktopEmployees.w.pillRefused' : 'desktopEmployees.w.pillWaiting')
                : t(`webEmployeesV2.diary.${it.section}` as AppKey)}
            </span>
            <span className="vq-de-list__text">{brandCase(textOf(t, it, it.kind))}</span>
          </li>
        ))}
      </ul>
    </Widget>
  );
}

/** Report card: probation days left, or its grade against the team. */
export function ProbationWidget({ employeeId, active, v2On }: { employeeId: string; active: boolean; v2On: boolean }) {
  const { t } = useT();
  const q = useQuery({ queryKey: V2_KEYS.probation(employeeId), queryFn: () => AiEmployeesV2Service.probation(employeeId), enabled: active && v2On, retry: false });
  const p = q.data;
  let grade: 'good' | 'ok' | 'bad' | null = null;
  if (p?.result) {
    const share = p.result.total ? p.result.matches / p.result.total : 0;
    grade = p.result.failed ? 'bad' : share >= 0.8 ? 'good' : share >= 0.5 ? 'ok' : 'bad';
  }
  return (
    <Widget title={t('desktopEmployees.w.probation')} icon={<IconRosette size={16} stroke={2} />} kind="probation" testId="widget-probation">
      {!v2On ? (
        <Empty k="desktopEmployees.w.v2off" />
      ) : !p ? (
        <Loader size="sm" type="dots" />
      ) : (
        <Stack gap={6}>
          {grade ? <span className={`vq-de-grade is-${grade}`}>{t(`desktopEmployees.grade.${grade}` as AppKey)}</span> : null}
          <Text size="md" fw={600}>
            {p.phase === 'shadow' ? t('desktopEmployees.w.trial', { n: daysLeft(p.shadowUntil) }) : t('desktopEmployees.w.live')}
          </Text>
          {p.result ? (
            <Text size="sm" c="dimmed">
              {t('webEmployeesV2.probation.score', { matches: p.result.matches, total: p.result.total })}
            </Text>
          ) : null}
        </Stack>
      )}
    </Widget>
  );
}

/** Last actions from the journal, each with Undo when it can be undone. */
export function ActionsWidget({ employeeId, active, v2On }: { employeeId: string; active: boolean; v2On: boolean }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: V2_KEYS.journal(employeeId, 'write'), queryFn: () => AiEmployeesV2Service.journal(employeeId, { kind: 'write' }), enabled: active && v2On, retry: false });
  const undo = useMutation({
    mutationFn: (rowId: string) => AiEmployeesV2Service.undoRow(rowId),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webEmployeesV2.undo.done') });
      void qc.invalidateQueries({ queryKey: ['ai-employees-v2', 'journal', employeeId] });
    },
    onError: (err) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) }),
  });
  const rows = (q.data?.rows ?? []).slice(0, 5);
  return (
    <Widget title={t('desktopEmployees.w.actions')} icon={<IconHistory size={16} stroke={2} />} kind="actions" testId="widget-actions">
      {!v2On ? <Empty k="desktopEmployees.w.v2off" /> : q.isLoading ? <Loader size="sm" type="dots" /> : !rows.length ? <Empty k="desktopEmployees.w.actionsEmpty" /> : null}
      <ul className="vq-de-list is-actions">
        {rows.map((r) => (
          <li key={r.id}>
            <span className="vq-de-list__text">
              {brandCase(textOf(t, r.result, toolLabel(r.tool)))}
              {r.leadName ? ` · ${r.leadName}` : ''}
            </span>
            <span className="vq-de-list__when">{agoLabel(r.createdAt, locale, t)}</span>
            <span className="vq-de-list__slot">
            {r.undone ? (
              <span className="vq-de-pill is-stopped">{t('webEmployeesV2.undo.undone')}</span>
            ) : r.undoable ? (
              <Button size="compact-sm" radius="xl" variant="light" leftSection={<IconArrowBackUp size={14} />} loading={undo.isPending && undo.variables === r.id} onClick={() => undo.mutate(r.id)}>
                {t('webEmployeesV2.undo')}
              </Button>
            ) : null}
            </span>
          </li>
        ))}
      </ul>
    </Widget>
  );
}
