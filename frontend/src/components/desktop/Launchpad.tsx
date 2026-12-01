'use client';

/**
 * Launchpad: every app the member may open (same list and permissions as the sidebar), with
 * search. Opens from the dock, Ctrl/⌘ + K or F4. Drag an icon onto the dock, or right-click →
 * Keep in Dock, to pin it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { IconSearch } from '@tabler/icons-react';
import { desktopMotion } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import { AppIcon } from './AppIcon';
import { DesktopMenu, type MenuAt } from './DesktopMenu';
import { APP_DRAG_TYPE } from './Dock';
import { useDesktopStore } from './desktopStore';
import { Wallpaper } from './Wallpaper';
import { resolvedAppearance, useDesktopLook } from './look';
import type { AppItem, AppRegistry } from './useAppRegistry';
import { SHORTCUTS, matches } from './shortcuts';
import { usePrefsStore } from './prefs/sync';
import { ActionButtonsBar } from '@/components/action-buttons/ActionButtonsBar';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';

const D = desktopMotion.duration;
const glide = desktopMotion.curve.glide as unknown as [number, number, number, number];

type Section = { key: string; title: string; apps: AppItem[] };

export function Launchpad({ registry, onOpen, phone }: { registry: AppRegistry; onOpen: (app: AppItem, el: HTMLElement | null) => void; phone?: boolean }) {
  const { t } = useT();
  const open = useDesktopStore((s) => s.launchpadOpen);
  const setOpen = useDesktopStore((s) => s.setLaunchpad);
  const pins = useDesktopStore((s) => s.pins);
  const pin = useDesktopStore((s) => s.pin);
  const unpin = useDesktopStore((s) => s.unpin);
  const wallpaper = useDesktopLook((s) => s.wallpaper);
  const appearance = useDesktopLook((s) => resolvedAppearance(s));
  const [q, setQ] = useState('');
  // The owner's own action buttons ("menu" place): the classic sidebar shows them, here they sit under the search.
  const { hasPermission, canNav } = usePermissions();
  const showActionButtons =
    (hasPermission(Permission.VIEW_OPERATIONS) || hasPermission(Permission.MANAGE_OPERATIONS)) && canNav('operations');
  const [menu, setMenu] = useState<{ app: AppItem; at: MenuAt } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Ctrl/⌘ + K and F4 toggle the Launchpad; Esc closes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matches(e, SHORTCUTS.launchpad) || e.key === 'F4') {
        e.preventDefault();
        setOpen(!useDesktopStore.getState().launchpadOpen);
      } else if (e.key === 'Escape' && useDesktopStore.getState().launchpadOpen) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);

  useEffect(() => {
    if (open) {
      setQ('');
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  // Customize desktop → Apps: hidden apps leave the grid (search still finds them), the member's order first.
  const hiddenApps = usePrefsStore((s) => s.effective.apps?.hidden);
  const appOrder = usePrefsStore((s) => s.effective.apps?.order);
  const sections: Section[] = useMemo(() => {
    const hidden = new Set(hiddenApps ?? []);
    const rank = new Map((appOrder ?? []).map((id, i) => [id, i]));
    const arrange = (apps: AppItem[]) =>
      apps
        .filter((a) => !hidden.has(a.id))
        .map((a, i) => ({ a, i }))
        .sort((x, y) => (rank.get(x.a.id) ?? 1000 + x.i) - (rank.get(y.a.id) ?? 1000 + y.i))
        .map((x) => x.a);
    const agent = registry.apps.filter((a) => a.group === 'agent');
    const list: Section[] = [
      { key: 'main', title: t('webDesktop.launchpad.main'), apps: [...agent, ...registry.navLinks] },
      { key: 'dashboards', title: t('webWork.shell.navCustomDashboards'), apps: registry.dashboardLinks },
      { key: 'automation', title: t('webWork.shell.navAutomation'), apps: registry.automationLinks },
      ...registry.operationsSections.map((s) => ({ key: s.id, title: `${registry.opsSectionLabel} · ${s.title}`, apps: s.links })),
      { key: 'settings', title: t('webWork.shell.navConfiguration'), apps: [registry.settingsApp] },
    ];
    return list.map((s) => ({ ...s, apps: arrange(s.apps) })).filter((s) => s.apps.length > 0);
  }, [registry, t, hiddenApps, appOrder]);

  const query = q.trim().toLowerCase();
  const filtered = query
    ? [{ key: 'results', title: t('webDesktop.launchpad.results'), apps: registry.apps.filter((a) => a.label.toLowerCase().includes(query) || Boolean(a.dashboard?.description?.toLowerCase().includes(query))) }]
    : sections;
  const first = filtered[0]?.apps[0] ?? null;

  let index = 0;
  return (
    <>
    {/* A blurred copy of the still wallpaper, always mounted and rasterised once: the look of a
        backdrop blur without re-blurring the screen on every frame of the fade. */}
    {!phone ? (
      <div className="vq-launchpad__veil" data-open={open ? 'true' : undefined} aria-hidden onClick={() => setOpen(false)}>
        <Wallpaper id={wallpaper} appearance={appearance} className="vq-launchpad__stone" blur={22} />
      </div>
    ) : null}
    <AnimatePresence>
      {open ? (
        <motion.div
          key="launchpad"
          className="vq-launchpad"
          role="dialog"
          aria-modal="true"
          aria-label={t('webDesktop.dock.launchpad')}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: D.launchpad / 1000, ease: glide }}
          onClick={(e) => {
            if (e.target === e.currentTarget || (e.target as Element).classList.contains('vq-launchpad__grid')) setOpen(false);
          }}
        >
          <label className="vq-launchpad__search">
            <IconSearch size={16} />
            <input
              ref={inputRef}
              value={q}
              placeholder={t('webDesktop.launchpad.search')}
              aria-label={t('webDesktop.launchpad.search')}
              onChange={(e) => setQ(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && first) onOpen(first, document.querySelector(`.vq-launch[data-app="${first.id}"]`));
              }}
            />
          </label>
          {showActionButtons && !query ? (
            <div className="vq-launchpad__actions" data-testid="launchpad-action-buttons">
              <ActionButtonsBar place="menu" size="xs" py="xs" />
            </div>
          ) : null}
          <motion.div
            className="vq-launchpad__grid"
            data-searching={query ? 'true' : undefined}
            initial={{ scale: phone ? 1 : 1.08, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: phone ? 1 : 1.06, opacity: 0 }}
            transition={{ duration: D.launchpad / 1000, ease: glide }}
          >
            {filtered.map((sec) => (
              <section key={sec.key} className="vq-launchpad__section">
                {/* one group needs no heading */}
                {filtered.length > 1 ? <h3 className="vq-launchpad__heading">{sec.title}</h3> : null}
                <div className="vq-launchpad__apps">
                  {sec.apps.map((app) => {
                    const i = index++;
                    return (
                      <button
                        key={app.id}
                        type="button"
                        className="vq-launch"
                        // CSS stagger (compositor only): delay = min(i × stagger, cap)
                        style={{ ['--i' as string]: i }}
                        data-app={app.id}
                        data-active={query && app === first ? 'true' : undefined}
                        draggable={app.id !== 'agent' && app.id !== 'settings'}
                        onDragStartCapture={(e: React.DragEvent) => {
                          e.dataTransfer.setData(APP_DRAG_TYPE, app.id);
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        onClick={(e) => onOpen(app, e.currentTarget.querySelector('.vq-icon'))}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setMenu({ app, at: { x: e.clientX, y: e.clientY } });
                        }}
                      >
                        <AppIcon tone={app.tone} kind={app.id === 'agent' ? 'agent' : undefined} size={phone ? 60 : 72}>
                          {app.renderIcon(40)}
                        </AppIcon>
                        <span className="vq-launch__label" title={app.label}>
                          {app.label.replace(/ & /g, ' &\u00a0')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
            {filtered.every((s) => s.apps.length === 0) ? <div className="vq-launchpad__empty">{t('webDesktop.launchpad.none')}</div> : null}
          </motion.div>
          <DesktopMenu
            at={menu?.at ?? null}
            onClose={() => setMenu(null)}
            items={
              menu
                ? [
                    { key: 'open', label: t('webDesktop.menu.open'), onClick: () => onOpen(menu.app, null) },
                    ...(menu.app.id === 'settings' || menu.app.id === 'agent'
                      ? [{ key: 'always', label: t('webDesktop.menu.alwaysInDock'), disabled: true }]
                      : pins.includes(menu.app.id)
                        ? [{ key: 'unpin', label: t('webDesktop.menu.removeFromDock'), onClick: () => unpin(menu.app.id) }]
                        : [{ key: 'pin', label: t('webDesktop.menu.keepInDock'), onClick: () => pin(menu.app.id) }]),
                  ]
                : []
            }
          />
        </motion.div>
      ) : null}
    </AnimatePresence>
    </>
  );
}
