# Super Admin control map

What the VentaIQ Super Admin (platform owner) can reach, what every organization can configure, and
how Platform Control ties the two together. Audit date: 2026-11-17 (branch `claude/superadmin-control`).

## 1. What the Super Admin could already do

| Capability | Where |
|---|---|
| Super Admin flag on the user (`users.is_super_admin`) or a timed PIN / OTP elevation (Super Admin gate) | `shared/auth/strategies/jwt.strategy.ts`, `modules/super-admin-gate/*` |
| Bypass every permission check | `core/auth/rbac/permissions.guard.ts` (`isSuperAdmin` → allow) |
| **View tenant** on the web: pick any org in the admin console, the JWT strategy treats the Super Admin as that org's owner when not a member | `app/admin/components/OrgActionsMenu.tsx`, `jwt.strategy.ts` (`role = 'owner'`) |
| Admin console (`/admin`): organizations, people, onboard, plans, website proof, AI platform, refunds, mobile app, sales funnel, gate, MCP, HSN, email, mail | `frontend/src/app/admin/*`, `backend/src/modules/admin/admin.controller.ts` (`SuperAdminGuard`) |
| Tenants usage page | `frontend/src/app/dashboard/tenants/*`, `modules/ai/ai-tenants-usage.controller.ts` |
| **MCP Super Admin reach**: an all-organizations connection of a Super Admin lists every live org; `organization` on any tool call acts there as owner (`viaSuperAdmin`) | `modules/mcp/mcp-auth.service.ts` (`accessibleOrganizations`, `actorForOrganization`), `mcp-protocol.service.ts` |
| Platform MCP tools (`list_tenants`, `create_organization`, module switches, credits, plans, `get/update_ai_platform_settings`, `copy_ai_settings_to_platform`, mobile app policy) | `modules/mcp/mcp-platform.*`, `MCP_PLATFORM_TOOLS` (hidden unless `actor.superAdmin`) |
| MCP audit: every tool call in the target org's `mcp_audit_logs`, Super Admin calls tagged `_via: super_admin_mcp` | `mcp-executor.service.ts` `auditArgs` |

Gaps found: no template that spans organizations (every preset is a code constant or copies inside
one org; see §3), no log of Super Admin web changes inside a tenant, nothing the tenant owner could
read about what VentaIQ did in their org, no banner while a Super Admin works inside a tenant, and
no Desktop for the Super Admin.

## 2. Per-organization configuration areas

Schema paths under `backend/src/core/database/schema/`. "Row" = one row per item scoped by
`organization_id`; "blob" = a key inside `organizations.settings`.

| Area | Storage | MCP tools | Template area key |
|---|---|---|---|
| AI employees | `ai_employees` (row: name, title, avatar `{icon,color}`, job = role + rules + personality, duties = schedule, tools/pack, budget, preset) | `list/get/create/update/delete_ai_employee(s)` | `ai_employee` |
| AI behaviour rules | `ai_behavior_rules` (row) | `list/create/update/delete_ai_behavior_rule(s)` | `ai_behavior_rule` |
| Follow-up rules | `followup_rules` (row) + blob `aiSettings.followupPolicy` | `list/create/update/delete_followup_rule(s)` | `followup_rule` |
| Routing rules | `lead_routing_rules` (row, ordered) | `list/get/create/update/delete/reorder_routing_rule(s)` | `routing_rule` |
| Lead stages | `lead_stages` (row) | `list/create/update/delete/reorder_lead_stage(s)` | `lead_stage` |
| Stage progression rules | `stage_progression_rules` (row) | `list/create/update/disable_…` | `stage_progression_rule` |
| Lead fields | blob `leadFields` | `get/update_lead_fields` | `lead_fields` |
| Custom intents | `custom_intents` (row) | `list/create/update/delete_custom_intent(s)` | `custom_intent` |
| Pricing rules | `pricing_rules` (row) | `list/create/update/delete_pricing_rule(s)` | `pricing_rule` |
| Escalation rules | `escalation_rules` (row) | `list/create/update/delete_escalation_rule(s)` | `escalation_rule` |
| Negotiation authority | `negotiation_rules` | `get/update_negotiation_authority` | `negotiation_authority` |
| Customer types | `nurture_segments` + `segment_playbooks` | `list/create/update_customer_type(s)` | `customer_type` |
| Engagement statuses | `nurture_engagement_statuses` | `list/create/update/delete_engagement_status(es)` | `engagement_status` |
| Nurture intents / playbooks / channels | `nurture_intents`, `nurture_playbooks`, `nurture_channel_settings` | `…_nurture_intent(s)`, `…_nurture_playbook(s)`, `get/update_nurture_channel_settings` | `nurture_intent`, `nurture_playbook`, `nurture_channel_settings` |
| Email templates / settings | `email_templates`, `email_marketing_settings` | `list/get/create/update_email_template(s)`, `get/update_email_marketing_settings` | `email_template`, `email_marketing_settings` |
| WhatsApp templates | `whatsapp_templates` (per number, Meta approval) | `…_whatsapp_template(s)` | not templated (needs Meta approval per number) |
| WhatsApp send safety | blob `whatsappSendSafety` | `get/update_whatsapp_send_safety` | `whatsapp_send_safety` |
| WhatsApp follow-up settings | columns on `whatsapp_instances` (per number) | `update_whatsapp_followup_settings` | not templated (per number) |
| Ops forms | `ops_forms` | `list/get/create/update_ops_form(s)` | `ops_form` |
| Chains / FMS | `process_templates`, `checklist_templates` | `create/update/copy_chain`, `apply_flow_blueprint` | later (blueprints already copy across orgs) |
| Custom dashboards | `custom_dashboards` (+ versions) | `list/get/create/update_custom_dashboard(s)` | `custom_dashboard` |
| Dashboard desks | blob + membership settings | `list/save/delete/assign_dashboard_desk(s)` | later |
| Member templates | `member_config_templates` (linked per member, in-org) | `list/save/apply/detach_member_template(s)` | `member_template` |
| Product field / discovery / sharing / media settings | blobs `productFields`, `productDiscovery`, `productSharing`, … | `get/update_product_*_settings` | `product_field_settings`, `product_discovery_settings`, `product_sharing_settings`, `product_media_settings` |
| Document settings / templates | `org_document_settings`, `document_templates` | `get/update_document_settings`, `…_document_template(s)` | `document_settings`, `document_template` |
| Task categories | blob `taskCategoryCatalog` | `list/update_task_categories` | later (list shape differs from update) |
| AI model settings | blob `aiSettings` (holds API keys) | `get/update_ai_model_settings` | never templated (secrets); platform keys via `update_ai_platform_settings` |
| AI orchestration settings | blob `aiSettings` | `get/update_ai_orchestration_settings` | `ai_orchestration_settings` |
| Memory settings | blob `memory` | `get/update_memory_settings` | `memory_settings` |
| AI send guard, buylead, vendor, lead form, follow-up campaign, AI tune-up settings | blobs / one row per org | `get/update_*_settings` | one area each (see `template-areas.ts`) |
| Battlecards, marketing offers | rows | `list/create/update_*` | `battlecard` |

## 3. Presets that already existed (all in-org or code constants)

`list_ai_employee_presets` + hire templates (code), chain starters (`STARTER_TEMPLATES`, one starter),
`import_nurture_starter` (two code starters), `seed_custom_intents` / `seed_stage_progression_rules`
/ `DEFAULT_PIPELINE_STAGES` / `presetDesks` (code), member templates (linked + overrides, but one org
only), `copy_ai_settings_to_platform` (AI keys and models only). `get_resolved_settings` is a
read-only org → group → chain settings ladder.

## 4. What Platform Control adds

- **One template mechanism for every area** (`backend/src/modules/platform-control/`):
  `platform_templates` → `platform_template_versions` → `platform_template_assignments`
  (migration `0395_platform_templates`). An area is declared once in `template-areas.ts` by its MCP
  tools (create / update / read). The fields a template may hold, the id argument and the confirm
  flag come from those tools' input schemas, and applying a template **calls the area's own MCP
  tools in the target org** as the Super Admin. So every area keeps its own validation and rules,
  and adding an area is one line.
- Push to one, many or all tenants, `copy` (tenant owns it) or `linked` (follows new versions;
  fields the tenant changed are detected and kept, listed as overrides). Preview shows per tenant
  create vs update and the fields that would change. Versions, roll back (point the template at an
  older version and re-sync linked tenants), detach, and who-uses-which-version.
- **Act inside any org**: MCP reach existed; now every Super Admin write in a tenant — web (Open as
  this org), MCP and template pushes — is written to `platform_access_log`, which the org's owner and
  admins read in Settings → VentaIQ access (and via `get_platform_access_log`).
- **UI**: `/admin/platform` (Platform Control: tenants with health, template library per area, push
  with preview, audit log), a banner while a Super Admin works inside a tenant, and Platform Control
  as a Desktop app with its own dock and platform-number widgets.
