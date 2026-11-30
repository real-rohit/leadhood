'use client';

import { useEffect } from 'react';
import { useAuthStore } from '@/store/auth.store';
import { DesktopMenuBar } from './DesktopMenuBar';
import { emitDesktop } from './bus';
import classes from './menubar.module.css';

/** Fixture for /dev/desktop-os-menubar: the bar over an empty desktop; `?working=1` makes the agent busy. */
export function MenubarDemo() {
  useEffect(() => {
    if (window.localStorage.getItem('accessToken')) void useAuthStore.getState().checkAuth();
    if (new URLSearchParams(window.location.search).get('working') === '1') emitDesktop({ type: 'agentState', working: true });
  }, []);
  return (
    <div className={classes.demoDesktop}>
      <DesktopMenuBar />
    </div>
  );
}
