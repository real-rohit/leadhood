'use client';

/**
 * Mount once at the app root. Gives the cursor engine its words (i18n), the reduced-motion check
 * and a way to open apps (the desktop shell's bus when it is there, else the dashboard route).
 * Also exposes `window.ventaiqAgentCursor` for recordings: `.demo('leadsSearch', { city })`.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useT, APP_MESSAGES, type AppKey } from '@/i18n/app';
import { motionLevel } from '@/components/assistant/motion';
import { agentCursor } from './engine';
import { demoScript, type DemoName, type DemoOptions } from './demoScripts';
import { getDesktopBridge } from './desktopBridge';

/** App id → dashboard route, used when no desktop shell is mounted. */
const APP_ROUTES: Record<string, string> = {
  leads: '/dashboard/leads',
  tasks: '/dashboard/tasks',
  inbox: '/dashboard/inbox',
  followups: '/dashboard/followups',
  products: '/dashboard/products',
};

const isKey = (s: string): s is AppKey => s in APP_MESSAGES;

export function AgentCursorLayer() {
  const { t, lang } = useT();
  const router = useRouter();

  useEffect(() => {
    agentCursor.configure({
      labels: {
        pause: t('webDesktopAgentCursor.pause'),
        resume: t('webDesktopAgentCursor.resume'),
        takeOver: t('webDesktopAgentCursor.takeOver'),
        stop: t('webDesktopAgentCursor.stop'),
        youTookControl: t('webDesktopAgentCursor.youTookControl'),
        agentWorking: t('webDesktopAgentCursor.agentWorking'),
        stopped: t('webDesktopAgentCursor.stopped'),
        done: t('webDesktopAgentCursor.done'),
        opening: t('webDesktopAgentCursor.opening'),
        controls: t('webDesktopAgentCursor.controls'),
      },
      translate: (s, params) => (isKey(s) ? t(s, params) : s),
      reducedMotion: () => motionLevel() === 'off',
      // The desktop shell's menu bar and dock bound the narration; a window's title bar holds the bar.
      insets: () => ({
        top: document.querySelector('.vq-menubar-slot')?.getBoundingClientRect().bottom ?? 0,
        bottom: document.querySelector('.vq-dock')?.getBoundingClientRect().top ?? window.innerHeight,
      }),
      barAnchor: () => document.querySelector('[data-testid="app-window"] .vq-window__bar'),
      appName: (id) => {
        const key = `webDesktopAgentCursor.app.${id}`;
        return isKey(key) ? t(key) : id;
      },
      openApp: (id) => {
        const bus = getDesktopBridge();
        if (bus) return bus.openApp(id);
        const route = APP_ROUTES[id];
        if (!route) throw new Error(`Unknown app: ${id}`);
        router.push(route);
      },
    });
  }, [t, lang, router]);

  useEffect(() => {
    agentCursor.attach();
    const w = window as unknown as { ventaiqAgentCursor?: unknown };
    w.ventaiqAgentCursor = {
      controller: agentCursor,
      demo: (name: DemoName, opts?: DemoOptions) => agentCursor.run(demoScript(name, t, opts)),
    };
    return () => {
      agentCursor.detach();
      delete w.ventaiqAgentCursor;
    };
    // The demo hook reads the latest `t` through configure(); mount once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
