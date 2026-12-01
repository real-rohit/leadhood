'use client';

import 'react-grid-layout/css/styles.css';
import './desks.css';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { GridLayout, useContainerWidth } from 'react-grid-layout';
import { IconChevronDown, IconChevronLeft, IconLayoutDashboard } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { CUSTOM_WIDGET_DEF, WIDGET_APP, WIDGET_BY_KIND } from '../widgets/registry';
import { useCustomWidgetDefs } from '../widgets/kinds/Custom';
import { BREAKPOINTS, COLS, GUTTER, pack, span, unitFor, type Bp } from '../widgets/grid';
import { WidgetCard } from '../widgets/WidgetCard';
import { widgetBus } from '../widgets/bridge';
import { Empty } from '../widgets/primitives';
import type { WidgetKind, WidgetSize } from '../widgets/types';
import classes from '../widgets/widgets.module.css';
import { deskName, type MyDesk } from './api';
import { DeskSwitcherMenu } from './DeskSwitcher';

const bpFor = (width: number): Bp => (width >= BREAKPOINTS.lg ? 'lg' : width >= BREAKPOINTS.md ? 'md' : 'sm');
const noop = () => undefined;
/** The desk header (40) + its gap (16); the safe-area padding is read from the page. */
const HEADER_ROOM = 56;
/** Same cap as the Classic home's own widgets (DesktopWidgets surface="page"). */
const PAGE_UNIT_MAX = 128;

type Cell = { i: string; kind: WidgetKind; size: WidgetSize; settings: Record<string, string> };

/**
 * One dashboard desk: its dashboards as live dashboard widgets (large, in the desk's order) and its
 * widgets beside them, packed on the desktop widget grid (`widgets/grid.ts`). Read-only here: the
 * owner changes a desk in "Edit desks". Widgets this member's role cannot read are left out, and
 * the server already dropped dashboards they cannot open.
 */
export function DeskDesktop({
  desk,
  desks,
  active = true,
  canManage,
  onBack,
  onPick,
  onEdit,
  headless = false,
  surface = 'desktop',
}: {
  desk: MyDesk;
  desks: MyDesk[];
  active?: boolean;
  canManage: boolean;
  onBack: () => void;
  onPick: (deskId: string) => void;
  onEdit: () => void;
  /** In the desk drawer (DeskDrawer): the drawer draws the desk tabs, no header here. */
  headless?: boolean;
  /** `page`: a section of the Classic home (solid cards, unit from the width, the page scrolls). */
  surface?: 'desktop' | 'page';
}) {
  const { t } = useT();
  const { hasPermission, userRole } = usePermissions();
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true });
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(0);
  // The grid unit follows the space under the header (like the main desktop).
  const page = surface === 'page';
  useEffect(() => {
    // A page grows with its content: its height must not feed the unit back.
    if (!rootEl || page) return;
    const read = () => {
      const cs = getComputedStyle(rootEl);
      const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      setHeight(Math.max(0, rootEl.clientHeight - pad - (headless ? 0 : HEADER_ROOM)));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(rootEl);
    return () => ro.disconnect();
  }, [rootEl, headless, page]);
  const custom = useCustomWidgetDefs(CUSTOM_WIDGET_DEF, desk.widgets.some((w) => w.kind === 'custom'));
  const bp = bpFor(width);
  const cols = COLS[bp];
  const unit = page ? Math.min(PAGE_UNIT_MAX, unitFor(bp, width, 0)) : unitFor(bp, width, height);
  const gridWidth = bp === 'sm' ? width : Math.min(width, span(cols, unit));

  const cells = useMemo<Cell[]>(() => {
    // One dashboard on a wide desk gets the extra large tile (8 × 4) with the widgets stacked beside
    // it, so the live dashboard fills the desk instead of a small card above an empty screen.
    const dashSize: WidgetSize = desk.dashboards.length === 1 && bp === 'lg' ? 'xlarge' : 'large';
    const dash = desk.dashboards.map((d) => ({ i: `dash-${d.id}`, kind: 'dashboard' as WidgetKind, size: dashSize, settings: { dashboardId: d.id, fixed: '1' } }));
    const widgets = desk.widgets
      // A custom widget shows only when it is published for this member.
      .filter((w) => (w.kind === 'custom' ? custom.has(w.widgetId) : WIDGET_BY_KIND[w.kind]?.canSee({ role: userRole, hasPermission })))
      .map((w, n) => ({ i: `w-${w.kind}-${n}`, kind: w.kind, size: w.size, settings: (w.kind === 'custom' ? { widgetId: w.widgetId! } : {}) as Record<string, string> }));
    return [...dash, ...widgets];
  }, [desk, userRole, hasPermission, bp, custom]);

  const layout = useMemo(() => pack(cells.map((c) => ({ i: c.i, size: c.size })), bp, false), [cells, bp]);

  const open = (c: Cell) => {
    const app = WIDGET_APP[c.kind];
    if (!app) return;
    if (c.kind === 'dashboard') widgetBus.openApp(app, { dashboardId: c.settings.dashboardId });
    else widgetBus.openApp(app);
  };

  const vars = { '--widgets-unit': `${unit}px`, '--widgets-gutter': `${GUTTER}px`, '--widgets-grid-width': `${gridWidth}px` } as CSSProperties;

  return (
    <div
      className={`${classes.root} vq-desk-view`}
      style={vars}
      data-bp={bp}
      data-surface={surface}
      data-testid="desk-desktop"
      data-desk={desk.id}
      ref={setRootEl}
    >
      {headless ? null : (
      <header className="vq-desk-view__header">
        <button type="button" className="vq-de-back" onClick={onBack} data-testid="desk-back">
          <IconChevronLeft size={16} stroke={2.2} aria-hidden />
          {t('webDesktopDesks.switcher.myDesktop')}
        </button>
        <DeskSwitcherMenu desks={desks} currentId={desk.id} canManage={canManage} onPick={onPick} onEdit={onEdit}>
          <button type="button" className="vq-de-back vq-desk-view__title" data-testid="desk-switcher" aria-label={t('webDesktopDesks.switcher.label')}>
            <IconLayoutDashboard size={16} aria-hidden />
            <span>{deskName(desk, t)}</span>
            <IconChevronDown size={14} aria-hidden />
          </button>
        </DeskSwitcherMenu>
      </header>
      )}

      <div ref={containerRef} className={classes.measure}>
        {cells.length === 0 ? (
          <div className="vq-desk-view__empty">
            <Empty icon={<IconLayoutDashboard size={22} />} tone="neutral" text={t('webDesktopDesks.empty')} />
          </div>
        ) : mounted && width > 0 && active ? (
          <GridLayout
            className={classes.grid}
            width={gridWidth}
            layout={layout}
            gridConfig={{ cols, rowHeight: unit, margin: [GUTTER, GUTTER], containerPadding: [0, 0] }}
            dragConfig={{ enabled: false }}
            resizeConfig={{ enabled: false }}
          >
            {cells.map((c) => (
              <div key={c.i} data-size={c.size} data-kind={c.kind}>
                <WidgetCard def={c.kind === 'custom' ? custom.defFor(c) : WIDGET_BY_KIND[c.kind]} size={c.size} settings={c.settings} onSettings={noop} onOpen={WIDGET_APP[c.kind] ? () => open(c) : undefined} />
              </div>
            ))}
          </GridLayout>
        ) : null}
      </div>
    </div>
  );
}
