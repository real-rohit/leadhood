'use client';

import { IconChecklist, IconTrophy, IconMessageCircle, IconPhone, IconUserPlus, IconWalk } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useTodaySnapshot } from '../data';
import { CountUp, Sparkline } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable } from './shared';
import classes from '../widgets.module.css';

type Tone = 'toneInfo' | 'toneSuccess' | 'toneWarning' | 'toneDanger' | 'toneCaution';

/** Leads in a "visit" stage (showroom / factory / site visit); null when the org has no such stage. */
export function visitsFrom(pipeline: { name: string; count: number }[] | undefined): number | null {
  const rows = (pipeline ?? []).filter((p) => /visit/i.test(p.name));
  return rows.length ? rows.reduce((s, p) => s + p.count, 0) : null;
}

export function TodayWidget({ size }: WidgetProps) {
  const { t } = useT();
  const q = useTodaySnapshot();
  const d = q.data;
  const visits = visitsFrom(d?.pipeline);
  const tiles: { key: string; label: AppKey; icon: typeof IconUserPlus; value: number; tone: Tone; was?: number }[] = d
    ? [
        { key: 'leads', label: 'webDesktopWidgets.today.leads', icon: IconUserPlus, value: d.pulse.newLeads, tone: 'toneSuccess', was: d.pulse.yesterday.newLeads },
        { key: 'chats', label: 'webDesktopWidgets.today.chats', icon: IconMessageCircle, value: d.inbox.open, tone: 'toneInfo' },
        {
          key: 'tasks',
          label: 'webDesktopWidgets.today.tasks',
          icon: IconChecklist,
          value: d.tasks.dueToday + d.tasks.overdue,
          tone: d.tasks.overdue > 0 ? 'toneDanger' : 'toneWarning',
        },
        visits === null
          ? { key: 'calls', label: 'webDesktopWidgets.today.calls', icon: IconPhone, value: d.pulse.calls, tone: 'toneCaution', was: d.pulse.yesterday.calls }
          : { key: 'visits', label: 'webDesktopWidgets.today.visits', icon: IconWalk, value: visits, tone: 'toneCaution' },
      ]
    : [];
  const big = size === 'large' || size === 'xlarge';
  const shown = size === 'small' ? tiles.slice(0, 3) : tiles;
  const spark = (d?.flow.buckets ?? []).slice(0, (d?.flow.current ?? 0) + 1).map((b) => b.inbound);
  const gridClass = size === 'small' ? classes.tilesSmall : size === 'large' ? classes.tilesTwo : '';

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
        <div className={`${classes.tiles} ${gridClass}`}>
          {shown.map((tile) => {
            const Icon = tile.icon;
            return (
              <div key={tile.key} className={`${classes.tile} ${size === 'small' ? classes.tileRow : ''}`}>
                {/* one label colour for every tile (critique r2 #4); the tone stays on the icon */}
                <div className={classes.tileLabel}>
                  <Icon className={`${classes.tileIcon} ${classes[tile.tone]}`} size={14} stroke={2.4} />
                  <span className={classes.tileLabelText}>{t(tile.label)}</span>
                </div>
                <div className={classes.tileValue} style={big ? { fontSize: 40 } : undefined}>
                  <CountUp value={tile.value} />
                </div>
                {/* Same sub-line slot in every big tile, so the numerals share one baseline. */}
                {big && <div className={`${classes.sub} ${classes.tileSlot}`}>{tile.was !== undefined ? t('webDesktopWidgets.vsYesterday', { n: tile.was }) : ''}</div>}
              </div>
            );
          })}
        </div>
        {/* the tiles size to their content; the week's flow fills the rest (no half-empty tiles) */}
        {size !== 'small' && spark.length > 1 && <Sparkline id="today" data={spark} color="var(--color-series-1)" />}
        {big && (
          <div className={`${classes.pill} ${classes.toneSuccess}`} style={{ alignSelf: 'flex-start' }}>
            <IconTrophy size={12} stroke={2.4} /> {t('webDesktopWidgets.target.won', { n: d?.pulse.wonToday ?? 0 })}
          </div>
        )}
      </div>
    </Loadable>
  );
}
