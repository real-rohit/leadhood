# Task Engine on the mobile app

Owner: Ranveer · Written: 17 Oct 2026 · Builds on [task-engine-phase2-plan.md](task-engine-phase2-plan.md).

**Goal.** Factory workers and the PC use the Flutter app for their Task Engine work, so it can be tested at the live factory org.

Until now the Task Engine was web only (Phase 1 decision). Ranveer changed that on 17 Oct, for the doer and PC screens only:

- **In the app (native Flutter):** Mera kaam, the FMS step (form + proof), Not required, Help Slip, Mera scoreboard, PC follow-up, task drawer, Kaam do.
- **Web only:** Checklist Master, Rules setup, chain editor, go-live, Ek nazar, delegation register. These are owner setup screens.

## Facts checked in the code (17 Oct)

| Fact | Where | Effect |
|---|---|---|
| Every Task Engine bell already goes out as FCM push: `type = task_due`, `data.event = task_engine.*`, `data.taskId`, `payload = task_reminder\|<id>` | notifications.service.ts `createNotification` | No backend change. The app reads `event` and opens Mera kaam instead of the Tasks tab. Old builds keep today's behaviour |
| `allowedNavSections` already has `my-work`, and the app already enforces nav sections (`User.canOpenAppPath`) | nav-sections.ts, models.dart | **Worker mode** = nav-restricted, has `my-work`, has neither `inbox` nor `calls` |
| Agents go through the device-health gate and call-recording sync (`needsDeviceHealthGate`, `callSyncEnabled`, `requestAllCore` asks phone / call-log permissions) | models.dart, main.dart, login_screen.dart | Worker mode skips all three. Notifications permission is still asked |
| The app's `OpsDynamicForm` is a smaller port of the web form: it has groups, `repeatFromField` repeats, lookups, files, show-if. It has **no** formula, phone, subform, manual repeats or camera-only | ops_dynamic_form.dart vs OpsDynamicForm.tsx | M2 adds what step forms need. Any field the app can't render shows **"Browser mein bharo"** (opens the web task), so no worker is stuck |
| Socket already emits `task:updated` and the app has `SocketService.onTaskUpdated` | socket_service.dart | Mera kaam refreshes live |
| Web Task Engine text (English / Hinglish / Hindi) is one file, `frontend/src/i18n/task-engine/messages.ts` | — | `scripts/export-te-messages.mjs` writes `mobile/assets/task_engine/messages.json`. Same words on web, app and WhatsApp. Re-run after changing messages.ts |
| The app talks to `https://api.ventaiq.in/api` | api_service.dart | Testing on live needs the Phase 2 backend on prod first (runbook §4b of the Phase 2 plan) |

## Slices

| # | What | Status |
|---|---|---|
| M1 | Models, API client, i18n JSON + `t()`, worker mode (landing, no health gate / call sync), drawer entry, push tap → Mera kaam, **Mera kaam** screen (cards, Done with photo / number, NR decide, help slips for me) | Built 17 Oct |
| M2 | **FMS step screen**: block info, kitting, step form with prefill + draft, next-step line, Not required, reassign (manager). Form parity (phone, formula, manual repeat, camera-only) + browser fallback. Block journey | Built 17 Oct |
| M3 | Help Slip form (3 solutions, category, send to), My slips tab, **Mera scoreboard** + Monday commitment | Built 17 Oct |
| M4 | PC: **Follow-up** (counts, stage strip, overdue with Call / Nayi date, delegation sheet, slips, NR), task drawer (history, new date, give to, remind, cancel), Remind everyone, **Kaam do** | Built 17 Oct |
| M5 | Prod deploy checklist (Phase 2 §4b) + app version bump + release build | Checklist + APK ready; prod steps wait for Ranveer |

## Rules

- Same endpoints and permissions as the web. No new backend routes unless a slice needs one.
- No VentaIQ AI calls (memory rule). Kaam do stays manual rows.
- Nothing marble-specific in code: the chain's `subjectLabel` names the item.
- Every prod step (row count, backup, premigrate, deploy) needs Ranveer's yes with the exact command shown first.

## M5 — Go-live checklist (live factory test)

The app talks only to prod (`api.ventaiq.in`). Every Task Engine screen in the app needs the Phase 2 backend on prod. That backend is already on `master`. **This branch changes no backend code.** So "deploy" means deploying master's backend once, by the Phase 2 runbook (§4b of [task-engine-phase2-plan.md](task-engine-phase2-plan.md)). Every step needs Ranveer's yes.

**Step 0 — read-only checks on prod** (SSH tunnel to `localhost:5434`; the agent's attempt to open it was blocked, so Ranveer runs these or opens the tunnel):

```sql
SELECT max(created_at) FROM drizzle.__drizzle_migrations;   -- A
SELECT count(*) FROM tasks;                                  -- B
SELECT column_name FROM information_schema.columns
 WHERE table_name = 'tasks' AND column_name = 'work_kind';   -- C
SELECT count(*) FROM ops_form_submissions;                   -- D
```

| A | C | Means | Next |
|---|---|---|---|
| < 1791122400039 | no row | Phase 2 not on prod | Steps 1–4 below |
| ≥ 1791122400043 | `work_kind` | Phase 2 already on prod | Only check the app (step 5) |
| ≥ 1791122400039 but no `work_kind` | — | Someone stamped `Date.now()` (`migrate-lf`); boot would skip ours | **Stop**, fix the journal first |

B sizes the 0158 lock: about 1 s per 100k rows, ×2–3 on prod disk. D sizes master's **0163** (plain `CREATE INDEX` on `ops_form_submissions`, blocks writes while it builds) and **0164** (an `UPDATE` backfill on the same table). Those two are other people's migrations, and they ride along in the same boot.

1. **Backup**: `pg_dump -Fc` (or the provider snapshot), then confirm it finished.
2. **Pre-migrate** in a quiet window: `psql "$PROD_URL" -v ON_ERROR_STOP=1 -f docs/task-engine-phase2-premigrate.sql`. The last query must return 0 invalid indexes.
3. **Deploy master** with `PGOPTIONS='-c lock_timeout=5s'` on the migrator connection. Expected log: 0158 … 0169 OK.
4. **Check**: `SELECT work_kind, count(*) FROM tasks GROUP BY 1;` and that the API boots.
5. **App**: publish the APK (below) in Super Admin → Mobile app. Phones update themselves. New phones install the APK once.

**Live test at the factory (after step 5)**

- The chain is still **OFF** on live (Phase 1 note, template c08be684). Go-live with `staleDays 60` would open **171 Gantry tasks for Ganesh at once**. That needs Ankit sir's review first. Start with **2–3 workers**, a smaller `staleDays`, or a delegation / checklist test.
- **Workers**: Team page → allowed sections = **Mera kaam only** (no Inbox, no Calls). That turns on worker mode: they land on Mera kaam, with no call-recording permission prompts and no health gate.
- **PC** (Saurabh): `admin`, or the workers report to him. In the app he gets Follow-up + Kaam do from the Mera kaam toolbar.
- Check on one phone: login → Mera kaam; a delegation with photo proof (camera opens); an FMS step form submit → the next step appears for the next person; Not required → the PC sees it and approves; Help Slip → the solver answers; push tap → opens the task.
- If a step form has a field the app can't fill (subform, unknown type), the app shows **"Browser mein kholo"**. The worker logs in on ventaiq.in once. Note which forms do this; those are the next app work.

**Not done (needs a decision or a key):**
- WhatsApp links (`ventaiq.in/dashboard/my-work?task=…`) open the browser, not the app. App Links need `assetlinks.json` with the **Play app-signing SHA-256** (not the upload key's).
- Shorebird is not installed on this Mac, so this build is plain `flutter build apk`. It installs over Shorebird builds (same key), but carries no OTA patch channel until the next `shorebird release`.

## Progress log

- **17 Oct.** M1–M4 built and committed on `wip/task-engine-s1` (739bb836), then origin/master merged (19d8ce7e). Master's design tokens were applied to the new screens: `check-mobile-colors` is clean. Tests: 22 new (models, worker mode, form repeat, Mera kaam / step / slip / score / PC screens at 360 px), full suite 166/166, analyzer 0 errors / 0 warnings. Version 1.0.0+39. The prod read-only checks (step 0) are not run: the tunnel was blocked for the agent.
- Found while building: in the app's Ops form, several sets in one tap kept only the last one (the lookup fill-map was broken). Fixed, with a test. The kitting checklist hid its tap ripple (fixed). Follow-up counters overflowed at 360 px (fixed).
- Security: `scripts/ops/sync_db.sh` has the prod server's root password and the prod DB password in plain text, committed to git. Rotate both and move them out of the repo.
- **17 Oct, evening.** Step 0 run on prod (read-only, Ranveer's tunnel): A = 1791122400050 (0169), `work_kind` present, Phase 2 tables present, chain "Production" **active**, tasks by kind: fms 266, delegation 54, checklist 19, help_slip 1. **No deploy needed.** The APK (1.0.0+39, upload key SHA-1 1C:F7:C8…, 80.5 MB) was built and handed over for a sideload test. Nothing went to the Play Store.
