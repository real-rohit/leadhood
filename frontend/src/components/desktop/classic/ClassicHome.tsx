'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@mantine/core';
import { IconChevronDown, IconLayoutDashboard, IconPencil, IconPlus, IconLayoutGrid } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { DesktopWidgets } from '../widgets/DesktopWidgets';
import { OPEN_AGENT_EVENT, OPEN_APP_EVENT } from '../widgets/bridge';
import { appHref } from '../widgets/app-href';
import { DeskDesktop } from '../desks/DeskDesktop';
import { DeskEditor } from '../desks/DeskEditor';
import { DeskSwitcherMenu } from '../desks/DeskSwitcher';
import { DESK_SPACE, deskName, findDesk, useMyDesks } from '../desks/api';
import { orderDesks } from '../customize/CustomizePanel';
import { usePrefsStore } from '../prefs/sync';
import { EMPLOYEE_OPEN_EVENT } from '../employees/employeesBus';
import { useAppRegistry } from '../useAppRegistry';
import classes from './classic.module.css';

const MINE = 'mine';
const viewKey = (userId: string | undefined) => `vq.classic.home.view:${userId ?? 'anon'}`;
/** Desks named as tabs before the rest go under "More desks" (the row scrolls on phones anyway). */
const TAB_DESKS = 4;

/**
 * The Classic layout's home board: the member's desktop widgets and dashboard desks, on the page
 * instead of a wallpaper. One saved widget list and the same desks as Desktop mode (see
 * DesktopWidgets `surface="page"`): add, resize (right-click / long-press), move (Edit widgets,
 * then drag), remove, "What is this?" on every widget. Owner / admin edit desks here too.
 * Widget taps open the page (Classic has no app windows).
 */
export function ClassicHome() {
  const { t } = useT();
  const router = useRouter();
  const userId = useAuthStore((s) => s.userProfile?.id);
  const registry = useAppRegistry();
  const myDesks = useMyDesks();
  const deskOrder = usePrefsStore((s) => s.effective.desks?.order);
  const desks = useMemo(() => (myDesks.data?.desks ? orderDesks(myDesks.data.desks, deskOrder) : []), [myDesks.data, deskOrder]);
  const canManage = !!myDesks.data?.canManage;

  const [view, setViewState] = useState<string>(MINE);
  const [editing, setEditing] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [editor, setEditor] = useState<{ open: boolean; id?: string | null }>({ open: false });

  // The last tab per member (this browser only: a convenience, not a setting).
  useEffect(() => {
    try {
      const saved = localStorage.getItem(viewKey(userId));
      if (saved) setViewState(saved);
    } catch {
      /* storage blocked: start on My widgets */
    }
  }, [userId]);
  const setView = useCallback(
    (next: string) => {
      setViewState(next);
      setEditing(false);
      try {
        localStorage.setItem(viewKey(userId), next);
      } catch {
        /* ignore */
      }
    },
    [userId],
  );
  const desk = view === MINE ? null : desks.find((d) => d.id === view) ?? null;
  // A desk that is gone (deleted, no longer given to me) falls back to My widgets.
  useEffect(() => {
    if (view !== MINE && myDesks.isSuccess && !desk) setViewState(MINE);
  }, [view, desk, myDesks.isSuccess]);

  // Widget taps, the agent's "show me factory desk" and AI-employee rows: pages, not windows.
  useEffect(() => {
    const onApp = (e: Event) => {
      const { id, ...extra } = ((e as CustomEvent<{ id?: string } & Record<string, string>>).detail ?? {}) as { id?: string } & Record<string, string>;
      if (!id) return;
      if (id.startsWith(DESK_SPACE)) {
        const want = id.slice(DESK_SPACE.length);
        const hit = desks.find((d) => d.id === want) ?? findDesk(desks, want);
        if (hit) setView(hit.id);
        return;
      }
      const href = appHref(registry, id, extra);
      if (href) router.push(href);
    };
    const onAgent = () => {
      if (registry.agentLink.show) router.push(registry.agentLink.href);
    };
    const onEmployee = () => router.push('/dashboard/settings/organization/ai-employees');
    window.addEventListener(OPEN_APP_EVENT, onApp);
    window.addEventListener(OPEN_AGENT_EVENT, onAgent);
    window.addEventListener(EMPLOYEE_OPEN_EVENT, onEmployee);
    return () => {
      window.removeEventListener(OPEN_APP_EVENT, onApp);
      window.removeEventListener(OPEN_AGENT_EVENT, onAgent);
      window.removeEventListener(EMPLOYEE_OPEN_EVENT, onEmployee);
    };
  }, [desks, registry, router, setView]);

  const tabDesks = desks.slice(0, TAB_DESKS);
  const moreDesks = desks.length > TAB_DESKS;
  const openEditor = (id: string | null) => setEditor({ open: true, id });

  return (
    <section className={classes.board} aria-label={t('webDesktopDesks.classic.title')} data-testid="classic-home">
      <div className={classes.bar}>
        <div className={classes.tabs} role="tablist" aria-label={t('webDesktopDesks.classic.title')}>
          <button type="button" role="tab" aria-selected={view === MINE} className={classes.tab} data-on={view === MINE || undefined} onClick={() => setView(MINE)} data-testid="classic-tab-mine">
            <IconLayoutGrid size={15} aria-hidden />
            <span>{t('webDesktopDesks.classic.mine')}</span>
          </button>
          {tabDesks.map((d) => (
            <button key={d.id} type="button" role="tab" aria-selected={view === d.id} className={classes.tab} data-on={view === d.id || undefined} onClick={() => setView(d.id)} data-testid={`classic-tab-${d.id}`}>
              <IconLayoutDashboard size={15} aria-hidden />
              <span>{deskName(d, t)}</span>
            </button>
          ))}
          {moreDesks || (canManage && desks.length === 0) ? (
            <DeskSwitcherMenu desks={desks} currentId={desk?.id ?? null} canManage={canManage} onPick={setView} onEdit={() => openEditor(desk?.id ?? null)}>
              <button type="button" className={classes.tab} data-on={(desk && !tabDesks.includes(desk)) || undefined} data-testid="classic-more-desks">
                <span>{desk && !tabDesks.includes(desk) ? deskName(desk, t) : desks.length ? t('webDesktopDesks.classic.more') : t('webDesktopDesks.switcher.label')}</span>
                <IconChevronDown size={14} aria-hidden />
              </button>
            </DeskSwitcherMenu>
          ) : null}
        </div>
        <div className={classes.actions}>
          {view === MINE && !editing ? (
            <>
              <Button size="compact-sm" variant="default" radius="xl" leftSection={<IconPlus size={14} />} onClick={() => setGalleryOpen(true)} data-testid="classic-add-widget">
                {t('webDesktopWidgets.edit.add')}
              </Button>
              <Button size="compact-sm" variant="subtle" radius="xl" leftSection={<IconPencil size={14} />} onClick={() => setEditing(true)} data-testid="classic-edit-widgets">
                {t('webDesktopDesks.classic.editWidgets')}
              </Button>
            </>
          ) : null}
          {view !== MINE && canManage ? (
            <Button size="compact-sm" variant="subtle" radius="xl" leftSection={<IconPencil size={14} />} onClick={() => openEditor(desk?.id ?? null)} data-testid="classic-edit-desks">
              {t('webDesktopDesks.switcher.edit')}
            </Button>
          ) : null}
        </div>
      </div>

      {view === MINE || !desk ? (
        <DesktopWidgets surface="page" editing={editing} onEditingChange={setEditing} galleryOpen={galleryOpen} onGalleryOpenChange={setGalleryOpen} />
      ) : (
        <DeskDesktop surface="page" headless desk={desk} desks={desks} canManage={canManage} onBack={() => setView(MINE)} onPick={setView} onEdit={() => openEditor(desk.id)} />
      )}

      {canManage ? <DeskEditor opened={editor.open} initialId={editor.id} onClose={() => setEditor({ open: false })} /> : null}
    </section>
  );
}

export default ClassicHome;
