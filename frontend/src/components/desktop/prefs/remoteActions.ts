'use client';

/**
 * The seam between the Desktop shell and whatever drives it without a mouse: the desktop agent's
 * plans (agent/desktopPlan.ts) and the AI over MCP (`control_desktop`, socket event
 * `desktop:action`, sent only to this member's tabs). The shell installs its handlers once; both
 * callers use `desktopControl`.
 */
import { useEffect, useRef } from 'react';
import getSocket from '@/utils/socket';
import { useDesktopStore } from '../desktopStore';
import { findDesk, type MyDesk } from '../desks';
import { startTour } from '../customize/events';
import { refetchPrefs } from './sync';

export const DESKTOP_ACTION_EVENT = 'desktop:action';

export interface DesktopControl {
  openApp: (idOrPath: string) => void;
  closeWindow: () => void;
  minimizeWindow: () => void;
  toggleZoom: () => void;
  setLaunchpad: (open: boolean) => void;
  missionControl: (open: boolean) => void;
  /** true when the member has that desk (by id or spoken name). */
  openDesk: (desk: string) => boolean;
  closeDesks: () => void;
  openCustomize: () => void;
  startTour: () => void;
  openAgent: (prompt?: string) => void;
}

let installed: DesktopControl | null = null;

/** The live Desktop, or null when Desktop mode is not on screen. */
export const desktopControl = {
  get current(): DesktopControl | null {
    return installed;
  },
};

type ShellHandlers = {
  openById: (id: string) => void;
  openAgent: (prompt?: string) => void;
  closeWindow: () => void;
  setLaunchpad: (open: boolean) => void;
  setMissionOpen: (open: boolean) => void;
  setDeskDrawer: (s: { open: boolean; id: string | null }) => void;
  deskList: MyDesk[] | undefined;
  openCustomize: () => void;
};

/** Mounted by DesktopShell: installs desktopControl and runs MCP actions sent to this member. */
export function useRemoteDesktopActions(h: ShellHandlers) {
  const ref = useRef(h);
  useEffect(() => {
    ref.current = h;
  });

  useEffect(() => {
    const control: DesktopControl = {
      openApp: (id) => ref.current.openById(id),
      closeWindow: () => ref.current.closeWindow(),
      minimizeWindow: () => useDesktopStore.getState().minimizeWindow(),
      toggleZoom: () => document.querySelector<HTMLButtonElement>('[data-testid="app-window"] [data-k="zoom"]')?.click(),
      setLaunchpad: (open) => ref.current.setLaunchpad(open),
      missionControl: (open) => ref.current.setMissionOpen(open),
      openDesk: (want) => {
        const desks = ref.current.deskList ?? [];
        const desk = desks.find((d) => d.id === want) ?? findDesk(desks, want);
        if (!desk) return false;
        if (useDesktopStore.getState().window?.open) ref.current.closeWindow();
        ref.current.setDeskDrawer({ open: true, id: desk.id });
        return true;
      },
      closeDesks: () => ref.current.setDeskDrawer({ open: false, id: null }),
      openCustomize: () => ref.current.openCustomize(),
      startTour: () => startTour(true),
      openAgent: (prompt) => ref.current.openAgent(prompt),
    };
    installed = control;

    const socket = getSocket();
    const onAction = (raw: unknown) => {
      const a = (raw ?? {}) as { action?: string; appId?: string; desk?: string; prompt?: string };
      switch (a.action) {
        case 'open_app':
          if (a.appId) control.openApp(a.appId);
          break;
        case 'close_window':
          control.closeWindow();
          break;
        case 'minimize_window':
          control.minimizeWindow();
          break;
        case 'zoom_window':
          control.toggleZoom();
          break;
        case 'open_launchpad':
          control.setLaunchpad(true);
          break;
        case 'close_launchpad':
          control.setLaunchpad(false);
          break;
        case 'open_desk':
          if (a.desk) control.openDesk(a.desk);
          break;
        case 'close_desks':
          control.closeDesks();
          break;
        case 'open_mission_control':
          control.missionControl(true);
          break;
        case 'open_customize':
          control.openCustomize();
          break;
        case 'start_tour':
          control.startTour();
          break;
        case 'open_agent':
          control.openAgent(a.prompt);
          break;
        default:
          // Unknown (a newer server): read the saved prefs in case that is what changed.
          void refetchPrefs(true);
      }
    };
    socket.on(DESKTOP_ACTION_EVENT, onAction);
    return () => {
      socket.off(DESKTOP_ACTION_EVENT, onAction);
      if (installed === control) installed = null;
    };
  }, []);
}
