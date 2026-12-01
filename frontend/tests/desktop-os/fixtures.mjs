// Mock API for the Desktop mode demo recordings (no backend or DB in the cloud box).
// Every /api/** call from the page is answered here; unknown GETs get an empty list.
// The modules' own fixtures (fixtures/widgets, fixtures/menubar, fixtures/employees) are reused.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const load = (dir, name) => JSON.parse(readFileSync(join(FIX, dir, `${name}.json`), 'utf8'));
const W = (name) => load('widgets', name);
const MB = (name) => load('menubar', name);
const EMP = Object.fromEntries(
  ['list', 'team', 'v2-status', 'v2-summaries', 'runs', 'holds', 'budget', 'probation', 'diary', 'journal', 'threads'].map((n) => [n, load('employees', n)]),
);

/** Module fixtures by path (widgets + menu bar). */
const MODULE_ROUTES = [
  [/^\/analytics\/command-center$/, () => W('command-center')],
  [/^\/ai\/credits\/summary$/, () => W('ai-credits-summary')],
  [/^\/tasks$/, () => W('tasks-today')],
  [/^\/calendar\/events$/, () => W('calendar-events')],
  [/^\/work-targets\/progress$/, () => W('work-targets-progress')],
  [/^\/custom-dashboards$/, () => W('custom-dashboards')],
  [/^\/inbox\/conversations$/, () => W('unread-chats')],
  [/^\/v1\/followups\/monitor\/summary$/, () => W('followups-summary')],
  [/^\/v1\/followups$/, () => W('followups-today')],
  [/^\/admin\/escalations$/, () => W('escalations-waiting')],
  [/^\/v1\/approvals$/, () => W('approvals')],
  [/^\/operations\/factory-today$/, () => W('factory-today')],
  [/^\/agent-reports\/calls\/summary$/, () => W('calls-summary')],
  [/^\/ai\/credits$/, () => MB('ai-credits')],
  [/^\/analytics\/summary$/, () => MB('analytics-summary')],
  [/^\/assistant\/today-line$/, () => MB('today-line')],
  [/^\/organizations\/[^/]+\/whatsapp-instances$/, () => MB('whatsapp-instances')],
  [/^\/notifications$/, () => MB('notifications')],
];

/** AI employees (same answers as fixtures/employees/routes.ts). */
function employeeRoutes(method, p, query) {
  const path = p.replace(/^\/assistant\/employees/, '');
  if (method !== 'GET') {
    if (/^\/[^/]+\/messages$/.test(path)) return { messages: [{ id: `m-${Date.now()}`, role: 'assistant', kind: 'chat', text: 'On it. I will check the Jaipur quotes and hold anything that goes to a customer for your approval.', blocks: [], createdAt: new Date().toISOString() }] };
    return { ok: true };
  }
  if (path === '' || path === '/') return EMP.list;
  if (path === '/team') return EMP.team;
  if (path === '/v2/status') return EMP['v2-status'];
  if (path === '/v2/summaries') return EMP['v2-summaries'];
  if (path === '/holds') return { holds: query.employeeId ? EMP.holds[query.employeeId] ?? [] : Object.values(EMP.holds).flat() };
  const m = path.match(/^\/([^/]+)\/(runs|budget|probation|diary|journal|thread)$/);
  if (m) {
    const [, id, what] = m;
    const table = { runs: EMP.runs, budget: EMP.budget, probation: EMP.probation, diary: EMP.diary, journal: EMP.journal, thread: EMP.threads };
    const row = table[what][id];
    if (what === 'runs') return { runs: row ?? [] };
    if (row) return row;
  }
  return null;
}

const now = Date.now();
const iso = (minsAgo) => new Date(now - minsAgo * 60_000).toISOString();

export const ORG_ID = 'org-demo-1';
export const USER_ID = 'user-owner-1';

export const profile = {
  id: USER_ID,
  email: 'owner@example.com',
  name: 'Ankit Sharma',
  role: 'owner',
  organizationId: ORG_ID,
  organizationName: 'Stone Expert',
  organizationTimezone: 'Asia/Kolkata',
  isSuperAdmin: false,
  allowedNavSections: null,
  grantedPermissions: [],
  orgModules: { workspaceType: 'business', off: [] },
  subscription: { status: 'active', plan: 'growth' },
  onboardingSummary: { locked: false, needsOrgSetup: false, needsUserTour: false },
  callSyncEnabled: false,
  canToggleCallSync: true,
  organizationsCount: 1,
  appConfig: { aiAgent: true, aiAgentMotion: 'full', aiAgentSounds: false },
};

const CITIES = ['Jaipur', 'Udaipur', 'Delhi', 'Jaipur', 'Ahmedabad', 'Kishangarh', 'Jaipur', 'Mumbai', 'Pune', 'Jodhpur', 'Surat', 'Bengaluru'];
const NAMES = ['Rohit Verma', 'Meena Joshi', 'Arjun Mehta', 'Kavita Agarwal', 'Sanjay Patel', 'Pooja Rathore', 'Vikram Singh', 'Neha Kapoor', 'Rahul Deshmukh', 'Sunita Choudhary', 'Imran Shaikh', 'Divya Rao'];
const STAGES = [
  { id: 'st-new', name: 'New', color: 'blue', kind: 'open', count: 42 },
  { id: 'st-contacted', name: 'Contacted', color: 'cyan', kind: 'open', count: 31 },
  { id: 'st-qualified', name: 'Qualified', color: 'teal', kind: 'open', count: 18 },
  { id: 'st-quote', name: 'Quote sent', color: 'yellow', kind: 'open', count: 11 },
  { id: 'st-visit', name: 'Site visit', color: 'orange', kind: 'open', count: 7 },
  { id: 'st-won', name: 'Won', color: 'green', kind: 'won', count: 5 },
];
export const leads = NAMES.map((name, i) => ({
  id: `lead-${i + 1}`,
  name,
  email: null,
  phone: `+91 98${String(10000000 + i * 7919).slice(0, 8)}`,
  company: i % 3 === 0 ? `${name.split(' ')[1]} Constructions` : null,
  value: '0',
  tags: i % 2 ? ['Marble'] : ['Granite'],
  stage: STAGES[i % 5].name,
  stageId: STAGES[i % 5].id,
  priority: ['high', 'medium', 'low', 'urgent'][i % 4],
  assignedUserId: USER_ID,
  assignedUserName: 'Ankit Sharma',
  createdAt: iso(60 * (i + 1)),
  updatedAt: iso(20 * (i + 1)),
  aiStatus: 'active',
  channel: 'whatsapp',
  channelName: 'WhatsApp',
  fieldRoles: { city: CITIES[i], material: i % 2 ? 'Italian marble' : 'Black granite' },
  extractedData: { city: CITIES[i] },
}));

const employees = [
  { id: 'emp-1', name: 'Riya', title: 'Sales supervisor', avatar: { icon: 'chart', color: 'accent' }, status: 'active', job: 'Watches the sales team and nudges follow-ups.', lastReport: 'Morning check done: 6 leads need a reply today, 2 quotes are waiting on approval.' },
  { id: 'emp-2', name: 'Kabir', title: 'Follow-up desk', avatar: { icon: 'bell', color: 'success' }, status: 'active', job: 'Keeps every lead warm.', lastReport: 'Sent 14 follow-ups, 3 customers replied.' },
  { id: 'emp-3', name: 'Asha', title: 'Quality auditor', avatar: { icon: 'shield', color: 'info' }, status: 'paused', job: 'Reads chats and flags mistakes.', lastReport: 'Weekly audit: 2 replies missed the price list.' },
].map((e) => ({
  ...e,
  reportsTo: [{ userId: USER_ID, name: 'Ankit Sharma' }],
  watches: { userIds: [], teamIds: [] },
  watched: [],
  duties: [],
  tools: { read: true },
  customerContact: false,
  dailyBudgetUsd: 2,
  template: null,
  createdAt: iso(60 * 24 * 20),
  updatedAt: iso(60),
  spendTodayUsd: 0.7,
  spendWeekUsd: 4.1,
  lastRunAt: iso(35),
  lastReportAt: iso(35),
}));

const flowBuckets = Array.from({ length: 24 }, (_, h) => {
  const base = h < 8 ? 2 : h < 11 ? 10 + h : h < 19 ? 22 - Math.abs(14 - h) * 2 : 8;
  return { index: h, inbound: Math.max(1, base), human: Math.round(base * 0.35), ai: Math.round(base * 0.55) };
});

function commandCenter() {
  return {
    generatedAt: new Date().toISOString(),
    timezone: 'Asia/Kolkata',
    period: 'day',
    pulse: {
      inbound: 186, humanOut: 71, aiOut: 104, activeChats: 23, newLeads: 17, calls: 12, callSeconds: 3400, wonToday: 2, enquiriesToday: 9,
      yesterday: { inbound: 160, humanOut: 66, aiOut: 90, activeChats: 19, newLeads: 12, calls: 10 },
    },
    flow: { unit: 'hour', current: new Date().getHours(), buckets: flowBuckets },
    heatmap: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 3)),
    pipeline: STAGES.map((s) => ({ ...s, value: 0, movedToday: 2 })),
    inbox: { unread: 9, waiting: 4 },
    team: [],
    lines: [],
  };
}

const runs = [
  { id: 'run-1', dutyKind: 'morning_check', status: 'done', outcome: { summary: 'Morning check: 6 leads need a reply' }, startedAt: iso(35) },
  { id: 'run-2', dutyKind: 'follow_up', status: 'waiting_approval', outcome: { summary: 'Drafted 3 follow-ups for approval' }, startedAt: iso(80) },
  { id: 'run-3', dutyKind: 'audit', status: 'done', outcome: { summary: 'Checked 24 chats from yesterday' }, startedAt: iso(160) },
  { id: 'run-4', dutyKind: 'report', status: 'done', outcome: { summary: 'Sent the daily team report' }, startedAt: iso(300) },
].map((r) => ({ ...r, employeeId: 'emp-1', dutyId: null, trigger: 'schedule', costUsd: 0.05, finishedAt: r.startedAt, error: null }));

const holds = [
  { id: 'hold-1', tool: 'send_whatsapp_message', leadName: 'Meena Joshi', preview: { text: 'Quote follow-up' } },
  { id: 'hold-2', tool: 'update_lead_stage', leadName: 'Vikram Singh', preview: { text: 'Move to Site visit' } },
].map((h) => ({ ...h, employeeId: 'emp-1', employeeName: 'Riya', status: 'pending', tier: 2, args: {}, editedArgs: null, recipients: 1, amountInr: null, approvers: [] }));

function thread(id) {
  const e = employees.find((x) => x.id === id) ?? employees[0];
  return {
    employee: { id: e.id, name: e.name, title: e.title, avatar: e.avatar, status: e.status, relation: 'boss', unread: 0, lastText: '', lastAt: null },
    messages: [
      { id: `${id}-m1`, role: 'assistant', kind: 'report', text: e.lastReport, blocks: [], createdAt: iso(35) },
    ],
    readOnly: false,
    canApprove: true,
  };
}

/**
 * Dashboard desks (desks/ in Desktop mode): Owner + Factory desks, the Factory one with the
 * "Daily dispatch" dashboard. Saves and assignments are kept in memory and listed in deskWrites.
 */
const DESK_DASH = { d1: { id: 'd1', name: 'Daily dispatch', icon: 'truck' }, d2: { id: 'd2', name: 'Leads by city', icon: 'map-pin' } };
export const deskWrites = [];
let desks = [
  { id: 'preset-owner', name: 'Owner desk', icon: 'crown', preset: 'owner', dashboardIds: ['d2'], widgets: [{ kind: 'today', size: 'medium' }, { kind: 'target', size: 'small' }], roles: ['owner', 'admin'], userIds: [], order: 0 },
  { id: 'preset-factory', name: 'Factory desk', icon: 'building-factory', preset: 'factory', dashboardIds: ['d1'], widgets: [{ kind: 'tasks', size: 'medium' }, { kind: 'clock', size: 'small' }, { kind: 'custom', size: 'small', widgetId: 'w1' }], roles: ['owner', 'admin', 'manager'], userIds: [], order: 1 },
];
export function resetDesks() {
  deskWrites.length = 0;
  desks = desks.filter((d) => d.id.startsWith('preset-'));
}
function deskRoutes(method, p, body) {
  if (method === 'GET' && p === '/dashboard-desks') {
    return { canManage: true, saved: false, assigned: [], desks: desks.map((d) => ({ ...d, dashboards: d.dashboardIds.map((id) => DESK_DASH[id]).filter(Boolean) })) };
  }
  if (method === 'GET' && p === '/dashboard-desks/all') return { saved: false, desks: desks.map((d) => ({ ...d, givenTo: [] })) };
  if (method === 'POST' && p === '/dashboard-desks') {
    const desk = { ...body, id: `desk-${desks.length + 1}`, order: desks.length };
    desks.push(desk);
    deskWrites.push({ method, p, body });
    return desk;
  }
  const m = p.match(/^\/dashboard-desks\/([^/]+)(\/assign)?$/);
  if (m) {
    deskWrites.push({ method, p, body });
    if (m[2]) return { userId: body?.userId, deskIds: [m[1]] };
    if (method === 'DELETE') { desks = desks.filter((d) => d.id !== m[1]); return { ok: true }; }
    desks = desks.map((d) => (d.id === m[1] ? { ...d, ...body, id: m[1] } : d));
    return desks.find((d) => d.id === m[1]);
  }
  return null;
}

/**
 * Widget Studio: two widgets (one published, one draft) kept in memory with versions. A widget's
 * page calls vq.call('get_tasks_summary') through the widget bridge and shows the count; the
 * generator answers with a "Dispatch today" widget. Writes are listed in widgetWrites.
 */
const widgetPage = (label) =>
  `<!doctype html><html><head><style>.n{font-size:40px;font-weight:650}.l{color:var(--vq-text-3);font-size:12px}[data-size="small"] .more{display:none}</style></head><body><div class="l">${label}</div><div class="n" data-testid="w-number">…</div><div class="more">Late: <span data-testid="w-late">…</span></div><script>vq.subscribe("tasks", async function(){ var r = await vq.call("get_tasks_summary", {}); document.querySelector("[data-testid=w-number]").textContent = r.dueToday; document.querySelector("[data-testid=w-late]").textContent = r.overdue; });</script></body></html>`;
export const widgetWrites = [];
const WIDGET_BASE = () => [
  { id: 'w1', name: 'Tasks due today', description: 'My tasks due today and late', icon: 'list-check', color: 'jade', sizes: ['small', 'medium'], defaultSize: 'small', tools: ['get_tasks_summary'], status: 'published', visibleToRoles: [], visibleToUserIds: [], sourceDashboardId: null, version: 2, createdAt: iso(600), updatedAt: iso(30), updatedByName: 'Ankit Sharma', html: widgetPage('Due today'), prompt: 'my tasks due today' },
  { id: 'w2', name: 'Blocks arrived', description: 'Blocks in today', icon: 'truck', color: 'gold', sizes: ['small', 'medium', 'large'], defaultSize: 'medium', tools: ['get_tasks_summary'], status: 'draft', visibleToRoles: ['manager'], visibleToUserIds: [], sourceDashboardId: 'd1', version: 1, createdAt: iso(300), updatedAt: iso(300), updatedByName: 'Ankit Sharma', html: widgetPage('Blocks today'), prompt: null },
];
let widgets = WIDGET_BASE();
let widgetVersions = { w1: [{ version: 1, html: widgetPage('Old due today'), note: 'Created' }, { version: 2, html: widgetPage('Due today'), note: 'AI: bigger number' }], w2: [{ version: 1, html: widgetPage('Blocks today'), note: 'From dashboard Daily dispatch' }] };
export function resetWidgets() {
  widgetWrites.length = 0;
  widgets = WIDGET_BASE();
  widgetVersions = { w1: widgetVersions.w1.slice(0, 2), w2: widgetVersions.w2.slice(0, 1) };
}
const summary = ({ html: _h, prompt: _p, ...w }) => w;
function bump(w, html, note) {
  const version = w.version + 1;
  (widgetVersions[w.id] ??= []).push({ version, html, note });
  return { ...w, html, version, updatedAt: new Date().toISOString() };
}
function widgetRoutes(method, p, query, body) {
  if (method === 'GET' && p === '/custom-widgets') {
    const list = query.studio ? widgets : widgets.filter((w) => w.status === 'published');
    return { canManage: true, widgets: query.html ? list : list.map(summary) };
  }
  if (method === 'POST' && p === '/custom-widgets/generate') {
    widgetWrites.push({ method, p, body });
    if (body?.widgetId) {
      widgets = widgets.map((w) => (w.id === body.widgetId ? bump(w, widgetPage(`Changed: ${body.prompt}`), `AI: ${body.prompt}`) : w));
      return { saved: true, widget: widgets.find((w) => w.id === body.widgetId) };
    }
    const w = { ...WIDGET_BASE()[0], id: `w${widgets.length + 1}`, name: 'Dispatch today', icon: 'truck', color: 'terracotta', status: 'draft', sizes: ['small', 'medium', 'large'], defaultSize: 'medium', version: 1, html: widgetPage('Trucks out'), prompt: body?.prompt };
    widgets.push(w);
    widgetVersions[w.id] = [{ version: 1, html: w.html, note: 'Made with AI' }];
    return { saved: true, widget: w };
  }
  let m = p.match(/^\/custom-widgets\/from-dashboard\/([^/]+)$/);
  if (m && method === 'POST') {
    widgetWrites.push({ method, p, body });
    const made = [
      { ...WIDGET_BASE()[1], id: `w${widgets.length + 1}`, name: 'Pending cutting', sourceDashboardId: m[1], status: body?.publish ? 'published' : 'draft' },
    ];
    widgets.push(...made);
    return { dashboardId: m[1], saved: true, skipped: 1, widgets: made };
  }
  m = p.match(/^\/custom-widgets\/([^/]+)\/tools\/([^/]+)$/);
  if (m && method === 'POST') {
    widgetWrites.push({ method, p, body });
    return { ok: true, data: { dueToday: 7, overdue: 2 } };
  }
  m = p.match(/^\/custom-widgets\/([^/]+)\/versions(?:\/(\d+))?(\/restore)?$/);
  if (m) {
    const list = widgetVersions[m[1]] ?? [];
    if (!m[2]) return [...list].reverse().map((v) => ({ id: `${m[1]}-v${v.version}`, version: v.version, note: v.note, prompt: null, sizes: null, sizeBytes: v.html.length, createdAt: iso(60), createdByName: 'Ankit Sharma' }));
    const v = list.find((x) => x.version === Number(m[2]));
    if (!m[3]) return v ? { version: v.version, html: v.html } : null;
    widgetWrites.push({ method, p, body });
    widgets = widgets.map((w) => (w.id === m[1] ? bump(w, v.html, `Restored v${v.version}`) : w));
    return widgets.find((w) => w.id === m[1]);
  }
  m = p.match(/^\/custom-widgets\/([^/]+)\/place$/);
  if (m && method === 'POST') {
    widgetWrites.push({ method, p, body });
    return { ok: true };
  }
  m = p.match(/^\/custom-widgets\/([^/]+)$/);
  if (m) {
    const w = widgets.find((x) => x.id === m[1]);
    if (!w) return null;
    if (method === 'GET') return { ...w, canManage: true };
    widgetWrites.push({ method, p, body });
    if (method === 'DELETE') {
      widgets = widgets.filter((x) => x.id !== m[1]);
      return { ok: true };
    }
    const next = body?.html && body.html !== w.html ? bump({ ...w, ...body }, body.html, body.note) : { ...w, ...body };
    widgets = widgets.map((x) => (x.id === m[1] ? next : x));
    return next;
  }
  return null;
}

/**
 * Desktop preferences (GET / PATCH / DELETE /desktop-prefs, org default): kept in memory with the
 * server's merge rules (object sections merge one level, lists replace, null removes). Writes are
 * listed in prefsWrites; setServerPrefs() plays "another device saved".
 */
export const prefsWrites = [];
const prefsState = { mine: {}, orgDefault: {}, updatedAt: null, failNext: 0 };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function mergePrefs(cur, patch) {
  const next = { ...cur };
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (v === undefined) continue;
    if (v === null) delete next[k];
    else next[k] = k !== 'widgets' && isObj(next[k]) && isObj(v) ? { ...next[k], ...v } : v;
  }
  return next;
}
export function resetPrefs(mine = {}, orgDefault = {}) {
  prefsWrites.length = 0;
  prefsState.mine = structuredClone(mine);
  prefsState.orgDefault = structuredClone(orgDefault);
  prefsState.updatedAt = mine && Object.keys(mine).length ? new Date().toISOString() : null;
  prefsState.failNext = 0;
}
export function setServerPrefs(patch) {
  prefsState.mine = mergePrefs(prefsState.mine, patch);
  prefsState.updatedAt = new Date().toISOString();
}
export function serverPrefs() {
  return structuredClone(prefsState.mine);
}
/** The next n saves answer 500 (offline / server error). */
export function failPrefsSaves(n = 1) {
  prefsState.failNext = n;
}
function prefsBody() {
  return { userId: USER_ID, prefs: prefsState.mine, orgDefault: prefsState.orgDefault, effective: mergePrefs(prefsState.orgDefault, prefsState.mine), updatedAt: prefsState.updatedAt, canManageOrg: profile.role === 'owner' || profile.role === 'admin' };
}
function prefsRoutes(method, p, body) {
  if (p === '/desktop-prefs') {
    if (method === 'GET') return [200, prefsBody()];
    if (method === 'PATCH') {
      if (prefsState.failNext > 0) {
        prefsState.failNext--;
        return [500, { message: 'Internal server error' }];
      }
      prefsWrites.push({ method, p, body });
      prefsState.mine = mergePrefs(prefsState.mine, body?.patch);
      prefsState.updatedAt = new Date().toISOString();
      return [200, { ...prefsBody(), changed: Object.keys(body?.patch ?? {}) }];
    }
    if (method === 'DELETE') {
      prefsWrites.push({ method, p, body });
      const keep = prefsState.mine.onboarding;
      const sections = body?.sections;
      if (sections?.length) for (const s of sections) delete prefsState.mine[s];
      else prefsState.mine = keep ? { onboarding: keep } : {};
      return [200, prefsBody()];
    }
  }
  if (p === '/desktop-prefs/org-default') {
    if (method === 'GET') return [200, { orgDefault: prefsState.orgDefault, canManageOrg: true }];
    if (method === 'PUT') {
      prefsWrites.push({ method, p, body });
      const next = mergePrefs(prefsState.orgDefault, body?.patch);
      delete next.onboarding;
      prefsState.orgDefault = next;
      return [200, { orgDefault: next, applied: body?.apply ?? 'new', membersReset: body?.apply === 'everyone' ? 3 : 0 }];
    }
  }
  return null;
}

/** Answer one API request. Returns [status, json]. */
export function respond(method, path, query, body) {
  const pp = path.startsWith('/api') ? path.slice(4) : path;
  if (pp.startsWith('/desktop-prefs')) {
    const hit = prefsRoutes(method, pp, body);
    if (hit) return hit;
  }
  const dp = path.replace(/^\/api/, '');
  if (dp.startsWith('/custom-widgets')) {
    const hit = widgetRoutes(method, dp, query, body);
    if (hit) return [200, hit];
  }
  if (dp.startsWith('/dashboard-desks')) {
    const hit = deskRoutes(method, dp, body);
    if (hit) return [200, hit];
  }
  const p = path.replace(/^\/api/, '');
  if (p.startsWith('/assistant/employees')) {
    const hit = employeeRoutes(method, p, query);
    if (hit) return [200, hit];
  }
  if (method === 'GET') {
    if (p !== '/auth/me') for (const [re, body] of MODULE_ROUTES) if (re.test(p)) return [200, body()];
    if (p === '/auth/me') return [200, profile];
    if (p === '/auth/organizations') return [200, { organizations: [{ id: ORG_ID, name: 'Stone Expert', role: 'owner', isDefault: true }] }];
    if (p === '/app-language' || p.endsWith('/language')) return [200, { language: 'english' }];
    if (p === '/analytics/command-center') return [200, commandCenter()];
    if (p === '/tasks/board') return [200, {
      tabs: { agent: 6, delegation: 3, fms: 0, checklist: 2, help_slip: 0 },
      segments: { today: 6, overdue: 5, upcoming: 9, doneToday: 4, doneTodayLate: 1 },
      byPriority: { urgent: 2, high: 4, medium: 3, low: 2 },
      segment: 'today', dayStart: new Date().toISOString(),
      items: [], tasks: [], total: 0,
    }];
    if (p === '/admin/escalations/counts') return [200, { needs_agent: 3, open: 5 }];
    if (p === '/admin/escalations/summary') return [200, { needsAgent: 3, openNow: 5 }];
    if (p === '/v1/approvals') return [200, []];
    if (p === '/assistant/status') return [200, { orgEnabled: true, on: true, enabled: true }];
    if (p === '/assistant/employees') return [200, { employees }];
    if (p === '/assistant/employees/v2/summaries') return [200, { employees: employees.map((e, i) => ({ id: e.id, preset: null, phase: i === 2 ? 'shadow' : 'live', shadowUntil: null, sponsorUserId: USER_ID, stoppedAt: null, pendingHolds: i === 0 ? 2 : 0 })) }];
    if (p === '/assistant/employees/v2/status') return [200, { on: true, canManage: true, isOwner: true, inrPerUsd: 84 }];
    if (p === '/assistant/employees/holds') return [200, { holds: query.employeeId && query.employeeId !== 'emp-1' ? [] : holds }];
    // A lead's AI state (Inbox lead panel): a hot lead, what the AI knows and still has to ask.
    if (/^\/ai\/leads\/[^/]+\/state$/.test(p)) {
      return [200, {
        customerType: { label: 'Home owner', hasScript: true, needsReview: false, source: 'ai', confidence: 0.86, evidence: 'Building a 4 BHK house in Jaipur, asked for Makrana white for the hall', review: null, aiSuggestion: null },
        stage: { name: 'Photos & Price Shared', handoffToHuman: false },
        buyingSignals: { score: 72, tier: 'hot', hits: [{ intent: 'asked_rate', weight: 30, at: iso(40) }, { intent: 'asked_quantity', weight: 25, at: iso(35) }] },
        knownInfo: [
          { key: 'city', label: 'City', value: 'Jaipur', source: 'ai' },
          { key: 'material', label: 'Material', value: 'Makrana white', source: 'extracted' },
          { key: 'quantity', label: 'Quantity', value: '2 trucks', source: 'extracted' },
        ],
        stillToCollect: [{ key: 'thickness', label: 'Thickness', source: 'step' }, { key: 'visit_date', label: 'Visit date', source: 'step' }],
        template: null,
        lastReply: null,
      }];
    }
    let m = p.match(/^\/assistant\/employees\/([^/]+)\/(runs|diary|budget|thread)$/);
    if (m) {
      const [, id, what] = m;
      if (what === 'runs') return [200, { runs: id === 'emp-1' ? runs : runs.slice(2).map((r) => ({ ...r, employeeId: id })) }];
      if (what === 'diary') return [200, { employeeId: id, date: '2026-11-12', timezone: 'Asia/Kolkata', spentUsd: 0.7, spentInr: 59, items: [], counts: { done: id === 'emp-1' ? 9 : 4, held: id === 'emp-1' ? 2 : 0, problems: id === 'emp-3' ? 1 : 0 } }];
      if (what === 'budget') return [200, { limitUsd: 2, spentTodayUsd: id === 'emp-1' ? 0.74 : 0.3, spentWeekUsd: 4.1, limitInr: 168, spentTodayInr: 62, spentWeekInr: 344, maxInr: 500, inrPerUsd: 84, quietHours: { from: '22:00', to: '08:00' }, perEmployeePerDay: 2, perEmployeePerDayEvolution: 2 }];
      if (what === 'thread') return [200, thread(id)];
    }
    if (p === '/leads') {
      const q = String(query.search || query.q || '').toLowerCase();
      const items = q ? leads.filter((l) => `${l.name} ${l.fieldRoles.city} ${l.phone}`.toLowerCase().includes(q)) : leads;
      return [200, { items, total: items.length, totalValue: 0, page: 1, limit: 50 }];
    }
    if (p === '/leads/board') {
      const q = String(query.search || '').toLowerCase();
      const items = q ? leads.filter((l) => `${l.name} ${l.fieldRoles.city} ${l.phone}`.toLowerCase().includes(q)) : leads;
      const columns = Object.fromEntries(STAGES.map((s) => {
        const col = items.filter((l) => l.stageId === s.id);
        return [s.id, { items: col, total: col.length, totalValue: 0 }];
      }));
      return [200, { columns }];
    }
    if (p === '/lead-stages') return [200, STAGES.map((s, i) => ({ ...s, position: i, isDefault: i === 0 }))];
    if (p === '/leads/facets') return [200, { stages: [], tags: [], sources: [] }];
    if (p === '/leads/ai-provider-waiting') return [200, { count: 0, items: [] }];
    if (p === '/auth/users') return [200, [{ id: USER_ID, name: 'Ankit Sharma', role: 'owner' }]];
    if (p === '/custom-dashboards') return [200, { dashboards: [] }];
    const dash = p.match(/^\/custom-dashboards\/(d[12])$/);
    if (dash) return [200, { ...DESK_DASH[dash[1]], displayName: DESK_DASH[dash[1]].name, displayIcon: DESK_DASH[dash[1]].icon, description: null, html: '<!doctype html><html><body><h1>Dashboard</h1></body></html>', canManage: true, updatedAt: new Date().toISOString() }];
    // One custom dashboard (its window and the live Dashboard widget): the summary plus a small page.
    m = p.match(/^\/custom-dashboards\/([^/]+)$/);
    if (m) {
      const d = (W('custom-dashboards').dashboards ?? []).find((x) => x.id === m[1]);
      if (d) {
        const html = `<!doctype html><html><head><title>${d.displayName}</title></head><body style="font-family:sans-serif;margin:0;padding:24px"><section data-ventaiq-widget><h1 style="margin:0 0 12px">${d.displayName}</h1><p>${d.description ?? ''}</p><table><tr><td>Yard A</td><td>12</td></tr><tr><td>Yard B</td><td>7</td></tr></table></section></body></html>`;
        return [200, { ...d, canManage: true, html }];
      }
    }
    if (p === '/notifications/unread-count' || p.endsWith('/unread-count')) return [200, { count: 2 }];
    if (p === '/notifications') return [200, { items: [], total: 0, unread: 0 }];
    if (p.startsWith('/billing') || p.includes('ai-credits') || p.includes('ai-spend')) return [200, {}];
    if (p === '/task-engine/status') return [200, { active: false }];
    if (p.startsWith('/tenants/access')) return [200, { allowed: false }];
    if (p.includes('/config')) return [200, { enabled: false }];
    if (p.startsWith('/onboarding')) return [200, { done: true, steps: [] }];
    if (p === '/assistant/messages' || p.startsWith('/assistant/messages')) return [200, { messages: [] }];
    if (p === '/assistant/nudges') return [200, { items: [] }];
    if (p === '/assistant/briefing') return [200, {}];
    if (p === '/assistant/today-line') return [200, {}];
    if (p.startsWith('/webmcp')) return [200, { tools: [] }];
    if (p.includes('branding') || p.includes('app-domain')) return [200, {}];
    return [200, []];
  }
  // Writes
  if (p === '/assistant/chat') {
    const text = String(body?.text || '');
    const reply = /attention/i.test(text)
      ? 'Three things today: 3 escalations need a person, 6 tasks are due, and Meena Joshi is waiting for her quote. Want me to open Escalations?'
      : `Noted: “${text}”. I will keep an eye on it.`;
    return [200, { messages: [
      { id: `u-${now}`, role: 'user', text, blocks: [], createdAt: new Date().toISOString() },
      { id: `a-${now}`, role: 'assistant', text: reply, blocks: [], createdAt: new Date().toISOString() },
    ] }];
  }
  const sendM = p.match(/^\/assistant\/employees\/([^/]+)\/messages$/);
  if (sendM) {
    return [200, { messages: [
      { id: `eu-${Date.now()}`, role: 'user', kind: 'chat', text: body?.text, blocks: [], createdAt: new Date().toISOString() },
      { id: `ea-${Date.now()}`, role: 'assistant', kind: 'chat', text: 'On it — I will check the Jaipur quotes and hold anything that goes to a customer for your approval.', blocks: [], createdAt: new Date().toISOString() },
    ] }];
  }
  return [200, { ok: true }];
}

/**
 * Wire the mock API, auth tokens and Desktop mode into a Playwright page. `desks: true` adds the
 * dashboard desks (desks.spec); off, the member has none, so the Spaces strip is main + employees.
 */
export async function installMocks(page, { desktop = true, coach = false, desks: withDesks = false, prefs = null } = {}) {
  // The server copy of the Desktop preferences: on / off and the tour as the old localStorage
  // switches said, unless the spec brings its own.
  if (prefs !== 'keep') resetPrefs(prefs ?? { ...(desktop ? { enabled: true } : {}), ...(coach ? {} : { onboarding: { done: true, version: 2 } }) });
  await page.addInitScript(({ userId, desktop, coach }) => {
    try {
      localStorage.setItem('accessToken', 'demo-token');
      localStorage.setItem('refreshToken', 'demo-token');
      if (desktop) localStorage.setItem(`vq.desktop.enabled.${userId}`, '1');
      if (!coach) localStorage.setItem(`vq.desktop.coach.${userId}`, '1');
      sessionStorage.setItem('vq.agent.homeSeen', '1');
    } catch {}
  }, { userId: USER_ID, desktop, coach });
  await page.route(/\/socket\.io\//, (route) => route.abort());
  await page.route(/localhost:4000\/api\//, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const query = Object.fromEntries(url.searchParams.entries());
    let body = null;
    try { body = req.postDataJSON(); } catch {}
    const noDesks = !withDesks && url.pathname.replace(/^\/api/, '').startsWith('/dashboard-desks');
    const [status, json] = noDesks ? [200, { canManage: true, saved: true, assigned: [], desks: [] }] : respond(req.method(), url.pathname, query, body);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(json) });
  });
}
