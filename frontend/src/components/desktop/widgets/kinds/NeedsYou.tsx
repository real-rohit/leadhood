'use client';

import { IconMoodHappy } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { widgetBus } from '../bridge';
import { usePendingApprovals, useWaitingEscalations } from '../data';
import { CountUp, Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, relTime, rowTap, heroSize } from './shared';
import { FitList } from '../FitList';
import classes from '../widgets.module.css';

type Item = { key: string; kind: 'chat' | 'approval'; name: string; since: string | null; open: () => void };

/**
 * What waits for a person: customers the AI handed over (escalations) and discount approvals
 * (owner / admin / manager), oldest first. A row opens its queue.
 */
export function NeedsYouWidget({ size, preview }: WidgetProps) {
  const { t, locale } = useT();
  const { hasPermission } = usePermissions();
  const canApprove = hasPermission(Permission.MANAGE_WORKFLOWS);
  const esc = useWaitingEscalations();
  const appr = usePendingApprovals(canApprove);
  const chats = esc.data?.counts?.needs_agent ?? esc.data?.items.length ?? 0;
  const approvals = canApprove ? (appr.data?.length ?? 0) : 0;
  const items: Item[] = [
    ...(esc.data?.items ?? []).map((e) => ({
      key: `e-${e.leadId}`,
      kind: 'chat' as const,
      name: e.leadName || e.customerPhone || '',
      since: e.pausedSince ?? e.customerWaitingAt ?? null,
      open: () => widgetBus.openApp('escalations'),
    })),
    ...(canApprove ? (appr.data ?? []) : []).map((a) => ({
      key: `a-${a.id}`,
      kind: 'approval' as const,
      name: a.customerName || a.customerPhone || '',
      since: a.createdAt,
      open: () => widgetBus.openApp('/dashboard/approvals'),
    })),
  ].sort((a, b) => new Date(a.since ?? 0).getTime() - new Date(b.since ?? 0).getTime());
  const total = chats + approvals;
  const limit = 8;

  return (
    <Loadable loading={esc.isLoading} error={esc.isError} retry={() => void esc.refetch()} rows={3}>
      {total === 0 ? (
        <Empty icon={<IconMoodHappy size={22} />} text={t('webDesktopWidgets.needsYou.empty')} />
      ) : size === 'small' ? (
        <div className={classes.stack}>
          <div className={`${classes.label} ${classes.toneDanger}`}>{t('webDesktopWidgets.needsYou.label')}</div>
          <div className={classes.hero} style={heroSize(52)}>
            <CountUp value={total} />
          </div>
          <div className={classes.sub} style={{ marginTop: 12 }}>
            {t('webDesktopWidgets.needsYou.chats')} · <span className={classes.num}>{chats}</span>
            {canApprove && (
              <>
                {' · '}
                {t('webDesktopWidgets.needsYou.approvals')} · <span className={classes.num}>{approvals}</span>
              </>
            )}
          </div>
        </div>
      ) : (
        <FitList total={Math.max(total, items.length)} more={(n) => t('webDesktopWidgets.needsYou.more', { n })}>
          {items.slice(0, limit).map((it) => (
            <li key={it.key} className={classes.row} data-testid="needs-row" {...rowTap(preview, it.open)}>
              <span className={`${classes.dot} ${it.kind === 'chat' ? classes.toneDanger : classes.toneWarning}`} />
              <span className={classes.rowTitle}>{it.name}</span>
              <span className={`${classes.pill} ${it.kind === 'chat' ? classes.toneDanger : classes.toneWarning}`}>
                {it.kind === 'chat' ? t('webDesktopWidgets.needsYou.chat') : t('webDesktopWidgets.needsYou.approval')}
              </span>
              <span className={classes.rowMeta}>{relTime(it.since, locale)}</span>
            </li>
          ))}
        </FitList>
      )}
    </Loadable>
  );
}
