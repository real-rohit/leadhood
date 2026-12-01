'use client';

import { IconConfetti } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { useTasksToday } from '../data';
import { CountUp, Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, heroSize } from './shared';
import { FitList } from '../FitList';
import classes from '../widgets.module.css';

export function TasksWidget({ size }: WidgetProps) {
  const { t, locale } = useT();
  const q = useTasksToday();
  const rows = [...(q.data ?? [])].sort((a, b) => Number(b.isOverdue) - Number(a.isOverdue) || dayjs(a.dueAt ?? 0).valueOf() - dayjs(b.dueAt ?? 0).valueOf());
  const late = rows.filter((r) => r.isOverdue).length;
  // Open tasks due today (or with no date); late = still open from an earlier day or earlier today.
  const due = rows.length - late;
  const limit = 12;
  const time = (iso: string | null) => (iso ? new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '');

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} rows={3}>
      {rows.length === 0 ? (
        <Empty icon={<IconConfetti size={22} />} text={t('webDesktopWidgets.tasks.empty')} />
      ) : size === 'small' ? (
        <div className={classes.stack}>
          <div className={classes.label}>{t('webDesktopWidgets.tasks.toDo')}</div>
          <div className={classes.hero} style={heroSize(52)}>
            <CountUp value={rows.length} />
          </div>
          {late > 0 ? (
            <span className={`${classes.pill} ${classes.toneDanger} ${classes.stackFoot}`} style={{ alignSelf: 'flex-start' }}>
              <span className={classes.num}>{late}</span> {t('webDesktopWidgets.tasks.late')}
            </span>
          ) : (
            <span className={`${classes.sub} ${classes.stackFoot}`}>{rows[0] ? time(rows[0].dueAt) : ''}</span>
          )}
        </div>
      ) : (
        <FitList
          total={rows.length}
          more={(n) => t('webDesktopWidgets.tasks.more', { n })}
          footer={
            size !== 'medium' ? (
              // A quiet summary closes the list at the bottom instead of an empty band.
              <span style={{ display: 'flex', gap: 4 }}>
                <span>
                  <span className={classes.num}>{due}</span> {t('webDesktopWidgets.tasks.due')}
                </span>
                {late > 0 && (
                  <span className={classes.toneDanger}>
                    · <span className={classes.num}>{late}</span> {t('webDesktopWidgets.tasks.late')}
                  </span>
                )}
              </span>
            ) : undefined
          }
        >
          {rows.slice(0, limit).map((r) => (
            <li key={r.id} className={classes.row}>
              <span className={`${classes.dot} ${r.isOverdue ? classes.toneDanger : classes.toneWarning}`} />
              <span className={classes.rowText}>
                <span className={classes.rowTitle}>{r.title}</span>
                {r.leadName && <span className={classes.rowSub}>{r.leadName}</span>}
              </span>
              {r.isOverdue ? (
                <span className={`${classes.pill} ${classes.toneDanger}`}>{t('webDesktopWidgets.tasks.late')}</span>
              ) : (
                <span className={classes.rowMeta}>{time(r.dueAt)}</span>
              )}
            </li>
          ))}
        </FitList>
      )}
    </Loadable>
  );
}
