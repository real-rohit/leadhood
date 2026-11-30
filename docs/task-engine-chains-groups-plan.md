# Task Engine — many chains + owner groups

Owner: Ranveer · Written: 17 Oct 2026 · Builds on [task-engine-plan.md](task-engine-plan.md) and [task-engine-phase2-plan.md](task-engine-phase2-plan.md).

**Ask (Ranveer, 17 Oct):** an owner should make as many chains as they want, for example one chain of 10 forms for the factory and another of 5 forms for a different process. Owners differ, so grouping must be **fully dynamic**. There is no fixed "department" list. The owner names groups however they like: department, plant, branch, product line, customer, or anything else.

---

## 1. What the code does today (verified 17 Oct)

| Fact | Where | Effect |
|---|---|---|
| The engine already loops over **every** active FMS chain on each form submit. Instances are scoped by `template_id` | `task-engine.service.ts` `processSubmission`, `activeTemplates` | Running many chains needs **no engine change** |
| There is no "create chain" API. Only `seed-production` exists, and it refuses when a Production chain already exists | `task-engine-templates.service.ts` | Need `POST /task-engine/templates` |
| The production board picks the first FMS chain (`.limit(1)`) | `task-engine-board.service.ts` `board()` | Board needs a chain picker |
| Settings → Chain and Go-live use `templates[0]` | `ChainEditor.tsx`, `GoLivePanel.tsx` | Need a chain picker plus a "New chain" button |
| MCP silently falls back to the first chain when `templateId` is missing | `mcp-task-engine.executor.ts` `templateId()` | Once there are 2+ chains, a missing `templateId` must be an error that lists the chains |
| Checklists have a free-text `department` | `checklist_templates.department` | Kept as is (it shows on the worker card). Groups are added next to it |

## 2. Design

### 2.1 Many chains

- `POST /task-engine/templates {name, subjectLabel?, startFormId?, groupIds?}` creates an **empty chain, switched off**. The owner adds steps with the existing step editor.
- `DELETE /task-engine/templates/:id` soft-deletes a chain. It is refused while the chain is **on** or still has **running items**, so no open task is orphaned. To remove a chain: switch it off, let the items finish (or stop them), then delete.
- One form may sit in two chains. The engine handles each chain separately. The same **start form** in two active chains starts an item in both. That is allowed, but MCP shows it as a warning.
- Board: `GET /task-engine/board?templateId=` uses the given chain, else the first. The response also carries `chains[]` for the picker.

### 2.2 Owner groups

New table `work_groups`:

| column | type | note |
|---|---|---|
| id | uuid | |
| organization_id | uuid | cascade |
| name | varchar(80) | owner's words, never translated |
| color | varchar(16) null | Mantine colour name |
| parent_id | uuid null | sub-group (e.g. Factory → Cutting); one level is enough for the UI, the API allows any depth |
| sort_order | int | |
| created_at / updated_at / deleted_at | timestamptz | soft delete |

`group_ids jsonb default '[]'` is added on `process_templates` and `checklist_templates`. One item can be in **several groups** (e.g. "Plant 2" and "Export"), which fits owners who think by department, by place or by customer.

Rules:

- A name must be unique among siblings (case-insensitive).
- Deleting a group removes its id from every chain and checklist. Its sub-groups move up to its parent. No work is deleted.
- A parent cannot be the group itself or one of its own children (no cycles).
- Every group id sent on a chain or checklist must belong to the org.

API: `GET/POST /task-engine/groups`, `PATCH/DELETE /task-engine/groups/:id`. Read needs `view_operations`, write needs `manage_operations`.

### 2.3 Screens (web)

- **Settings → Chains**: a picker of all chains (with group badges), a **New chain** button, chain groups in the chain header, and **Delete chain**.
- **Settings → Groups** (new tab): add, rename, colour, parent, delete.
- **Go-live**: picks the chain.
- **Production board**: a chain picker, kept in `?chain=` in the URL.
- **Checklist Master**: groups in the add/edit form, plus a group filter.
- **Mera kaam**: a group filter (shown only when the org has groups). Each work card carries the `groupIds` of its chain or checklist.

Mobile: worker screens are unchanged (cards still come from `my-work`). A group filter in the app comes later.

### 2.4 MCP (main USP)

- New: `create_chain`, `delete_chain`, `list_work_groups`, `save_work_group`, `delete_work_group`.
- `update_chain` and `save_checklist` take `groupIds`. `get_production_board` takes `templateId`.
- `get_task_engine_setup` returns `groups` and each chain's `groupIds`, plus the shared-start-form warning.
- With 2+ chains, any tool without `templateId` is refused with the list of chains.

No AI tokens are spent anywhere: all of this is plain CRUD and filters.

## 3. Slices

| # | Slice | Contents |
|---|---|---|
| C1 | Many chains (backend + MCP) | create / delete chain, board `templateId`, MCP `create_chain` / `delete_chain`, MCP no-silent-default |
| C2 | Groups (backend + MCP) | migration `0171_work_groups`, groups service + API, `groupIds` on chains and checklists, MCP group tools |
| C3 | Web screens | chain picker + New chain + delete, Groups tab, Go-live picker, board picker, checklist groups |
| C4 | Filters | `groupIds` on Mera kaam cards, group filter on Mera kaam and Checklist Master |

## 4. Migration

`0171_work_groups.sql`: additive only (one new table, two `ADD COLUMN IF NOT EXISTS ... DEFAULT '[]'`). The journal `when` is master's last + 1 ms. Safe at boot: the new columns have a constant default, so there is no table rewrite on Postgres 11+.

## 5. Verification

- `npx tsc --noEmit` for backend and frontend, plus jest for the new util (group tree / cycle check).
- Manual: create a 2nd chain, add 2 steps, switch it on, submit its start form, and check that its task shows in Mera kaam and on the board under that chain only.
- MCP: `get_task_engine_setup` shows both chains; `update_chain` without `templateId` is refused.

## 6. Progress log

- 17 Oct: plan written. C1–C4 built on `wip/task-engine-s1` (not committed yet).
  - Backend: `task-engine-groups.service.ts`, `utils/groups.util.ts` (+ spec), create/delete chain, `unlinkedForms` on chain reads, board `templateId`, `groupIds` + `chainName` on Mera kaam cards, migration `0171_work_groups`.
  - MCP: `create_chain`, `delete_chain`, `list_work_groups`, `save_work_group`, `delete_work_group`; `groupIds` / `itemNumberField` on `update_chain`; `groupIds` on `save_checklist`; no silent default chain once there are 2+ chains.
  - Web: chain picker + New chain + delete + item-number question + groups in Settings → Chain; new Settings → Groups tab; chain picker on Go-live and the board (`?chain=`); groups on Checklist Master; group filter on Mera kaam, and the chain name on step cards when a person works in 2+ chains.
  - Checked: backend + frontend `tsc`, jest (task-engine + MCP, 190 tests), eslint (only issues that were already there remain). Migration 0170 applied on the local DB. The Phase 1/2 smoke (`scripts/smoke-task-engine.ts`) passes 289/289. The new smoke `scripts/smoke-task-engine-chains.ts` (two chains side by side, groups, board, delete rules, MCP) passes 39/39.
  - **Not yet checked:** a click-through of the new screens in the browser.
- Also added: checklist-only orgs now count as "active" for the "Mera kaam" menu (`status()`).
