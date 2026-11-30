# Colony MVP: build status

Spec: VentaIQ Colony MVP PRD v2 (Harshit, 5 Nov 2026). This file tracks what is built.

## Week 0: workspace type, module switches, Super Admin MCP (built 5 Nov)

### Workspace type + areas
- `organizations.settings.workspaceType`: `business` (default, unset) or `colony`.
- Registry `backend/src/modules/admin/org-modules.registry.ts` has 20 new **areas** (group `Areas`):
  leads, salesAi, followups, broadcast, enquiries, escalations, routing, metaAds, products, catalogs,
  photoGallery, marketing, social, website, vendorsSourcing, proformas, packingLists, calls, indiamart,
  fms (production planning: plan board, stock, purchase orders; forms, chains and tasks stay on).
  Default on for business, off for colony. New module `colony` (off for business, on for colony).
- Each area lists its nav sections, API path prefixes, MCP tool pattern and data tables in the registry.
- Shared basics with no switch: inbox, WhatsApp numbers and groups, tasks, forms and chains,
  approvals, notifications, documents, custom dashboards, knowledge sources, team, settings, customers.

### "Off" is really off
- API: `OrgModuleRouteInterceptor` (global) answers 403 `module_off` for an off area's paths.
- Web and phone: the profile's `allowedNavSections` loses the off areas' sections (both clients read
  it); `orgModules` in the profile drives broadcast, proformas and production links in the sidebar.
- MCP: off areas' tools leave `tools/list` and a call is refused with a clear message.
- AI and jobs: no sales AI turn (`salesAi`), no lead auto-create (`leads`), follow-ups, broadcast,
  IndiaMART pulls and Meta Ads sync skip the org. Social, website, HeyGen and other jobs only run for
  connections a colony org does not have.
- Org settings are cached 30 s per process (`shared/utils/org-modules-gate.util.ts`).

### Switches page
- Admin → Organization → Modules: workspace type (Business / Colony), all areas with record counts and
  a warning before turning off an area that has data. Owners see the off areas read-only in
  Settings → Organization → Modules.
- Admin → Onboard tenant: workspace type select.
- HTTP: `PATCH /admin/organizations/:id/workspace-type`, `GET|PATCH /admin/organizations/:id/modules`.

### Super Admin MCP
- A Super Admin's personal connection with "All organizations" on reaches every live org and acts as
  owner where not a member. `list_organizations` shows workspace type, plan and `viaSuperAdmin`.
- Server kill-switch `MCP_SUPER_ADMIN_REACH` (unset = on).
- Platform tools (Super Admin only, hidden for others): `create_organization` (with workspaceType),
  `get_org_modules`, `update_org_modules`, `set_workspace_type`. Member tools
  (`invite_team_member`, `change_member_role`…) work in any org through reach.
- Every call through reach is in the target org's MCP log with `_via: super_admin_mcp`.
- Admin → MCP page: MCP URL, orgs reached, tool count, Super Admin connections, activity log.

### Checked locally (5 Nov)
- Colony org: `/leads` and `/v1/broadcasts` 403, `/customers` and `/tasks` 200, sales sections gone
  from the profile nav; business org unchanged (nav null, no off areas).
- MCP: Super Admin key lists both local orgs, `list_tasks` works in a non-member org, calls logged
  with the Super Admin marker, `set_workspace_type` → colony, `create_lead` refused, `list_tasks` works.
- Web pages not clicked through (typecheck + lint only).

### Left for later weeks
- Connect / assign a WhatsApp number over MCP (needs QR scan) → week 1 with the colony number setup.
- Colony setup tools (`import_colony_units`, `upsert_colony_contacts`, `set_bill_heads`,
  `set_complaint_handlers`, `set_colony_settings`) → week 1.
- Colony AI persona + bot toolset → week 2 (needs owner OK: uses AI tokens).

## Open questions (PRD section 14)
1. Pilot colony: name, flats, secretary / treasurer / collector?
2. Resident phone to vendor before or after accept?
3. Response time per category?
4. Expense approval limit and approver(s)?
5. Residents see defaulter count or nothing?
6. Pilot pricing?
7. Which modules may a colony turn back on?
8. Super Admin reach for every Super Admin or named ones? (built: every Super Admin, env kill-switch)
