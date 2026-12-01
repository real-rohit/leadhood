'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Select } from '@mantine/core';
import { IconLayoutDashboard } from '@tabler/icons-react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { useT } from '@/i18n/app';
import { DashboardIcon } from '@/components/custom-dashboards/icons';
import { DashboardFrame } from '@/components/custom-dashboards/DashboardFrame';
import { dashboardsApi, DASHBOARDS_KEY } from '@/components/custom-dashboards/api';
import { useDashboards } from '../data';
import { Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable } from './shared';
import classes from '../widgets.module.css';

dayjs.extend(relativeTime);

/** The width a live dashboard is laid out at before it is scaled into the widget. */
const LIVE_WIDTH = 1180;

/**
 * The dashboard itself, live, scaled down to fit the widget (large and extra large). It runs as in
 * its window (same sandboxed frame, same data), but takes no pointer: a tap on the widget opens the
 * dashboard's window, where it is used.
 */
function LiveDashboard({ id }: { id: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const q = useQuery({ queryKey: [...DASHBOARDS_KEY, id], queryFn: () => dashboardsApi.get(id), staleTime: 60_000 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / LIVE_WIDTH));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', borderRadius: 'var(--widgets-inner-radius)', background: 'var(--mantine-color-body)' }}>
      {q.data && scale > 0 ? (
        <div style={{ position: 'absolute', top: 0, left: 0, width: LIVE_WIDTH, height: `${100 / scale}%`, transform: `scale(${scale})`, transformOrigin: '0 0', pointerEvents: 'none' }} aria-hidden>
          <DashboardFrame dashboardId={q.data.id} html={q.data.html} canManage={false} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * One custom dashboard on the desktop: the chosen one, else the first pinned, else the newest.
 * Small and medium show its name, icon and last update; large and extra large show the dashboard
 * itself, live (LiveDashboard). A tap opens it.
 */
export function DashboardWidget({ size, settings, onSettings, preview }: WidgetProps) {
  const { t, locale } = useT();
  const q = useDashboards();
  const list = q.data?.dashboards ?? [];
  const chosen = list.find((d) => d.id === settings.dashboardId) ?? list.find((d) => d.pinned) ?? list[0];

  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      {!chosen ? (
        <Empty icon={<IconLayoutDashboard size={22} />} tone="neutral" text={t('webDesktopWidgets.dashboard.emptyAction')} />
      ) : (
        (size === 'large' || size === 'xlarge') && !preview ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minHeight: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <DashboardIcon name={chosen.displayIcon} size={18} />
              <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 650, overflowWrap: 'anywhere' }}>{chosen.displayName}</span>
              {list.length > 1 && settings.fixed !== '1' && (
                <Select
                  size="xs"
                  radius="md"
                  w={170}
                  className="no-drag"
                  aria-label={t('webDesktopWidgets.dashboard.pick')}
                  value={chosen.id}
                  onChange={(v) => v && onSettings({ ...settings, dashboardId: v })}
                  data={list.map((d) => ({ value: d.id, label: d.displayName }))}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  comboboxProps={{ withinPortal: true }}
                  searchable
                  allowDeselect={false}
                />
              )}
            </div>
            <LiveDashboard id={chosen.id} />
          </div>
        ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minHeight: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1 }}>
            <div className={classes.chip} style={{ width: size === 'small' ? 48 : 60, height: size === 'small' ? 48 : 60, borderRadius: 14, background: 'var(--color-series-2)' }}>
              <DashboardIcon name={chosen.displayIcon} size={size === 'small' ? 28 : 34} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: size === 'small' ? 16 : 19, fontWeight: 700, letterSpacing: '-0.01em', lineHeight: 1.2, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                {chosen.displayName}
              </div>
              {size !== 'small' && (
                <div className={classes.sub}>{t('webDesktopWidgets.dashboard.updated', { when: dayjs(chosen.updatedAt).locale(locale.split('-')[0]).fromNow() })}</div>
              )}
            </div>
          </div>
          {size !== 'small' && chosen.description && (
            <div className={classes.sub} style={{ overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: size === 'medium' ? 1 : 4, WebkitBoxOrient: 'vertical' }}>
              {chosen.description}
            </div>
          )}
        </div>
        )
      )}
    </Loadable>
  );
}
