'use client';

import { AnimatePresence, motion as m } from 'motion/react';
import { useQuery } from '@tanstack/react-query';
import { IconBell } from '@tabler/icons-react';
import { motion as tokens } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import { useMotionLevel } from '@/components/assistant/motion';
import { agoLabel } from '@/components/assistant/brain/brainFormat';
import { api } from '@/utils/api';
import classes from './menubar.module.css';
import { CONTROL_CENTER_SPRING, usePanelKeys } from './ControlCenter';
import { useTodaySummary } from './useMenubarStatus';
import { usePrefsStore } from '../prefs/sync';
import { AgentFace } from '../face/AgentFace';
import { useAgentIdentity } from '../agent/identity';

interface Props {
  opened: boolean;
  onClose: () => void;
  now: Date | null;
  /** Where it opens from: under the top bar, or upward from the bottom-left tray. */
  anchor?: 'bar' | 'tray';
}

interface NotificationRow {
  id: string;
  title?: string | null;
  message?: string | null;
  createdAt?: string | null;
  isRead?: boolean;
}

const num = (n: number | undefined, locale: string) => (typeof n === 'number' ? Math.round(n).toLocaleString(locale) : '–');

/**
 * macOS Notification Center: a sheet that slides in from the right edge when the clock is clicked.
 * Big date, then widgets (Today counts, the agent's line) and the unread notifications (the same
 * `['notifications']` query as the bell, so both stay in step).
 */
export function NotificationCenter({ opened, onClose, now, anchor = 'bar' }: Props) {
  const { t, locale } = useT();
  const level = useMotionLevel();
  const panelRef = usePanelKeys(opened, onClose);
  // Customize desktop → Notifications: which cards the sheet shows.
  const showToday = usePrefsStore((s) => s.effective.notifications?.centerToday !== false);
  const showAgent = usePrefsStore((s) => s.effective.notifications?.centerAgent !== false);
  const agentIdentity = useAgentIdentity();
  const { summary, todayLine } = useTodaySummary(opened && (showToday || showAgent));
  const list = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<NotificationRow[]>('/notifications'), enabled: opened });
  const rows = (Array.isArray(list.data) ? list.data : []).slice(0, 8);

  const cards = [
    { id: 'leads', label: t('webDesktopMenubar.cc.leads'), value: num(summary?.totalLeads, locale) },
    { id: 'won', label: t('webDesktopMenubar.cc.won'), value: num(summary?.wonLeads, locale) },
    { id: 'ai', label: t('webDesktopMenubar.cc.aiHandled'), value: typeof summary?.aiHandledRate === 'number' ? `${Math.round(summary.aiHandledRate)}%` : '–' },
    {
      id: 'reply',
      label: t('webDesktopMenubar.cc.replyTime'),
      value: typeof summary?.avgResponseTimeMinutes === 'number' ? t('webDesktopMenubar.cc.minutes', { n: Math.round(summary.avgResponseTimeMinutes) }) : '–',
    },
  ];
  const transition = level === 'full' ? CONTROL_CENTER_SPRING : { duration: level === 'off' ? 0 : tokens.duration.effects / 1000 };

  return (
    <AnimatePresence>
      {opened ? (
        <>
          <div key="nc-scrim" className={classes.ccScrim} data-anchor={anchor} onClick={onClose} aria-hidden />
          <m.aside
            key="nc-panel"
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={t('webDesktopMenubar.nc.title')}
            data-testid="notification-center"
            className={classes.nc}
            data-anchor={anchor}
            initial={{ x: anchor === 'tray' ? '-110%' : '110%' }}
            animate={{ x: 0 }}
            exit={{ x: anchor === 'tray' ? '-110%' : '110%' }}
            transition={transition}
          >
            <header className={classes.ncHead}>
              <span className={classes.ncWeekday}>{now?.toLocaleDateString(locale, { weekday: 'long' })}</span>
              <span className={classes.ncDate}>{now?.toLocaleDateString(locale, { day: 'numeric', month: 'long' })}</span>
            </header>

            {showToday ? (
            <section className={classes.ncWidget} aria-label={t('webDesktopMenubar.cc.title')}>
              <span className={classes.ncGroupTitle}>{t('webDesktopMenubar.cc.title')}</span>
              <div className={classes.ncCards}>
                {cards.map((c) => (
                  <div key={c.id} className={classes.ncCard} data-testid={`cc-card-${c.id}`}>
                    <span className={classes.ncCardValue}>{c.value}</span>
                    <span className={classes.ncCardLabel}>{c.label}</span>
                  </div>
                ))}
              </div>
            </section>
            ) : null}

            {showAgent && todayLine?.line ? (
              <section className={classes.ncWidget}>
                <span className={classes.ncGroupTitle}>
                  <AgentFace mood="idle" hue={agentIdentity.hue} eyes={agentIdentity.eyes} size={16} disc /> {t('webDesktopLife.nc.agentLine', { agent: agentIdentity.name })}
                </span>
                <p className={classes.ncLine}>{todayLine.line}</p>
              </section>
            ) : null}

            <section className={classes.ncGroup} aria-label={t('webDesktopMenubar.nc.title')}>
              <span className={classes.ncGroupTitle}>{t('webDesktopMenubar.nc.title')}</span>
              {rows.length ? (
                rows.map((n) => (
                  <article key={n.id} className={classes.ncNote} data-unread={!n.isRead || undefined}>
                    <span className={classes.ncNoteIcon}>
                      <IconBell size={16} stroke={1.75} />
                    </span>
                    <span className={classes.ncNoteBody}>
                      <span className={classes.ncNoteTop}>
                        <strong>{n.title}</strong>
                        <time>{agoLabel(n.createdAt, locale, t)}</time>
                      </span>
                      {n.message ? <span className={classes.ncNoteText}>{n.message}</span> : null}
                    </span>
                  </article>
                ))
              ) : (
                <p className={classes.ncEmpty}>{t('webDesktopMenubar.nc.empty')}</p>
              )}
            </section>
          </m.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}
