# Make existing custom dashboards live (SDK v2 upgrade job)

Rewrites saved custom dashboards to the bridge SDK v2 (`docs/dashboards/bridge-sdk.md`) with the
same runtime guide the dashboard-building AI gets (`CUSTOM_DASHBOARD_RUNTIME_GUIDE`):

- every data view loads through `ventaiq.live([...entities], load)` instead of a timer, with a "Live" dot;
- lists of records the viewer works on (leads, tasks, follow-ups, form entries, customers…) get
  edit in place, quick add and inline status **where they fit**, saved with `ventaiq.mutate`
  (optimistic + Undo);
- report dashboards (summaries, analytics, stock overviews) stay read-only and only become live;
- look, layout, title, icon, data and filters stay; nothing new is added.

Code: `backend/src/modules/custom-dashboards/dashboard-live-upgrade.util.ts` (rules and checks),
`backend/src/modules/mcp/mcp-dashboard-live-upgrade.service.ts` (the job),
`mcp-dashboard-live-upgrade.controller.ts` (endpoint), MCP tool `upgrade_custom_dashboards_live`.
Tests: `mcp-dashboard-live-upgrade.spec.ts` with fixtures in
`backend/src/modules/custom-dashboards/__fixtures__/live-upgrade/` (Leads by city, Daily dispatch,
Stock report) and the Playwright check `frontend/tests/desktop-os/live-dashboard.spec.ts`.

## Safety

- Before a rewrite the current HTML is a saved version (it normally already is; it is added when
  missing). The rewrite is saved as the next version with the note
  "Made live: realtime updates and in-place editing (SDK v2)", so
  `restore_custom_dashboard_version { dashboardId, version: <versionBefore> }` (or Restore in the
  dashboard's version list) rolls one back.
- A rewrite is saved only if: it is a full page; every inline script parses; it names no tool that
  does not exist; every tool the old page read is still read; it uses `live` / `subscribe`; the
  `<title>` is the same; a report gained no write. Anything else is **skipped and listed** with
  the problems (and logged as a warning); the dashboard is not touched.
- A page edited while it was being upgraded is left alone (optimistic version check).
- Upgraded pages carry `<meta name="ventaiq-sdk" content="2">` and are skipped on later runs
  (`force: true` rewrites them again). Pages over 150 KB and pages with no VentaIQ data are skipped.
- One job at a time (Redis lock `jobs:dashboard-live-upgrade:lock`, 2 h). AI calls at once:
  `concurrency` (default 2, max 5). The AI is the org's own text model; the cost is billed to that
  org's AI credits like any AI call (an org with no credits fails that dashboard, which is listed).

## Run it (after the deploy; Super Admin)

Use the MCP tool from a Super Admin connection (gate unlocked), or the API with a Super Admin
login token. Always in this order:

1. **Dry-run, one org** — counts, kind per dashboard, estimated cost; nothing changes, no AI call:
   - MCP: `upgrade_custom_dashboards_live { mode: "dry_run", organizationId: "<org id>", limit: 50 }`
   - API: `POST /api/admin/custom-dashboards/live-upgrade/dry-run`
     body `{ "organizationId": "<org id>", "limit": 50 }`
2. **Run a small batch in that org** and check the dashboards in the app (web and phone):
   - MCP: `upgrade_custom_dashboards_live { mode: "run", organizationId: "<org id>", limit: 3, concurrency: 1, confirm: true }`
   - API: `POST /api/admin/custom-dashboards/live-upgrade/run` body
     `{ "organizationId": "<org id>", "limit": 3, "concurrency": 1 }` → `{ jobId, dashboards }`
3. **Watch it**: `upgrade_custom_dashboards_live { mode: "status", jobId }` or
   `GET /api/admin/custom-dashboards/live-upgrade/<jobId>` until `state: "done"`. Each item has
   `status` (upgraded / skipped / failed), `reason`, `problems`, `diff`, `costUsd`,
   `versionBefore` / `versionAfter`.
4. **The rest of that org**, then **dry-run all orgs** (`{ "limit": 500 }`, no organizationId),
   then **run all** (`{ "limit": 500, "concurrency": 2 }`). Re-running is safe: upgraded pages are
   skipped, so repeat until `would_upgrade` is 0 in a dry-run. Failed ones stay as they were; look
   at their `problems`, fix by hand or run them again with `dashboardIds: [...]`.

Roll back one: `restore_custom_dashboard_version { dashboardId, version: <versionBefore> }`.
Job state lives in the API process: after a restart `status` answers 404; just dry-run again.
If the API restarted mid-run and a new run says "already running", the lock clears within 2 h
(or delete `jobs:dashboard-live-upgrade:lock` in Redis).
