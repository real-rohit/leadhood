'use client';

/**
 * Prototype intents for "agent takes control": a few phrases the desktop / dock agent turns into
 * an AI-cursor run (agent-cursor/ engine) on the real screens. Everything else goes to the real
 * agent (/assistant/chat). TODO(desktop-os, phase 2): the server agent returns UI actions instead
 * (agent-cursor/toolCallAdapter.ts is the seam).
 */
import type { AgentStep } from './agent-cursor';
import type { AppItem } from './useAppRegistry';

export type PlanContext = {
  t: (key: string, params?: Record<string, string | number>) => string;
  apps: AppItem[];
  pins: string[];
};

const dockButton = (id: string) => `[data-dock-app="${id}"] .vq-dock__btn`;

/** Open an app the way a person would: its dock icon, else Launchpad search. */
function openAppSteps(app: AppItem, ctx: PlanContext): AgentStep[] {
  const { t } = ctx;
  const opening = t('webDesktop.run.opening', { app: app.label });
  if (ctx.pins.includes(app.id) || app.id === 'settings') {
    return [
      { kind: 'click', target: dockButton(app.id), say: opening },
      { kind: 'wait', target: '.vq-window', ms: 6000, say: opening },
      { kind: 'wait', ms: 700 },
    ];
  }
  return [
    { kind: 'click', target: dockButton('launchpad'), say: t('webDesktop.run.lookingFor', { app: app.label }) },
    { kind: 'type', target: '.vq-launchpad__search input', text: app.label },
    { kind: 'click', target: `.vq-launch[data-app="${app.id}"]`, say: opening },
    { kind: 'wait', target: '.vq-window', ms: 6000 },
    { kind: 'wait', ms: 700 },
  ];
}

function findApp(apps: AppItem[], words: string): AppItem | null {
  const q = words.trim().toLowerCase().replace(/[.!?]+$/, '');
  if (!q) return null;
  return (
    apps.find((a) => a.label.toLowerCase() === q) ??
    apps.find((a) => a.label.toLowerCase().startsWith(q)) ??
    apps.find((a) => q.includes(a.label.toLowerCase())) ??
    null
  );
}

/** A cursor plan for what the person typed, or null when the real agent should answer. */
export function planForText(text: string, ctx: PlanContext): AgentStep[] | null {
  const clean = text.trim();
  const { t } = ctx;
  const leads = ctx.apps.find((a) => a.id === 'leads');
  // "find / show leads from <city>"
  const city = clean.match(/\bleads?\b.*?\b(?:from|in)\s+([A-Za-z][A-Za-z .'-]{1,40})$/i)?.[1]?.trim();
  if (leads && city) {
    return [
      ...openAppSteps(leads, ctx),
      // The Leads search box: a Mantine TextInput named by its label (works in every language).
      {
        kind: 'type',
        target: { role: 'textbox', name: t('webSales.leads.searchLeads') },
        text: city,
        say: t('webDesktop.run.searching', { query: city }),
        ms: 8000,
      },
      { kind: 'say', say: t('webDesktop.run.filtered', { query: city }), ms: 1400 },
      { kind: 'say', say: t('webDesktop.run.doneLeads', { query: city }), ms: 1600 },
    ];
  }
  // "show me factory desk", "open the calling desk": swipe to that dashboard desk (the shell finds
  // it by name among the member's desks; a desk they do not have does nothing).
  const desk = (
    clean.match(/^(?:open|show|go to|switch to)\s+(?:me\s+)?(?:the\s+|my\s+)?(.+?)\s+desk[.!?]*$/i)?.[1] ??
    clean.match(/^(.+?)\s+desk\s+(?:dikhao|kholo|par chalo)[.!?]*$/i)?.[1]
  )?.trim();
  if (desk) {
    return [
      { kind: 'openApp', text: `desk:${desk}`, say: t('webDesktopDesks.run.opening', { desk }), ms: 900 },
      { kind: 'say', say: t('webDesktopDesks.run.done', { desk }), ms: 1400 },
    ];
  }
  // "make me a widget for today's dispatch": Widget Studio writes it (the member watches it happen).
  const widgetAsk = clean
    .match(/^(?:make|create|build|add)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?widget\s+(?:for|of|that shows|showing|with)\s+(.{3,200})$/i)?.[1]
    ?.trim();
  const studio = ctx.apps.find((a) => a.id === 'widget-studio');
  if (widgetAsk && studio) {
    return [
      ...openAppSteps(studio, ctx),
      { kind: 'click', target: '[data-testid="studio-new"]' },
      { kind: 'type', target: '[data-testid="studio-prompt"]', text: widgetAsk, say: t('webWidgetStudio.run.describing'), ms: 8000 },
      { kind: 'click', target: '[data-testid="studio-generate"]', say: t('webWidgetStudio.run.writing') },
      { kind: 'say', say: t('webWidgetStudio.run.done'), ms: 1800 },
    ];
  }
  // "open <app>"
  const open = clean.match(/^(?:open|show|go to|launch)\s+(?:the\s+|my\s+)?(.+)$/i)?.[1];
  if (open) {
    const app = findApp(ctx.apps, open);
    if (app) return [...openAppSteps(app, ctx), { kind: 'say', say: t('webDesktop.run.doneOpen', { app: app.label }), ms: 1400 }];
  }
  return null;
}
