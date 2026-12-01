/**
 * MCP tools for Custom Dashboards — HTML dashboards a member builds on Claude / ChatGPT and
 * saves into Leadhood, where they open full-page for the team. The runtime contract below is what
 * the AI must follow so the page reads live data inside Leadhood.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { dashboardThemeGuide } from '../custom-dashboards/dashboard-theme.util.js';
import { DASHBOARD_ICONS } from '../custom-dashboards/dashboard-icons.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });

const ICON = (description: string) =>
  S(description, { enum: [...DASHBOARD_ICONS] });

function obj(properties: Record<string, unknown>, required: string[] = []) {
  return { type: 'object', properties, required };
}

const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};

export const CUSTOM_DASHBOARD_RUNTIME_GUIDE = [
  'HOW THE PAGE RUNS INSIDE VENTAIQ:',
  '- One self-contained HTML file (inline CSS/JS). <script>/<link> from CDNs (cdnjs, jsdelivr, unpkg) and Google Fonts load fine.',
  '- The page has NO network access of its own (fetch / XHR / WebSocket are blocked). Live data comes ONLY through the bridge:',
  '    const data = await window.ventaiq.callTool("list_ops_form_submissions", { formId, page: 1, limit: 100 });',
  "  It runs any Leadhood MCP tool — read, create, update and delete — with the viewer's own role and returns the same JSON as this MCP's structured result. Errors throw { code, message }.",
  '- DASHBOARDS ARE TWO-WAY BY DEFAULT (SDK v2, check window.ventaiq.version >= 2). Unless the user asks for a read-only report, let the viewer do the work right on the page:',
  '    edit in place — a table cell / field turns into an input on click; Enter or blur saves, Esc cancels;',
  '    quick add — a one-line form above each list (e.g. new task, new lead, new follow-up, new form entry);',
  '    inline status — a status / stage / priority chip opens a small menu and saves on pick;',
  '    row actions — done, reassign, snooze, delete (deletes ask the viewer in Leadhood first).',
  '  Save every change with ventaiq.mutate (not bare callTool) so the row changes at once, Leadhood shows "Saved · Undo", and errors appear in plain words:',
  '    await ventaiq.mutate("update_lead", { leadId, stageId }, {',
  '      optimistic: () => { const old = row.stageId; row.stageId = stageId; render(); return () => { row.stageId = old; render(); }; },',
  '      undo: { tool: "update_lead", args: { leadId, stageId: oldStageId } }, label: "Stage changed" });',
  '    const r = await ventaiq.mutate("create_followup", { leadId, dueAt, subject }, { label: "Follow-up added", undo: (res) => ({ tool: "delete_followup", args: { followupId: res.id } }) });',
  '  Common writes: create_lead / update_lead (stageId, priority, tags) / assign_lead / add_lead_note; create_task / update_task / complete_task / change_task_due (tasks have no delete tool); create_followup / update_followup / complete_followup / snooze_followup; submit_ops_form / update_ops_form_submission / delete_ops_form_submission (undo: restore_ops_form_submission). Check each tool\'s input schema; pass externalRef on creates when the tool takes one so a double click saves once.',
  '  mutate never needs its own error toast (Leadhood shows it); it still rejects, so stop a spinner in finally. Only write on a viewer\'s click, never on page load.',
  '  Deletes (and anything else that cannot be undone) show the viewer a Leadhood "Allow?" box first; the call waits for it and throws { code: "declined" } if the viewer says no. Never pass confirm: true yourself — it does not count.',
  '- LIVE BY DEFAULT: never poll with setInterval. Wrap each list load in ventaiq.live(entities, load): it loads now and again whenever one of those records changes anywhere in Leadhood (another person, the app, the AI), after a reconnect and when the tab comes back:',
  '    ventaiq.live(["lead", "note"], loadLeads);   ventaiq.live(["task"], loadTasks);   ventaiq.live(["ops_entry"], loadEntries);',
  '  Finer control: const off = ventaiq.subscribe("task", (e) => { /* e = { entity, id, action: created|updated|deleted|resync, by, data } — on resync reload everything */ }). Entities: lead, note, task, followup, conversation, customer, product, ops_entry (data.formId), ops_form, notification, escalation, enquiry, proforma, dashboard_data. Events say what changed, not the record: re-read with your tool. Show a small "Live" dot from ventaiq.onConnection(state => …) ("live" | "offline"). Full contract: docs/dashboards/bridge-sdk.md.',
  '- WHO CAN USE WHAT (decided by the viewer\'s role, NOT by Live Connect / MCP token permissions — those only apply to Claude / ChatGPT connections, never to a saved dashboard):',
  '    owner / admin: every tool (read, write, delete).',
  '    manager: every read-only tool except settings (settings.read), plus changes in the day-to-day areas (leads, inbox, customers, followups, tasks, operations, notifications, escalations, enquiries); data limited to their team.',
  '    agent: may also change (and delete, where the app lets them) their own leads, inbox, customers, followups, tasks, operations (forms) and notifications. Reads: only these areas, always their OWN data — leads, inbox, customers, products, catalogs, followups, tasks, operations (forms), gallery, notifications, dashboards, vastu (list_vastu_projects, get_vastu_project), calls (get_calls_list, get_calls_summary, list_call_recordings, get_call_recording, get_call_recordings_report) and reports (get_agent_activity, get_agent_activity_details, get_agent_logs with agentId = viewer userId, get_agent_reports_summary, get_team_pulse, get_team_pulse_details, list_work_targets). Agents can NOT use: get_agent_health, get_call_report_leads, get_lead_calls, get_catalog_analytics, get_product_interest, get_catalog_overview, analytics / sales / ads / AI / settings tools.',
  '    AI Brain (get_agent_memory, get_agent_schedules, get_agent_history, get_agent_member_health): every role, always on the viewer themself for agents; managers see their own team, owner/admin everyone (userId arg). The team strip get_agent_brain_team is owner/admin/manager only.',
  '  Before saving a dashboard for agents (visibleToRoles ["agent"], visibleToUserIds of agents, or showInApp for the team), check every tool it calls is in the agent list. For a calling dashboard use get_calls_summary / get_calls_list / get_agent_activity / get_agent_logs.',
  '- If callTool throws { code: "not_allowed" }, hide that card or show a short "not available for your role" note and render the rest. Never tell the viewer to change Live Connect / MCP permissions or turn on scopes — there is no such setting for dashboards.',
  '- Already-built pages need no change: Claude artifact code using window.claude.use("mcp") → mcp.callTool("Leadhood", tool, args) and ChatGPT code using window.openai.callTool(tool, args) work as-is. Claude\'s db / downloads / user capabilities work too.',
  '- Shared settings for the dashboard (e.g. a rate master): await window.ventaiq.db.get(collection, docId) → { exists, data }; await window.ventaiq.db.set(collection, docId, data); await window.ventaiq.db.list(collection). Only owner / admin / manager can write.',
  '- Download a file: await window.ventaiq.download("report.csv", textOrBlob, "text/csv").',
  "- Viewer: await window.ventaiq.user() → { userId, name, role, canEdit }. Data tools already return only what the viewer may see (an agent gets their own leads / tasks), so ONE dashboard shown to several agents gives each agent their own numbers — don't make a copy per agent. To show someone else's numbers (a manager page), pass their id in the tool args (assignedUserId / assignedToId).",
  '- Make numbers clickable: await window.ventaiq.open(page, filters) opens that Leadhood screen already filtered, on web and in the mobile app. Pass the SAME ids / values you sent to the tool that produced the number, so the screen lists exactly what was counted:',
  '    leads   { stageId, assignedUserId, priority: low|medium|high|urgent, tag, from, to (YYYY-MM-DD, lead created, IST), search }',
  '    lead    { leadId }',
  '    tasks   { view: all|agent|delegation|fms|checklist, segment: today|overdue|upcoming|done_today, assignedToId, priority }',
  '    task    { taskId }',
  '    chat    { conversationId }',
  '    form    { formId, submissionId?, fill? }   (an ops form and its entries; with submissionId that entry opens pre-filled for editing and saves onto the same entry; fill: true opens the form for a NEW entry. The Tasks-page buttons of the viewer come from list_entry_points — draw one <button> per item and open its formId with fill: true)',
  '    product { productId }',
  '  Unknown pages or filters are ignored. Render clickable numbers as <button> (cursor: pointer); never link with <a href> to Leadhood URLs — the page has no URL of its own and the mobile app has none.',
  '- Inner pages (a list → its detail): in the Android app the phone\'s Back key goes back inside your page first. Give each inner page a visible back button with class="back" (or data-back) and Back clicks it; for custom logic register window.ventaiq.onBack(() => { …; return true }) (return true when you handled it). Only on your first screen does Back leave the dashboard.',
  '- When a screen opened with ventaiq.open closes (e.g. a form was filled), the page gets a "visibilitychange" event and window "ventaiq:resume": reload your lists there so finished items drop off.',
  '- Instagram dashboards: get_instagram_insights { from, to, postsLimit } returns followers, a daily series (reach, views, interactions, follower gain) and every post with views, reach, likes, comments, shares, saves, avg watch time, engagement rate and IST posting hour/weekday — compare posts to find which format, topic, hook (caption start) and time work. Data syncs twice a day; show accounts[].lastSyncedAt.',
  '- Never ship demo / sample data — always read live data. Find ops forms by name at runtime (list_ops_forms) instead of hard-coding ids when the dashboard should work for other teams too.',
  '- Keep it mobile friendly: the page fills the Leadhood content area on web and the whole screen in the Android app (about 360-420px wide) — stack cards, let tables scroll sideways. A dashboard shows in the app only with showInApp=true (default web only).',
  '',
  dashboardThemeGuide(),
].join('\n');

export const MCP_DASHBOARD_TOOLS: McpToolDef[] = [
  {
    name: 'list_custom_dashboards',
    description:
      'List the Custom Dashboards saved in Leadhood (name, icon, version, pinned, group, who can see it). displayName / displayIcon are what the team sees (a leading emoji becomes the icon). groupName is the owner\'s folder on the list page (owner / admin only; null = ungrouped). Call before creating one to avoid duplicates, or to find the dashboardId to edit.',
    scope: 'dashboards.read',
    inputSchema: obj({
      search: S('Only dashboards whose name or description contains this text'),
      group: S(
        'Only dashboards in this group (exact name); "none" = only ungrouped ones',
      ),
    }),
    annotations: READ,
  },
  {
    name: 'get_custom_dashboard',
    description:
      'Get one Custom Dashboard including its full HTML. Always call this before editing so you change the latest saved version.',
    scope: 'dashboards.read',
    inputSchema: obj({ dashboardId: S('Dashboard UUID') }, ['dashboardId']),
    annotations: READ,
  },
  {
    name: 'create_custom_dashboard',
    description: [
      'Save a new HTML dashboard into Leadhood → Custom Dashboards, where the team opens it full-page inside Leadhood with live data. No limit on how many dashboards an org keeps. Use this when the user asks to save or publish it in Leadhood.',
      CUSTOM_DASHBOARD_RUNTIME_GUIDE,
    ].join('\n\n'),
    scope: 'dashboards.write',
    inputSchema: obj(
      {
        name: S(
          'Short dashboard name shown in the sidebar, e.g. "Block Safar". No emoji — pick an icon instead.',
        ),
        icon: ICON(
          'Theme icon shown before the name in the sidebar, list and app (e.g. building-factory for production, phone for calling, users for a team, chart-bar for reports). Omitted = from a leading emoji in the name, else chart-pie.',
        ),
        description: S('One line on what it shows'),
        html: S('The full, self-contained HTML document'),
        source: S('Where it was built', {
          enum: ['claude', 'chatgpt', 'other'],
        }),
        pinned: B('Show it directly in the Leadhood sidebar'),
        group: S(
          'Group (folder) it is filed under on the Custom Dashboards page, e.g. "Factory", "Sales", "Meta Ads". Reuse an existing groupName from list_custom_dashboards when one fits. Empty string = ungrouped.',
        ),
        showInApp: B(
          'Also show it in the Leadhood mobile app (default false = web only). Turn on for dashboards made for agents / the team on the phone; owner and admin dashboards usually stay web only.',
        ),
        visibleToRoles: {
          type: 'array',
          items: { type: 'string', enum: ['manager', 'agent'] },
          description:
            'Limit who can open it besides owner/admin. Empty or omitted = every member.',
        },
        visibleToUserIds: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Chosen members who can open it — one agent, or 2-3 agents (user ids from list_members). With visibleToRoles, either one matching is enough. Each agent sees their OWN numbers on the same dashboard, so build one dashboard for several agents instead of copies.',
        },
      },
      ['name', 'html'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_custom_dashboard',
    description: [
      'Edit a saved Custom Dashboard: rename, change who sees it, pin it, file it into a group, or replace its HTML. To change the page, call get_custom_dashboard, edit that HTML, and send the FULL new HTML here. Every HTML change is kept as a new version (restore_custom_dashboard_version undoes it).',
      CUSTOM_DASHBOARD_RUNTIME_GUIDE,
    ].join('\n\n'),
    scope: 'dashboards.write',
    inputSchema: obj(
      {
        dashboardId: S('Dashboard UUID'),
        name: S('New name (no emoji — use icon)'),
        icon: S(
          'Theme icon shown before the name. Setting one also drops an emoji the name starts with. "auto" = back to automatic (emoji in the name, else chart-pie).',
          { enum: [...DASHBOARD_ICONS, 'auto'] },
        ),
        description: S('New one-line description'),
        html: S('Full replacement HTML document'),
        note: S('Short note on what changed, saved with the version'),
        source: S('Where it was built', {
          enum: ['claude', 'chatgpt', 'other'],
        }),
        pinned: B('Show it directly in the Leadhood sidebar'),
        group: S(
          'Group (folder) it is filed under on the Custom Dashboards page, e.g. "Factory", "Sales", "Meta Ads". Reuse an existing groupName from list_custom_dashboards when one fits. Empty string = ungrouped.',
        ),
        showInApp: B(
          'Also show it in the Leadhood mobile app (default false = web only). Turn on for dashboards made for agents / the team on the phone; owner and admin dashboards usually stay web only.',
        ),
        visibleToRoles: {
          type: 'array',
          items: { type: 'string', enum: ['manager', 'agent'] },
          description:
            'Who can open it besides owner/admin. Empty = every member.',
        },
        visibleToUserIds: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Chosen members who can open it — one agent, or 2-3 agents (user ids from list_members). With visibleToRoles, either one matching is enough. Each agent sees their OWN numbers on the same dashboard, so build one dashboard for several agents instead of copies.',
        },
      },
      ['dashboardId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'list_custom_dashboard_versions',
    description:
      'List the saved HTML versions of a Custom Dashboard (newest first).',
    scope: 'dashboards.read',
    inputSchema: obj({ dashboardId: S('Dashboard UUID') }, ['dashboardId']),
    annotations: READ,
  },
  {
    name: 'restore_custom_dashboard_version',
    description:
      'Bring back an older HTML version of a Custom Dashboard. It is saved as a new version, so nothing is lost.',
    scope: 'dashboards.write',
    inputSchema: obj(
      {
        dashboardId: S('Dashboard UUID'),
        version: N('Version number to restore'),
      },
      ['dashboardId', 'version'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_custom_dashboard',
    description: 'Delete a Custom Dashboard. Requires confirm=true.',
    scope: 'dashboards.delete',
    inputSchema: obj(
      { dashboardId: S('Dashboard UUID'), confirm: B('Must be true') },
      ['dashboardId', 'confirm'],
    ),
    annotations: {
      openWorldHint: false,
      readOnlyHint: false,
      destructiveHint: true,
    },
  },
];
