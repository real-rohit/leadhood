'use client';

import 'react-grid-layout/css/styles.css';
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { GridLayout, useContainerWidth, type Layout, type LayoutItem } from 'react-grid-layout';
import { Button } from '@mantine/core';
import { IconCheck, IconLayoutGrid, IconPlus, IconRestore } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuthStore } from '@/store/auth.store';
import { CUSTOM_WIDGET_DEF, WIDGETS, WIDGET_APP, WIDGET_BY_KIND } from './registry';
import { useCustomWidgetDefs } from './kinds/Custom';
import { MULTI_INSTANCE, useWidgetLayout } from './layout-store';
import { useDesktopStore } from '../desktopStore';
import { AGENT_CELL, BREAKPOINTS, agentSlotFor, COLS, GUTTER, SIDE_ROWS, footprint, pack, sideRows, span, unitFor, type Bp } from './grid';
import type { WidgetKind, WidgetSize } from './types';
import { WidgetCard } from './WidgetCard';
import { SizeMenu, type SizeMenuState } from './SizeMenu';
import { WidgetGallery } from './WidgetGallery';
import { galleryDrag } from './drag';
import { springEasing } from './motion';
import { ADD_CUSTOM_WIDGET_EVENT, widgetBus } from './bridge';
import { WIDGET_COMMAND_EVENT, type WidgetCommand } from './commands';
import { useLiveWidgets } from './data';
import classes from './widgets.module.css';

export { AGENT_CELL };

export interface DesktopWidgetsProps {
  /** Controlled edit mode (jiggle). Leave out to let the widgets own it. */
  editing?: boolean;
  onEditingChange?: (editing: boolean) => void;
  /** Controlled "Add widget" sheet (e.g. from the menu bar). */
  galleryOpen?: boolean;
  onGalleryOpenChange?: (open: boolean) => void;
  /**
   * What sits in the centre cell. The shell can pass the agent here, or render the agent itself on
   * top and leave this empty: the cell stays free either way. `reserveCenter={false}` drops it.
   */
  center?: ReactNode;
  reserveCenter?: boolean;
  /**
   * Fixed square unit in px. Leave out: the unit follows the space (12 columns across and the
   * agent's 6 rows down at lg), see `grid.ts`.
   */
  rowHeight?: number;
  /**
   * `desktop` (default): on the wallpaper around the agent, fitted to the shell's surface.
   * `page`: a plain page section (Classic mode home): no centre cell, solid cards, the unit follows
   * the width only, and the page scrolls. Same widgets, sizes, notes and order as the desktop
   * (one saved list); positions are packed for the page, because the desktop keeps its middle
   * columns for the agent. Moving a widget here changes its order on the desktop too.
   */
  surface?: 'desktop' | 'page';
  /** Override storage scope (stories / tests). */
  userId?: string;
  orgId?: string;
  className?: string;
}

function useControllable(value: boolean | undefined, onChange: ((v: boolean) => void) | undefined) {
  const [own, setOwn] = useState(false);
  const v = value ?? own;
  const set = useCallback((next: boolean) => {
    if (value === undefined) setOwn(next);
    onChange?.(next);
  }, [value, onChange]);
  return [v, set] as const;
}

const SNAP_CURVE = springEasing();
/** Page surface (Classic home): widgets stop growing here, so a wide monitor shows more of the page. */
const PAGE_UNIT_MAX = 128;

/** Widgets in the order they read on the desktop (top to bottom, left to right); unplaced ones last. */
function readingOrder<T extends { i: string }>(items: T[], lg: readonly LayoutItem[]): T[] {
  const at = new Map(lg.map((l) => [l.i, l]));
  const rank = (it: T) => {
    const l = at.get(it.i);
    return l ? l.y * 100 + l.x : Number.MAX_SAFE_INTEGER;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}
/** Extra top room in edit mode: toolbar height (36) + 16px gap − the top safe area (20). */
const EDIT_TOOLBAR_ROOM = 32;

/** The agent band's rows on md / sm (AGENT_SLOT heights). */
const AGENT_ROWS: Record<Bp, number> = { lg: SIDE_ROWS, md: 4, sm: 5 };

const bpFor = (width: number): Bp => (width >= BREAKPOINTS.lg ? 'lg' : width >= BREAKPOINTS.md ? 'md' : 'sm');

/** Height of the scroll box the widgets live in (the shell's surface), minus our own padding. */
function useAvailableHeight(el: HTMLElement | null) {
  const [h, setH] = useState(0);
  useEffect(() => {
    const box = el?.parentElement;
    if (!el || !box) return;
    const read = () => {
      const cs = getComputedStyle(el);
      // Never more than the visible part of the box: a parent that grows with us (a plain page,
      // not the shell's fixed surface) must not feed our own height back into the centring.
      const visible = window.innerHeight - Math.max(0, box.getBoundingClientRect().top);
      const outer = Math.min(box.clientHeight, visible);
      setH(Math.round(outer - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(box);
    window.addEventListener('resize', read);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', read);
    };
  }, [el]);
  return h;
}

/**
 * Desktop widgets on the wallpaper, around the central agent. A square-unit grid of 12 / 8 / 4
 * columns (`grid.ts`), fixed footprints (small / medium / large / extra large) from the
 * right-click / long-press menu with a live preview, iOS-style edit mode (jiggle, "−" badge,
 * poof), "Arrange" to auto-pack, and a gallery sheet to click or drag new widgets in.
 */
export function DesktopWidgets({
  editing: editingProp,
  onEditingChange,
  galleryOpen: galleryProp,
  onGalleryOpenChange,
  center,
  reserveCenter: reserveCenterProp = true,
  surface = 'desktop',
  rowHeight,
  userId,
  orgId,
  className,
}: DesktopWidgetsProps) {
  const { t } = useT();
  const page = surface === 'page';
  const reserveCenter = page ? false : reserveCenterProp;
  // Widgets refresh the moment a task, lead, follow-up… changes anywhere (record:changed).
  useLiveWidgets();
  const { hasPermission, userRole } = usePermissions();
  const me = useAuthStore((s) => s.userProfile);
  const [editing, setEditing] = useControllable(editingProp, onEditingChange);
  const [galleryOpen, setGalleryOpen] = useControllable(galleryProp, onGalleryOpenChange);
  const [menu, setMenu] = useState<SizeMenuState | null>(null);
  const [landed, setLanded] = useState<Record<string, number>>({});
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  /** Size being hovered in the size menu: shown live on the desktop, not saved. */
  const [preview, setPreview] = useState<{ i: string; size: WidgetSize } | null>(null);
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true });
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  // A page grows with its content: only the width sets the unit there.
  const height = useAvailableHeight(page ? null : rootEl);
  const bp = bpFor(width);
  const cols = COLS[bp];
  const unit = rowHeight ?? (page ? Math.min(PAGE_UNIT_MAX, unitFor(bp, width, 0)) : unitFor(bp, width, height));
  // Phones stretch to the width; larger screens keep square cells and centre the grid.
  const gridWidth = bp === 'sm' ? width : Math.min(width, span(cols, unit));

  // The Leadhood Super Admin in their own org gets the platform widgets and a platform default desktop.
  const platform = Boolean(me?.isSuperAdmin && !me?.viaSuperAdmin);
  const allowed = useMemo(() => WIDGETS.filter((w) => w.canSee({ role: userRole, hasPermission, platform })), [userRole, hasPermission, platform]);
  // Widget Studio widgets sit in the gallery next to the built-in ones.
  const custom = useCustomWidgetDefs(CUSTOM_WIDGET_DEF);
  const galleryWidgets = useMemo(() => [...custom.defs, ...allowed], [custom.defs, allowed]);
  const visible = useCallback((k: WidgetKind) => k === 'custom' || allowed.some((w) => w.kind === k), [allowed]);
  const store = useWidgetLayout(userId ?? me?.id, orgId ?? me?.organizationId, visible, platform ? 'super_admin' : userRole);
  const placedKinds = useMemo(
    () => new Set(store.items.filter((it) => !MULTI_INSTANCE.has(it.kind)).map((it) => (it.kind === 'custom' ? `custom:${it.settings?.widgetId}` : it.kind))),
    [store.items],
  );

  // Any layout change closes the widget menu (critique #33): it never floats over a reflow.
  const layoutSig = `${bp}|${width}|${height}|${editing}|${galleryOpen}|${store.items.map((it) => `${it.i}:${it.size}`).join(',')}|${(store.layouts[bp] ?? []).map((l) => `${l.i}@${l.x},${l.y}`).join(',')}`;
  const appWindow = useDesktopStore((st) => (st.window ? `${st.window.appId}:${st.window.open}:${st.window.minimized ?? false}` : 'none'));
  useEffect(() => {
    setMenu(null);
    setPreview(null);
  }, [layoutSig, appWindow]);

  // Escape leaves edit mode.
  useEffect(() => {
    if (!editing) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !galleryOpen && setEditing(false);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [editing, galleryOpen, setEditing]);

  // Phones / tablets: the agent band is a fixed number of rows, but its content is not (a nudge card
  // under the field adds ~180 px). Grow the band to its content and move the widgets down, so the
  // Tasks widget no longer sits on top of the agent's card. Measured from the content's own parts
  // (not the box, which follows the band), so growing never feeds back.
  const [agentGrow, setAgentGrow] = useState(0);
  useEffect(() => {
    if (!rootEl || bp === 'lg' || !reserveCenter) {
      setAgentGrow(0);
      return;
    }
    const agent = rootEl.querySelector<HTMLElement>('[data-testid="desktop-agent"]');
    if (!agent) return;
    const measure = () => {
      const parts = [...agent.children].filter((c) => Number.parseFloat(getComputedStyle(c).flexGrow) === 0) as HTMLElement[];
      const gap = Number.parseFloat(getComputedStyle(agent).rowGap) || 0;
      const content = parts.reduce((sum, c) => sum + c.offsetHeight, 0) + gap * Math.max(0, parts.length - 1);
      const rows = Math.ceil((content + GUTTER) / (unit + GUTTER));
      setAgentGrow(Math.max(0, rows - AGENT_ROWS[bp]));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(agent);
    for (const c of agent.children) ro.observe(c);
    return () => ro.disconnect();
  }, [rootEl, bp, unit, reserveCenter, store.items.length]);
  const grow = bp === 'lg' ? 0 : agentGrow;

  const layout = useMemo(() => {
    if (page) {
      // The page packs the shared list in the desktop's reading order (no agent cell).
      const sizeOf = (it: { i: string; size: WidgetSize }) => (preview?.i === it.i ? preview.size : it.size);
      return pack(readingOrder(store.items, store.layouts.lg ?? []).map((it) => ({ i: it.i, size: sizeOf(it) })), bp, false);
    }
    const ids = new Set(store.items.map((it) => it.i));
    const saved = (store.layouts[bp] ?? []).filter((l) => ids.has(l.i)).map((l) => ({ ...l, isResizable: false }));
    let base: LayoutItem[] = saved;
    if (preview) {
      // Live size preview: reflow in reading order around the agent, like the real change will.
      const order = [...saved].sort((a, b) => a.y - b.y || a.x - b.x);
      const sizeOf = (i: string) => (i === preview.i ? preview.size : store.items.find((it) => it.i === i)?.size ?? 'small');
      base = pack(order.map((l) => ({ i: l.i, size: sizeOf(l.i) })), bp, reserveCenter);
    }
    // At lg the agent's column runs as deep as the side columns (it floats while the page scrolls).
    if (!reserveCenter) return base;
    if (!grow) return [agentSlotFor(bp, base), ...base];
    const slot = agentSlotFor(bp, base);
    return [{ ...slot, h: slot.h + grow }, ...base.map((l) => ({ ...l, y: l.y + grow }))];
  }, [store.items, store.layouts, reserveCenter, bp, preview, grow, page]);

  /** During a size preview, widgets that would fall below the desktop are hidden, never clipped. */
  const hiddenInPreview = useMemo(() => {
    // The page scrolls: nothing is hidden there.
    if (!preview || bp !== 'lg' || page) return new Set<string>();
    // Only rows that were not there before the preview (the page may already scroll past row 6).
    const limit = Math.max(SIDE_ROWS, sideRows(store.layouts[bp] ?? []));
    return new Set(layout.filter((l) => l.i !== AGENT_CELL && l.y + l.h > limit).map((l) => l.i));
  }, [layout, preview, bp, store.layouts, page]);

  const add = useCallback((kind: WidgetKind, size: WidgetSize, at?: { x: number; y: number; bp: Bp }, settings?: Record<string, string>) => {
    const i = store.add(kind, size, at, settings);
    setFresh((s) => new Set(s).add(i));
    setGalleryOpen(false);
  }, [store, setGalleryOpen]);

  // Widget Studio's "Add to my desktop" (and the agent) put a custom widget here.
  useEffect(() => {
    const onAddCustom = (e: Event) => {
      const d = (e as CustomEvent<{ widgetId?: string; size?: WidgetSize; handled?: boolean }>).detail;
      if (!d?.widgetId) return;
      const i = store.add('custom', d.size ?? 'small', undefined, { widgetId: d.widgetId });
      setFresh((s) => new Set(s).add(i));
      d.handled = true;
    };
    window.addEventListener(ADD_CUSTOM_WIDGET_EVENT, onAddCustom);
    return () => window.removeEventListener(ADD_CUSTOM_WIDGET_EVENT, onAddCustom);
  }, [store]);

  // Customize desktop and the desktop agent drive the grid with commands (commands.ts).
  useEffect(() => {
    const onCommand = (e: Event) => {
      const cmd = (e as CustomEvent<WidgetCommand>).detail;
      if (!cmd) return;
      const placed = (kind: WidgetKind) => store.items.find((it) => it.kind === kind);
      switch (cmd.action) {
        case 'add': {
          const def = WIDGET_BY_KIND[cmd.kind];
          if (!def || !visible(cmd.kind)) return;
          const size = cmd.size && def.sizes.includes(cmd.size) ? cmd.size : def.sizes[0];
          add(cmd.kind, size);
          return;
        }
        case 'remove': {
          const it = placed(cmd.kind);
          if (it) store.remove(it.i);
          return;
        }
        case 'resize': {
          const it = placed(cmd.kind);
          if (it && WIDGET_BY_KIND[cmd.kind]?.sizes.includes(cmd.size)) store.setSize(it.i, cmd.size, bp);
          return;
        }
        case 'arrange':
          return store.arrange();
        case 'reset':
          return store.reset();
        case 'gallery':
          return setGalleryOpen(true);
        case 'edit':
          return setEditing(true);
        case 'done':
          return setEditing(false);
      }
    };
    window.addEventListener(WIDGET_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(WIDGET_COMMAND_EVENT, onCommand);
  }, [store, visible, add, bp, setGalleryOpen, setEditing]);

  const open = (kind: WidgetKind, settings: Record<string, string>) => {
    const app = WIDGET_APP[kind];
    if (!app) return;
    if (kind === 'dashboard' && settings.dashboardId) widgetBus.openApp(app, { dashboardId: settings.dashboardId });
    else widgetBus.openApp(app);
  };

  const onDrop = (_layout: Layout, item: LayoutItem | undefined) => {
    const d = galleryDrag.current;
    galleryDrag.current = null;
    if (!d || !item) return;
    // The page's positions are packed, not saved: a dropped widget joins at the end.
    add(d.kind, d.size, page ? undefined : { x: item.x, y: item.y, bp }, d.settings);
  };

  // Centre the desktop vertically at lg when it is shorter than the space (no dead band above the dock).
  const rows = layout.reduce((m, l) => Math.max(m, l.y + l.h), 0);
  const gridHeight = rows > 0 ? span(rows, unit) : 0;
  const centred = !page && bp === 'lg' && height > gridHeight ? Math.floor((height - gridHeight) / 2) : 0;
  // While editing, the toolbar (12px under the menu bar, 36px tall) keeps >= 16px above the grid.
  const offsetY = editing && !page ? Math.max(centred, EDIT_TOOLBAR_ROOM) : centred;

  const WIDGET_DESIGN_UNIT = 104;
  const vars = {
    '--widgets-offset-y': `${offsetY}px`,
    '--widgets-unit': `${unit}px`,
    // widgets are drawn for a 104 px unit; a bigger unit (2560 / 4K desktops) scales their contents
    // up with the card instead of leaving it half empty (never scales down)
    '--widgets-scale': String(Math.max(1, unit / WIDGET_DESIGN_UNIT)),
    '--widgets-gutter': `${GUTTER}px`,
    '--widgets-grid-width': `${gridWidth}px`,
    // The agent keeps its own 6-row height inside a deeper column (see .agentFloat).
    '--widgets-agent-height': `${span(bp === 'lg' ? SIDE_ROWS : AGENT_ROWS[bp] + grow, unit)}px`,
    '--widgets-snap-curve': SNAP_CURVE,
  } as CSSProperties;

  return (
    <div
      ref={setRootEl}
      className={`${classes.root} ${className ?? ''}`}
      style={vars}
      data-testid="desktop-widgets"
      data-editing={editing || undefined}
      data-bp={bp}
      data-surface={surface}
    >
      {editing && (
        <div className={classes.toolbar}>
          <Button radius="xl" size="compact-md" variant="default" className={classes.toolButton} leftSection={<IconPlus size={16} />} onClick={() => setGalleryOpen(true)} data-testid="widgets-add">
            {t('webDesktopWidgets.edit.add')}
          </Button>
          <Button radius="xl" size="compact-md" variant="default" className={classes.toolButton} leftSection={<IconLayoutGrid size={16} />} onClick={store.arrange} data-testid="widgets-arrange">
            {t('webDesktopWidgets.edit.arrange')}
          </Button>
          <Button radius="xl" size="compact-md" variant="default" className={classes.toolButton} leftSection={<IconRestore size={16} />} onClick={store.reset}>
            {t('webDesktopWidgets.edit.reset')}
          </Button>
          <Button radius="xl" size="compact-md" color="green" leftSection={<IconCheck size={16} />} onClick={() => setEditing(false)}>
            {t('webDesktopWidgets.edit.done')}
          </Button>
        </div>
      )}

      <div ref={containerRef} className={classes.measure}>
      {mounted && store.ready && width > 0 && (
        <GridLayout
          className={classes.grid}
          width={gridWidth}
          layout={layout}
          gridConfig={{ cols, rowHeight: unit, margin: [GUTTER, GUTTER], containerPadding: [0, 0] }}
          dragConfig={{ enabled: editing, threshold: 4, cancel: '.no-drag, textarea, input, select, [role="combobox"]' }}
          resizeConfig={{ enabled: false }}
          dropConfig={{
            enabled: true,
            defaultItem: footprint('small', bp),
            onDragOver: () => {
              const d = galleryDrag.current;
              if (!d) return false;
              return footprint(d.size, bp);
            },
          }}
          onDrop={onDrop}
          onLayoutChange={(next) => {
            // A size preview reflows the grid; it must not be saved.
            // Rows added under a grown agent band are display-only: save the widgets' own rows.
            // The page derives its positions from the order (saved on drag stop below).
            if (!preview && !page) store.onLayoutChange(bp, grow ? next.map((l) => (l.i === AGENT_CELL ? l : { ...l, y: Math.max(0, l.y - grow) })) : next);
          }}
          onDragStop={(next, _old, item) => {
            if (item) setLanded((s) => ({ ...s, [item.i]: (s[item.i] ?? 0) + 1 }));
            if (page) store.reorder([...next].sort((a, b) => a.y - b.y || a.x - b.x).map((l) => l.i));
          }}
        >
          {reserveCenter && (
            <div key={AGENT_CELL} data-testid="desktop-agent-cell">
              <div className={classes.agentFloat} data-testid="desktop-agent-float">
                {center}
              </div>
            </div>
          )}
          {store.items.map((it, idx) => {
            const def = it.kind === 'custom' ? custom.defFor(it) : WIDGET_BY_KIND[it.kind];
            return (
              <div
                key={it.i}
                data-size={preview?.i === it.i ? preview.size : it.size}
                className={hiddenInPreview.has(it.i) ? classes.previewHidden : undefined}
              >
                <WidgetCard
                  def={def}
                  size={preview?.i === it.i ? preview.size : it.size}
                  settings={it.settings ?? {}}
                  onSettings={(s) => store.setSettings(it.i, s)}
                  editing={editing}
                  alt={idx % 2 === 1}
                  landKey={landed[it.i]}
                  fresh={fresh.has(it.i)}
                  onOpen={WIDGET_APP[it.kind] ? () => open(it.kind, it.settings ?? {}) : undefined}
                  onRemove={() => store.remove(it.i)}
                  onMenu={({ x, y }) => setMenu({ i: it.i, x, y, sizes: def.sizes, current: it.size })}
                />
              </div>
            );
          })}
        </GridLayout>
      )}
      </div>

      {store.ready && store.items.length === 0 && !editing && (
        <div className={classes.emptyDesktop}>
          <Button radius="xl" size="lg" leftSection={<IconPlus size={20} />} onClick={() => setGalleryOpen(true)}>
            {t('webDesktopWidgets.emptyDesktop')}
          </Button>
        </div>
      )}

      <SizeMenu
        state={menu}
        onClose={() => {
          setMenu(null);
          setPreview(null);
        }}
        onPreview={(i, size) => setPreview(size ? { i, size } : null)}
        onSize={(i, size) => {
          setPreview(null);
          store.setSize(i, size, bp);
          setLanded((s) => ({ ...s, [i]: (s[i] ?? 0) + 1 }));
        }}
        onEdit={() => setEditing(true)}
        onRemove={store.remove}
      />
      <WidgetGallery opened={galleryOpen} onClose={() => setGalleryOpen(false)} widgets={galleryWidgets} onAdd={(k, s, settings) => add(k, s, undefined, settings)} placed={placedKinds} />
    </div>
  );
}

export default DesktopWidgets;
