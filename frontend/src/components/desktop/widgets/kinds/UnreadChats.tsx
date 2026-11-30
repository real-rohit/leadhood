'use client';

import { IconMessageCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { widgetBus } from '../bridge';
import { useUnreadChats, type UnreadChat } from '../data';
import { CountUp, Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, relTime, rowTap, heroSize } from './shared';
import { FitList } from '../FitList';
import classes from '../widgets.module.css';

export const chatName = (c: UnreadChat) => c.lead?.name || c.customer?.name || c.customerPhone || '';
export const openChat = (id: string) => widgetBus.openApp(`/dashboard/inbox?conversationId=${encodeURIComponent(id)}`);

/** Unread chats: how many, and the three newest with who wrote and their last line. */
export function UnreadChatsWidget({ size, preview }: WidgetProps) {
  const { t, locale } = useT();
  const q = useUnreadChats();
  const rows = q.data?.items ?? [];
  const total = q.data?.total ?? rows.length;
  const line = (c: UnreadChat) => c.lastMessage?.content?.trim() || (c.lastMessage?.mediaType ? t('webDesktopWidgets.unread.media') : '');

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} rows={3}>
      {total === 0 ? (
        <Empty icon={<IconMessageCheck size={22} />} text={t('webDesktopWidgets.unread.empty')} />
      ) : size === 'small' ? (
        <div className={classes.stack}>
          <div className={`${classes.label} ${classes.toneInfo}`}>{t('webDesktopWidgets.unread.label')}</div>
          <div className={classes.hero} style={heroSize(52)}>
            <CountUp value={total} />
          </div>
          <span className={`${classes.sub} ${classes.stackFoot}`} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {rows[0] ? chatName(rows[0]) : ''}
          </span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minHeight: 0 }}>
          {size === 'large' && (
            <div className={classes.stack} style={{ flex: 'none' }}>
              <div className={`${classes.label} ${classes.toneInfo}`}>{t('webDesktopWidgets.unread.label')}</div>
              <div className={classes.hero} style={heroSize(44)}>
                <CountUp value={total} />
              </div>
            </div>
          )}
          <FitList total={total} more={(n) => t('webDesktopWidgets.unread.more', { n })}>
            {rows.slice(0, 8).map((c) => (
              <li key={c.id} className={classes.row} data-testid="unread-row" {...rowTap(preview, () => openChat(c.id))}>
                <span className={`${classes.dot} ${classes.toneInfo}`} />
                <span className={classes.rowText}>
                  <span className={classes.rowTitle}>{chatName(c)}</span>
                  {line(c) && <span className={classes.rowSub}>{line(c)}</span>}
                </span>
                <span className={`${classes.pill} ${classes.toneInfo}`}>
                  <span className={classes.num}>{c.unreadCount > 99 ? '99+' : c.unreadCount}</span>
                </span>
                {size === 'large' && <span className={classes.rowMeta}>{relTime(c.lastMessageAt, locale)}</span>}
              </li>
            ))}
          </FitList>
        </div>
      )}
    </Loadable>
  );
}
