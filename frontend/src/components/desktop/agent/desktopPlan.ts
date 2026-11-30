'use client';

/**
 * Desktop superpowers of the agent: what a person can do on the Desktop, as typed actions (in the
 * spirit of Apple's App Intents / Raycast AI extensions), planned from what the member types,
 * shown as a plan with a live progress line, run one by one and undone in one click (Copilot-style
 * "you stay in control"). Docs: docs/desktop-os/agent-desktop-actions.md.
 *
 * "pin tasks, dark mode and move the dock to the left" → three steps. A clause the Desktop does not
 * know ("create a task for Riya") becomes an "ask" step: the real agent does it with its tools.
 * Nothing here talks to the server except the desk and agent steps; looks / dock / widgets are
 * Desktop preferences (saved to the member's account), so undo puts the saved sections back.
 */
import { useDesktopStore } from '../desktopStore';
import { WIDGETS, sendWidgetCommand, type WidgetCommand, type WidgetKind, type WidgetSize } from '../widgets';
import { DESKS_KEY, desksApi } from '../desks/api';
import { getQueryClient } from '@/utils/query-client';
import type { AppItem } from '../useAppRegistry';
import { refetchPrefs, setPrefs, usePrefsStore } from '../prefs/sync';
import type { Accent, DesktopPrefs, DockPosition, DockSize, PrefsPatch, Section } from '../prefs/types';
import { desktopControl } from '../prefs/remoteActions';
import { openCustomize, startTour } from '../customize/events';

export type DesktopAction =
  | { type: 'openApp'; appId: string }
  | { type: 'closeWindow' }
  | { type: 'minimizeWindow' }
  | { type: 'zoomWindow' }
  | { type: 'launchpad'; open: boolean }
  | { type: 'missionControl' }
  | { type: 'openDesk'; desk: string }
  | { type: 'closeDesks' }
  | { type: 'customize' }
  | { type: 'tour' }
  | { type: 'prefs'; patch: PrefsPatch }
  | { type: 'widget'; cmd: WidgetCommand }
  | { type: 'createDesk'; name: string }
  | { type: 'ask'; text: string };

export type PlanStep = {
  action: DesktopAction;
  /** Shown in the plan (already translated). */
  label: string;
  /** Asks before running (e.g. reset widgets). */
  confirm?: boolean;
};

export type StepState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface PlanCtx {
  t: Translate;
  apps: AppItem[];
  pins: string[];
  canManageDesks?: boolean;
}

/* ------------------------------------------------------------------ parsing */

const WALLPAPER_WORDS: Record<string, string> = { fluid: 'fluid', dusk: 'dusk', makrana: 'makrana', marble: 'makrana', jade: 'jade', sandstone: 'sandstone', galaxy: 'galaxy', space: 'galaxy' };
const ACCENT_WORDS: Record<string, Accent> = { gold: 'gold', golden: 'gold', navy: 'navy', blue: 'navy', jade: 'jade', green: 'jade', saffron: 'saffron', orange: 'saffron', ruby: 'ruby', red: 'ruby', teal: 'teal', rose: 'rose', pink: 'rose', auto: 'auto' };
const WIDGET_WORDS: Array<[WidgetKind, string[]]> = [
  ['unreadChats', ['unread chats', 'unread', 'chats']],
  ['needsYou', ['needs you', 'needs me']],
  ['followups', ['follow ups', 'follow-ups', 'followups', 'follow up']],
  ['calls', ['calls', 'call']],
  ['factory', ['factory', 'production']],
  ['aiEmployees', ['ai employees', 'employees']],
  ['today', ['today']],
  ['tasks', ['tasks', 'task']],
  ['escalations', ['escalations', 'escalation']],
  ['funnel', ['funnel', 'sales funnel']],
  ['target', ['target', 'targets']],
  ['calendar', ['calendar']],
  ['clock', ['clock', 'time']],
  ['aiSpend', ['ai spend', 'spend', 'credits']],
  ['note', ['sticky note', 'note']],
  ['dashboard', ['dashboard']],
];
const SIZE_WORDS: Record<string, WidgetSize> = { small: 'small', smaller: 'small', medium: 'medium', large: 'large', big: 'large', bigger: 'large', 'extra large': 'xlarge', xl: 'xlarge', huge: 'xlarge' };

function findApp(apps: AppItem[], words: string): AppItem | null {
  const q = words.trim().toLowerCase().replace(/^(the|my)\s+/, '').replace(/\s+(app|screen|page)$/, '').replace(/[.!?]+$/, '');
  if (!q) return null;
  return (
    apps.find((a) => a.id === q || a.label.toLowerCase() === q) ??
    apps.find((a) => a.label.toLowerCase().startsWith(q)) ??
    apps.find((a) => q.length > 3 && a.label.toLowerCase().includes(q)) ??
    null
  );
}

function findWidget(words: string): WidgetKind | null {
  const q = words.toLowerCase().replace(/\bwidgets?\b/g, '').replace(/^(a|an|the|my)\s+/, '').trim();
  if (!q) return null;
  for (const [kind, names] of WIDGET_WORDS) if (names.some((n) => q === n || q.endsWith(` ${n}`) || q.startsWith(`${n} `))) return kind;
  return null;
}

/** Splits "a, b and then c" into clauses (", and", "then", ";", "and" between two commands, "aur", "phir"). */
export function splitClauses(text: string): string[] {
  return text
    .replace(/[.!]+$/, '')
    .split(/\s*(?:;|,\s*(?:and\s+)?(?:then\s+)?|\s+and\s+then\s+|\s+then\s+|\s+phir\s+|\s+aur\s+|\s+and\s+)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** One clause → one step, or null when the Desktop does not know it. `last` = the app named before ("pin it"). */
export function parseClause(clause: string, ctx: PlanCtx, last: { app: AppItem | null }): PlanStep | null {
  const { t } = ctx;
  const c = clause.trim().replace(/^(please|pls|can you|could you)\s+/i, '').replace(/\s+please$/i, '');
  const lower = c.toLowerCase();
  const prefs = (patch: PrefsPatch, label: string, confirm?: boolean): PlanStep => ({ action: { type: 'prefs', patch }, label, confirm });
  const pins = useDesktopStore.getState().pins;
  let m: RegExpMatchArray | null;

  // Window
  if (/^(close|band karo|close (the |this )?(window|app))$/.test(lower) || /^close (it|the window|this window|this app)$/.test(lower)) return { action: { type: 'closeWindow' }, label: t('webDesktopCustomize.plan.closeWindow') };
  if (/^minimi[sz]e( (it|the window|this window))?$/.test(lower)) return { action: { type: 'minimizeWindow' }, label: t('webDesktopCustomize.plan.minimize') };
  if (/^(maximi[sz]e|full ?screen|zoom)( (it|the window|this window))?$/.test(lower) || /^make (it|the window) (full ?screen|bigger)$/.test(lower)) return { action: { type: 'zoomWindow' }, label: t('webDesktopCustomize.plan.zoom') };

  // Places
  if (/^(open |show )?(the )?launchpad$|^(show|open) (me )?all (the )?apps$/.test(lower)) return { action: { type: 'launchpad', open: true }, label: t('webDesktopCustomize.plan.launchpad') };
  if (/^(open |show )?mission control$/.test(lower)) return { action: { type: 'missionControl' }, label: t('webDesktopCustomize.plan.missionControl') };
  if (/^(close|hide) (the |my )?desks?( drawer)?$/.test(lower)) return { action: { type: 'closeDesks' }, label: t('webDesktopCustomize.plan.closeDesks') };
  if ((m = c.match(/^(?:open|show|go to|switch to)\s+(?:me\s+)?(?:the\s+|my\s+)?(.+?)\s+desk$/i)) || (m = c.match(/^(.+?)\s+desk\s+(?:dikhao|kholo|par chalo)$/i)))
    return { action: { type: 'openDesk', desk: m[1].trim() }, label: t('webDesktopCustomize.plan.openDesk', { desk: m[1].trim() }) };
  if (/^(customi[sz]e|personali[sz]e)( (my|the) desktop)?$|^desktop settings$|^open customi[sz]e( desktop)?$/.test(lower)) return { action: { type: 'customize' }, label: t('webDesktopCustomize.plan.customize') };
  if (/^(show me around|take (me on )?the tour|start the tour|tour|give me a tour|desktop tour)$/.test(lower)) return { action: { type: 'tour' }, label: t('webDesktopCustomize.plan.tour') };

  // Dock
  if ((m = c.match(/^(?:pin|keep|add)\s+(.+?)(?:\s+(?:to|in|on)\s+(?:the\s+)?dock)?$/i)) && !/widget/i.test(c)) {
    const app = /^(it|this|that)$/i.test(m[1]) ? last.app : findApp(ctx.apps, m[1]);
    if (app) {
      last.app = app;
      if (app.id === 'settings' || app.group === 'agent') return null;
      return prefs({ dock: { pins: [...pins.filter((p) => p !== app.id), app.id] } }, t('webDesktopCustomize.plan.pin', { app: app.label }));
    }
  }
  if ((m = c.match(/^(?:unpin|remove)\s+(.+?)(?:\s+from\s+(?:the\s+)?dock)?$/i)) && !/widget/i.test(c)) {
    const app = /^(it|this|that)$/i.test(m[1]) ? last.app : findApp(ctx.apps, m[1]);
    if (app && (/^unpin/i.test(c) || /dock/i.test(c))) return prefs({ dock: { pins: pins.filter((p) => p !== app.id) } }, t('webDesktopCustomize.plan.unpin', { app: app.label }));
  }
  if ((m = lower.match(/^(?:move|put|place)\s+(?:the\s+)?dock\s+(?:to\s+)?(?:the\s+)?(left|right|bottom)(?:\s+side)?$|^dock\s+(?:on\s+the\s+|to\s+the\s+)?(left|right|bottom)(?:\s+(?:mein|side|karo))?$/))) {
    const pos = (m[1] ?? m[2]) as DockPosition;
    return prefs({ dock: { position: pos } }, t('webDesktopCustomize.plan.dockPosition', { side: t(`webDesktopCustomize.dock.${pos}`) }));
  }
  if ((m = lower.match(/^(?:make\s+)?(?:the\s+)?dock\s+(small|smaller|medium|normal|big|bigger|large|larger)$/))) {
    const size: DockSize = /small/.test(m[1]) ? 'small' : /medium|normal/.test(m[1]) ? 'medium' : 'large';
    return prefs({ dock: { size } }, t('webDesktopCustomize.plan.dockSize', { size: t(`webDesktopCustomize.size.${size}`) }));
  }
  if (/^(auto[- ]?hide|hide) (the )?dock$/.test(lower)) return prefs({ dock: { autoHide: true } }, t('webDesktopCustomize.plan.autoHideOn'));
  if (/^(always show|show|stop hiding|don'?t hide) (the )?dock( always)?$/.test(lower)) return prefs({ dock: { autoHide: false } }, t('webDesktopCustomize.plan.autoHideOff'));

  // Look
  if ((m = lower.match(/^(?:switch to |use |turn on |go |make it |set )?(dark|light|auto)(?: mode| theme| appearance)?(?: karo| on)?$/)) || (m = lower.match(/^(dark|light) mode (?:karo|chalu karo|lagao)$/))) {
    const appearance = m[1] as 'dark' | 'light' | 'auto';
    return prefs({ look: { appearance } }, t('webDesktopCustomize.plan.appearance', { mode: t(`webDesktop.look.${appearance}`) }));
  }
  if ((m = lower.match(/^(?:use |set |change )?(?:the )?(?:wallpaper (?:to )?)?(\w+) wallpaper$|^(?:set |change )?(?:the )?wallpaper (?:to )?(\w+)$/))) {
    const id = WALLPAPER_WORDS[(m[1] ?? m[2]) ?? ''];
    if (id) return prefs({ look: { wallpaper: id as never } }, t('webDesktopCustomize.plan.wallpaper', { name: t(`webDesktop.look.${id}`) }));
  }
  if ((m = lower.match(/^(?:make (?:it|the accent|everything) |use |set (?:the )?accent (?:to )?|accent )(\w+)(?: accent| colou?r)?$|^(\w+) accent$/))) {
    const accent = ACCENT_WORDS[(m[1] ?? m[2]) ?? ''];
    if (accent) return prefs({ look: { accent } }, t('webDesktopCustomize.plan.accent', { name: t(`webDesktopCustomize.accent.${accent}`) }));
  }
  if ((m = lower.match(/^(?:make (?:it|the desktop|everything) |use (?:a )?|switch to )?(compact|comfortable|spacious|roomy|tight)(?: layout| density| view)?$/))) {
    const density = m[1] === 'roomy' ? 'spacious' : m[1] === 'tight' ? 'compact' : (m[1] as 'compact');
    return prefs({ display: { density } }, t('webDesktopCustomize.plan.density', { name: t(`webDesktopCustomize.density.${density}`) }));
  }
  if ((m = lower.match(/^(?:make (?:the )?)?(bigger|larger|smaller) text$|^(?:make )?(?:the )?text (bigger|larger|smaller)$|^text size (\d{2,3})%?$/))) {
    const cur = usePrefsStore.getState().effective.display?.textSize ?? 100;
    const n = m[3] ? Number(m[3]) : /small/.test(m[1] ?? m[2] ?? '') ? cur - 10 : cur + 10;
    const textSize = Math.min(140, Math.max(90, Math.round(n / 5) * 5));
    return prefs({ display: { textSize } }, t('webDesktopCustomize.plan.textSize', { n: textSize }));
  }
  if ((m = lower.match(/^(?:turn (?:off|on) |reduce |less |no )?animations?(?: off| on| less)?$/))) {
    const motion = /off|no/.test(lower) ? 'off' : /less|reduce/.test(lower) ? 'less' : 'full';
    return prefs({ display: { motion } }, t('webDesktopCustomize.plan.motion', { name: t(`webDesktopCustomize.motion.${motion}`) }));
  }
  if ((m = c.match(/^hide\s+(.+?)\s+from\s+(?:the\s+)?launchpad$/i))) {
    const app = findApp(ctx.apps, m[1]);
    const hidden = usePrefsStore.getState().effective.apps?.hidden ?? [];
    if (app) return prefs({ apps: { hidden: [...new Set([...hidden, app.id])] } }, t('webDesktopCustomize.plan.hideApp', { app: app.label }));
  }

  // Widgets
  if ((m = lower.match(/^(?:add|put)\s+(?:a\s+|an\s+|the\s+)?(.+?)\s+widget(?:\s+(?:to|on)\s+(?:the\s+|my\s+)?desktop)?$/))) {
    const kind = findWidget(m[1]);
    if (kind) return { action: { type: 'widget', cmd: { action: 'add', kind } }, label: t('webDesktopCustomize.plan.addWidget', { name: widgetName(kind, t) }) };
  }
  if ((m = lower.match(/^remove\s+(?:the\s+|my\s+)?(.+?)\s+widget$/))) {
    const kind = findWidget(m[1]);
    if (kind) return { action: { type: 'widget', cmd: { action: 'remove', kind } }, label: t('webDesktopCustomize.plan.removeWidget', { name: widgetName(kind, t) }) };
  }
  if ((m = lower.match(/^make\s+(?:the\s+|my\s+)?(.+?)\s+widget\s+(small|smaller|medium|large|big|bigger|extra large|xl|huge)$/))) {
    const kind = findWidget(m[1]);
    const size = SIZE_WORDS[m[2]];
    if (kind && size) return { action: { type: 'widget', cmd: { action: 'resize', kind, size } }, label: t('webDesktopCustomize.plan.resizeWidget', { name: widgetName(kind, t), size: t(`webDesktopCustomize.size.${size}`) }) };
  }
  if (/^(arrange|tidy( up)?|clean up|organi[sz]e)( my| the)? (widgets|desktop)$/.test(lower)) return { action: { type: 'widget', cmd: { action: 'arrange' } }, label: t('webDesktopCustomize.plan.arrange') };
  if (/^reset (my |the )?widgets$/.test(lower)) return { action: { type: 'widget', cmd: { action: 'reset' } }, label: t('webDesktopCustomize.plan.resetWidgets'), confirm: true };

  // Desks (owner / admin)
  if ((m = c.match(/^(?:create|make|add)\s+(?:a\s+|new\s+|a new\s+)?desk\s+(?:called|named|for)\s+(.+)$/i)) || (m = c.match(/^(?:create|make|add)\s+(?:a\s+|new\s+|a new\s+)?(.+?)\s+desk$/i))) {
    const name = m[1].trim().replace(/^["“]|["”]$/g, '');
    if (name && ctx.canManageDesks) return { action: { type: 'createDesk', name: /desk$/i.test(name) ? name : `${name} desk` }, label: t('webDesktopCustomize.plan.createDesk', { desk: name }) };
  }

  // Apps (direct: the plan is about getting things done, the cursor is for a single "open X")
  if ((m = c.match(/^(?:open|show|launch|go to)\s+(?:me\s+)?(?:the\s+|my\s+)?(.+)$/i)) || (m = c.match(/^(.+?)\s+(?:kholo|dikhao)$/i))) {
    const app = findApp(ctx.apps, m[1]);
    if (app) {
      last.app = app;
      return { action: { type: 'openApp', appId: app.id }, label: t('webDesktopCustomize.plan.openApp', { app: app.label }) };
    }
  }
  return null;
}

function widgetName(kind: WidgetKind, t: Translate) {
  const def = WIDGETS.find((w) => w.kind === kind);
  return def ? t(def.title) : kind;
}

/**
 * The plan for what was typed, or null when it is not about the Desktop. A clause it does not know
 * becomes an "ask" step for the real agent, but only next to at least one Desktop step (else the
 * whole text simply goes to the agent).
 */
export function desktopPlanForText(text: string, ctx: PlanCtx): PlanStep[] | null {
  const clauses = splitClauses(text);
  if (!clauses.length || clauses.length > 8) return null;
  const last = { app: null as AppItem | null };
  const steps: PlanStep[] = [];
  let known = 0;
  for (const clause of clauses) {
    const step = parseClause(clause, ctx, last);
    if (step) {
      known++;
      steps.push(step);
    } else {
      steps.push({ action: { type: 'ask', text: clause }, label: ctx.t('webDesktopCustomize.plan.ask', { text: clause }) });
    }
  }
  if (!known) return null;
  // "a and b" where "a and b" is really one ask ("leads from Jaipur and Delhi"): leave it to the agent.
  if (known === 1 && clauses.length > 1 && steps[0].action.type === 'ask') return null;
  return steps;
}

/* ------------------------------------------------------------------ running */

export type Undo = () => void | Promise<void>;

/** Saved sections a step will change, so undo can put them back (null = was not set). */
function snapshot(sections: Section[]): PrefsPatch {
  const mine = usePrefsStore.getState().mine as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const s of sections) out[s] = mine[s] === undefined ? null : structuredClone(mine[s]);
  return out as PrefsPatch;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs one step. Returns how to undo it (null = cannot be undone here). `ask` runs through
 * `askAgent` (the real agent, with its own tools and permissions).
 */
export async function runStep(step: PlanStep, askAgent: (text: string) => Promise<void>): Promise<Undo | null> {
  const a = step.action;
  const control = desktopControl.current;
  const win = useDesktopStore.getState().window;
  const before = win?.open ? { appId: win.appId, href: win.href, minimized: !!win.minimized } : null;
  switch (a.type) {
    case 'prefs': {
      const undo = snapshot(Object.keys(a.patch) as Section[]);
      setPrefs(a.patch);
      await wait(250);
      return () => setPrefs(undo);
    }
    case 'widget': {
      const undo = snapshot(['widgets']);
      sendWidgetCommand(a.cmd);
      await wait(350);
      return () => setPrefs(undo);
    }
    case 'openApp': {
      if (!control) throw new Error('desktop not open');
      control.openApp(a.appId);
      await wait(700);
      return () => {
        if (before) control.openApp(before.appId);
        else control.closeWindow();
      };
    }
    case 'closeWindow':
      if (!before) return null;
      control?.closeWindow();
      await wait(400);
      return () => control?.openApp(before.appId);
    case 'minimizeWindow':
      if (!before) return null;
      control?.minimizeWindow();
      await wait(400);
      return () => useDesktopStore.getState().restoreWindow();
    case 'zoomWindow':
      if (!before) return null;
      control?.toggleZoom();
      await wait(300);
      return () => control?.toggleZoom();
    case 'launchpad':
      control?.setLaunchpad(a.open);
      await wait(400);
      return () => control?.setLaunchpad(!a.open);
    case 'missionControl':
      control?.missionControl(true);
      await wait(500);
      return () => control?.missionControl(false);
    case 'openDesk': {
      const ok = control?.openDesk(a.desk);
      if (!ok) throw new Error('no such desk');
      await wait(600);
      return () => control?.closeDesks();
    }
    case 'closeDesks':
      control?.closeDesks();
      return null;
    case 'customize':
      if (control) control.openCustomize();
      else openCustomize();
      return null;
    case 'tour':
      startTour(true);
      return null;
    case 'createDesk': {
      const desk = await desksApi.save({ name: a.name, dashboardIds: [], widgets: [], roles: ['owner', 'admin'], userIds: [] });
      await getQueryClient().invalidateQueries({ queryKey: DESKS_KEY });
      return async () => {
        if (desk?.id) await desksApi.remove(desk.id);
        await getQueryClient().invalidateQueries({ queryKey: DESKS_KEY });
      };
    }
    case 'ask':
      await askAgent(a.text);
      // The agent may have changed Desktop preferences itself (MCP update_desktop_prefs).
      void refetchPrefs(true);
      return null;
  }
}

/** Snapshot of everything a plan may touch (for "Undo all" when steps cannot each undo). */
export function prefsSnapshot(): DesktopPrefs {
  return structuredClone(usePrefsStore.getState().mine);
}

/** For tests and the docs: every action type the planner can produce. */
export const ACTION_TYPES: DesktopAction['type'][] = ['openApp', 'closeWindow', 'minimizeWindow', 'zoomWindow', 'launchpad', 'missionControl', 'openDesk', 'closeDesks', 'customize', 'tour', 'prefs', 'widget', 'createDesk', 'ask'];
