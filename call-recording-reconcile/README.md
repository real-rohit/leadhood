> **Build 28 field follow-up (9 Oct 2026):** build 27 diagnostics confirmed outgoing 17:38:22 (11s) uploaded and incoming 17:38:46 (13s) pending. Samsung filename `173850` was eligible for both starts under the 30-second clock rule; the incoming file also appeared through primary-storage aliases. Native scans, Dart scans, matching and manual recovery now deduplicate physical paths; claimed files remain claimed across `/sdcard` and `/storage/emulated/0`. An independent filename clock inside exactly one call interval resolves successive-call ambiguity; real overlapping intervals remain unresolved. Lead profiles/contact profiles/audio-only Calls views use the phone journal immediately, with upload states and manual selection; saved recordings remain accessible. Backend feed accepts validated lead/conversation filters within the existing organization/agent/team scope. No DB migration or version-gate change is required.

# Call recording: call-log reconcile (branch `feat/call-recording-reconcile`)

Handover for the developer (or AI agent) who builds, tests and ships this branch.
Read top to bottom once; sections 7–9 are the checklist.

> **Status (9 Oct 2026, build 27 pilot):** build 26 field testing exposed false timestamp flags, live/native count duplicates, and a native-only refresh list overwriting uploaded/CRM status. Build 27 keeps rapid sequential calls, detects actual overlapping-call dumps, reevaluates old server flags, and counts native rows merged into live fingerprints once.
> Calls refresh preserves visible rows, merges durable upload acknowledgements, sorts newest first, and polls every loaded page. Upload acknowledgement is the success boundary: notification/local-bookkeeping errors cannot downgrade the stored audio. Runtime diagnostics now include call_feed, call_feed_error, journal_refresh_error, upload_complete, upload_error, upload_bookkeeping_error.
> Widget regressions cover pending API refresh with a journal event and polling after loading page 2. Additional regressions cover repeated native refresh, durable success with stale errors, rapid sequential/missed calls, and physical-call SQL against a transaction-scoped temporary table.
> Live backend verification: commit `e89cd4b31` deployed; Harshit’s four 16:15–16:17 calls are visible with CRM/found and correct note IDs. The deployed physical-call SQL regression passes. 97 mobile tests (excluding the stale starter widget test), 77 focused backend tests, TypeScript and changed Dart analyzer pass.
> Existing accepted builds remain accepted. Physical phone smoke testing remains required before broad rollout.




---

## 1. TL;DR

| | Old (master) | New (this branch) |
|---|---|---|
| Starting point | Recording **file** appears → find which call it belongs to | Phone **CallLog** call → find its recording file |
| Trigger | Live events: FileObserver, 3 post-call scans (12s/28s/45s), 3-min Dart timer | State reconcile: app open/resume, 3-min timer, 75s + 3min after hangup, **Android WorkManager** (app closed / after reboot) |
| Memory of progress | None — every scan re-looks at "last 45 min" | Local table `call_log_sync`: each call is `pending → queued → matched \| not_found` + a cursor |
| Matching code paths | 5+ places with different rules (lines 461/696/973/1186/2204 of the old service) + dial-session bind + filename/contact-name guesses | **One** place: `CallReconcilePlanner.plan()` → the existing scored matcher |
| Unmatched file | Guessed onto a lead (filename → dial → last call → contact name) or kept "unmatched" | Ignored. A file no call claims is never attached to anything |
| Stub (9–10s partial file) | Size polling + "replace stub when file grows" | Looks only 60s after hangup (file final) + **audio-length veto** |
| App killed | Calls in that window lost (45-min lookback, Dart timer dead) | Nothing lost — CallLog persists; WorkManager or next app open picks it up |
| Phone with no recording (recorder off / Google Dialer) | Silent | Reported as `not_found` → shows in Agent Reports |
| Heavy work on Android main thread | Yes → ANR "VentaIQ isn't responding" | No (ANR fix is already on master, commit `59d4803a`) |

Why: the old design depended on the app being alive at the exact moment a file
appeared, and every bug fix added another matching path. See section 2.

---

## 2. Background — why the old design kept breaking

Android 10+ does **not** let third-party apps record call audio. All CRM apps
(TeleCRM, Callyzer, …) rely on the **phone maker's built-in recorder** writing a
file to a folder, then pick that file up. That part is unchanged.

What was fragile in our implementation:

1. **Event-driven.** If the process was dead/busy when the file finalized
   (Tecno/Infinix/Vivo kill background apps aggressively), the event was gone.
2. **File-first matching with guessing fallbacks** → wrong-lead attachments
   ("yesterday's audio on today's call", mass-attach to one dialled lead).
3. **No durable per-call state** → no way to say "this call never got a
   recording" and no reliable retry.
4. **Folder walks on the Android main thread** → ANR on phones with thousands
   of old recordings (fixed separately on master, `59d4803a`).

Things no code can fix (keep in mind when judging test results):

- **Google Dialer phones** (Pixel, Motorola, Nokia, many new Xiaomi/Realme/
  OnePlus in India): Google stores recordings in its private storage. No app
  can read them → these calls will correctly end as `not_found`.
- Agent turned the phone's auto-recorder off → `not_found`.
- 100% recording on any phone needs cloud telephony / VoIP (separate project).

---

## 3. New architecture

```
                 ┌───────────── triggers ─────────────┐
 app start/resume · 3-min timer · 75s+3min after hangup · WorkManager (15 min, 90s after hangup)
                                   │
                                   ▼
                  CallRecordingAutoUploadService.reconcileCallLog()
                                   │
   1. queryCallLogPage(cursor − 10 min, until=now), oldest first, date + native ID
   2. persist each connected page → call_log_sync [INSERT OR IGNORE]
   3. _syncCallJournal(logs)                         (existing journal API)
   4. advance cursor only after persistence; repeat until empty
   5. pending rows → 120-row keyset pages; include competing context calls
   6. scanFolderPaged(earliest − 10s, latest hangup + 90s, withDuration: true)
   7. CallReconcilePlanner.plan(pending, files, claimedPaths, now)
        ├─ match    → _enqueueFile(path, phone = CallLog number, …)  (existing upload pipeline)
        │             → row status=queued, filePath=…; uploaded audio → matched
        ├─ wait     → attempts++
        └─ notFound → status=not_found
   8. _reportNotFoundCalls() → POST journal rows with recordingStatus:not_found
   9. rematchUnmatched / syncPendingNonCrmMetadata / processQueue (existing)
```

### Planner rules (`mobile/lib/core/utils/call_reconcile_plan.dart`)

| Constant | Value | Meaning |
|---|---|---|
| `settleMs` | 60 s | A call is only looked at 60 s after hangup (OEM file is final) |
| `giveUpAfterMs` + `minAttempts` | 6 h and 3 looks | → `not_found` |
| `hardGiveUpAfterMs` | 48 h | One empty look is enough (app was closed for days) |

- Only **connected** calls are tracked: CallLog type incoming/outgoing and
  duration ≥ 5 s (`CallLogEntry.isMatchable`).
- A file already claimed by another call or already in the upload queue is
  never reused (`DatabaseHelper.claimedRecordingPaths`).
- Files compatible with multiple calls are rejected as `ambiguous_call_log`,
  including unsettled calls and calls outside the current pending page. Scores
  or a preferred phone cannot override ambiguity. Unique files use the scored matcher
  (`CallLogRecordingMatcher.matchFilesToCallLog`): time window
  `[start − 5s, end + 90s]`, filename phone, filename timestamp, closest to
  hangup, size — **plus new audio length** (below).

### Audio-length check (`call_log_recording_match.dart`)

`scanFolderPaged(withDuration: true)` returns all bounded candidates in 200-file
transport pages from one native snapshot, with `durationMs` probed on every page
(native `MediaMetadataRetriever`, io thread). MediaStore filters the requested
window before reading results; its former 40-row cap does not apply here. Scan
errors propagate and do not count as an empty successful look.

- **Veto** (`audioLengthConflicts`): audio < 60% of talk time − 5 s (stub) or
  audio > talk time + 120 s (another call). Unknown length never vetoes.
- **Bonus** +200 000 when audio is within −10 s … +60 s of talk time (some
  OEMs record from dialling, so ringing is allowed on top).

### Background: WorkManager (`CallRecordingSyncWorker.kt`)

- Uses **androidx.work directly** (`work-runtime-ktx:2.10.1`), not the
  `workmanager` Flutter package. Reason: our plugins (`CallRecordingPlugin`,
  `MediaStoreSavePlugin`) are added manually in `MainActivity`, so a
  plugin-provided background engine would not have them and could not read
  the CallLog.
- Worker starts a **headless FlutterEngine**, adds our plugins with
  `CallRecordingPlugin(background = true)`, runs Dart entrypoint
  `callRecordingBackgroundMain` (in `lib/main.dart`), waits for
  `ventaiq/call_recording_bg` → `done(bool)`, destroys the engine. Timeout 8 min.
- `runInBackground()` reads `last_user_id`, `access_token`, `app_settings_v1`
  (folder, autoUpload) from SharedPreferences — no Riverpod — then runs
  `reconcileCallLog()`.
- **Skips when the app's own engine is alive** (`hasForegroundEngine()`), so
  the app and the worker never upload in parallel.
- A background plugin never sets `instance`, never starts the FGS/monitor,
  never takes the event sink.
- Work names: `call_recording_reconcile_periodic` (15 min, KEEP) and
  `call_recording_reconcile_after_call` (90 s after hangup, REPLACE).
  Both require network. Scheduled on `start`, on engine attach when enabled,
  and on every hangup; cancelled on `stop`.

### Native changes (`CallRecordingPlugin.kt`)

- **Removed** post-call folder scans (plugin + static/FGS path),
  `POST_CALL_SCAN_DELAYS_MS`, `collectAudioStatic`.
- **Removed** FileObserver and the durable event buffer. `watchedFolders`
  (nested OEM dirs) is kept only as extra roots for `scanFolder`.
- Dart ignores any `recording_file` / `post_call_scan` events still buffered
  by older builds.
- `scanFolder` accepts `withDuration`.
- Hangup schedules the after-call worker.

### Backend (`backend/`)

- Column `agent_phone_call_events.recording_status` varchar(16):
  `found | pending | not_found | null(old app)`. Migration
  `0139_add_call_recording_status.sql` (also back-fills `found` where
  `has_recording = true`).
- Accepted on `POST /agent-reports/phone-call-events/journal` and
  `POST /agent-reports/phone-call-events` (DTO `recordingStatus`).
- Upsert rule: an attached recording always wins
  (`has_recording` → `found`); otherwise newest non-null status.
  `copyRecordingOntoCallLog` also sets `found`.
- `summarizeJournal` returns `recordingFoundCount` /
  `recordingNotFoundCount` (total + per agent) → agent activity API.

### Frontend (`frontend/`)

- Agent Reports → "Call log gap" card: **Recording on phone** vs **No
  recording on phone**, plus the agents with the most missing recordings
  (`RecordingOnPhone` in `ActivityInsights.tsx`).

### Remote diagnostics (debug without the agent's phone)

When a reconcile run leaves a due call unmatched, an upload is skipped, or
the folder scan returns nothing, the app sends one report (max every 10 min):
`POST /agent-health/diagnostics` `{kind: 'reconcile', appBuild, deviceLabel, payload}`.

- Payload (`CallReconcileDiagnostics.build`): folder, scan window, files
  returned (newest 12 with mtime, size, audio length, phone/time parsed from
  the name), and per due call: last-4 digits, start, talk time, attempts,
  action, the file picked + enqueue result, and every nearby file (±30 min)
  with **why it was rejected** (`before/after_call_window`,
  `filename_phone_conflict`, `filename_time_conflict`, `audio_length_conflict`,
  `claimed_by_other_call_or_queue`, or `ok score=…`).
- Enqueue result: `queued_pending`, `queued_unmatched`,
  `skip_file_not_readable_or_growing`, `already_queued_same_path:<status>`,
  `skip_already_queued_fingerprint`, `error: …`.
- Phone numbers are masked to the last 4 digits (also inside file names).
- Backend: table `mobile_diagnostics` (migration 0139, 14-day retention),
  `GET /agent-health/diagnostics?agentId=&kind=&limit=` (owner/admin/manager),
  MCP tool `get_mobile_diagnostics`.
- Needs the backend deployed; an old backend returns 404 and the app ignores it.

### Google Phone (Google Dialer) check

Phones whose default dialer is `com.google.android.dialer` can never give us a
recording (Google keeps them private). The app now detects this:

- Native `getDefaultDialer` (`TelecomManager.getDefaultDialerPackage()`, no
  permission) + `openDefaultAppsSettings`.
- Health gate: new check `recordingSupported` — **non-blocking**
  (`DeviceHealthCheck.blocking = false`). It never locks the app. If it
  fails, the gate stops once with a warning and a **Continue** button; after
  Continue it is remembered (`device_health_warning_ack_<ids>`) and the gate
  opens the app as before. Tapping the row opens Default apps so the agent can
  switch to the maker's Phone app if it is installed.
- Health report: `callCapture.recordingSupported` + `defaultDialer`, sent in a
  **separate** `PATCH /auth/me` (old backend rejects unknown keys; the main
  health report must not fail).
- Backend: DTO + persist in `auth.service.ts`; agent health adds check
  `recordingSupported` (fail = warn, not critical, not part of the app gate)
  and `meta.defaultDialer`. Not reported by old builds → no check shown.
- Frontend: Agent health page shows "Google Phone — recordings not possible"
  under the device, and the check label.

### Compatibility / deploy order (safe in any order)

- Production backend uses `forbidNonWhitelisted`, so an **old backend rejects**
  `recordingStatus`. The app therefore sends `not_found` rows in a **separate**
  request; on failure they stay queued on the phone (`reportedAt IS NULL`) and
  go out after the backend is deployed. The normal journal is unaffected.
- No other API changes. Uploads use the existing endpoints, and the backend
  already de-duplicates re-imports by `sourceFingerprint` / file name / hash.

---

## 4. File map

| File | What changed |
|---|---|
| `mobile/lib/core/utils/call_reconcile_plan.dart` | **New.** Pure planner (match / wait / notFound) |
| `mobile/lib/core/utils/call_log_recording_match.dart` | Audio-length veto + bonus |
| `mobile/lib/core/services/call_recording_auto_upload_service.dart` | `reconcileCallLog`, `_reconcilePending`, `_reportNotFoundCalls`, `runInBackground`, hangup timers; old event-driven paths **deleted** |
| `mobile/lib/core/services/database_helper.dart` | `call_log_sync` table (created lazily, no DB version bump) + helpers |
| `mobile/lib/core/services/call_recording_bridge.dart` | `scanFolder(withDuration:)` |
| `mobile/lib/main.dart` | `callRecordingBackgroundMain` entrypoint |
| `mobile/android/app/.../CallRecordingSyncWorker.kt` | **New.** WorkManager worker + scheduling |
| `mobile/android/app/.../CallRecordingPlugin.kt` | Background mode, durations, post-call scans + FileObserver removed, worker scheduling |
| `mobile/android/app/.../CallRecordingMonitorService.kt` | `isEnabled()` helper |
| `mobile/android/app/build.gradle.kts` | `androidx.work:work-runtime-ktx:2.10.1` |
| `mobile/test/call_reconcile_plan_test.dart` | **New.** Planner + audio-length tests |
| `mobile/lib/core/services/device_health_gate.dart`, `mobile/lib/features/onboarding/device_health_gate_screen.dart` | Non-blocking `recordingSupported` check, warning + Continue |
| `mobile/lib/core/services/agent_health_reporter.dart` | Separate dialer report |
| `backend/src/shared/auth/{dto/update-me.dto.ts,auth.service.ts}`, `backend/src/modules/agent-health/agent-health.service.ts` | Dialer fields + health check |
| `frontend/src/app/dashboard/agent-health/page.tsx`, `frontend/src/services/agent-health.service.ts` | Google Phone note + label |
| `backend/src/core/database/schema/agent_phone_call_events.ts` | `recordingStatus` column |
| `backend/src/core/database/migrations/0137_*.sql` + `meta/_journal.json` | Migration |
| `backend/src/modules/agent-reports/phone-call-events.service.ts` | Upsert + summary counts |
| `backend/src/modules/agent-reports/{agent-reports.controller,agent-reports.service}.ts`, `dto/agent-reports.dto.ts` | Pass-through + DTO |
| `frontend/src/app/dashboard/agent-reports/ActivityInsights.tsx`, `frontend/src/services/agent-reports.service.ts` | Report UI + types |

### Manual recovery: Attach recording (8 Oct 2026)

Calls feed shows **Attach recording** for the current agent's connected CRM
calls without audio. It reuses the folder picker and save confirmation, scoped
from call start −10 minutes through hangup +10 minutes. Native scanning applies
the upper bound before file limits and duration extraction. Valid matcher pairs
rank first; rejected time/audio-length pairs remain available for explicit
manual recovery, with a plain-language warning. Files naming another phone and
paths already claimed by the ledger or queue are excluded.

The upload uses the selected call's original journal fingerprint, phone,
start/end, duration, lead and conversation, with `matchMethod: manual_call_log`.
The Calls API exposes its existing `sourceFingerprint` field; the app uses that
original device timestamp even when the server has corrected `calledAt`.
Older servers still work for reliable timestamps; suspect rows without the
original fingerprint do not offer this action. The backend rejects manual
phone/chat mismatches before upload rather than redirecting them.

During save, foreground reconcile and queue processing are paused. The audio
is copied into app storage, then SQLite atomically replaces this call’s unsent
queue entries and records `queued` plus the OEM path. Own failed/pending claims
are selectable for recovery; other calls and uploaded audio stay protected.
Upload queue keyset pages attempt each row once per run, so older failed rows
cannot starve new recovery uploads. Offline or upload failure preserves the
durable queue for retry; only confirmed
audio changes the ledger to `matched`. Database version 16 adds manual summary,
match method and guide-AI fields. Backend duplicate replay/replacement checks
chat, lead and call identity before any mutation. A reused OEM filename alone
cannot identify another call. Cancel and failed local saves create no claim.
MCP exposes `attach_call_recording` through the same import service and chat
access scope (`inbox.write`), attributed to the key owner. It accepts supplied
audio and call metadata; a remote MCP session cannot browse the phone folder or
write its SQLite ledger. Audio bytes are excluded from MCP audit arguments.
No new HTTP endpoint or migration is needed. The Desktop signed build 24 predates
this addition. Device verification and a refreshed APK are still pending.

### Local table `call_log_sync` (phone SQLite)

| Column | Notes |
|---|---|
| `userId`, `fingerprint` | PK. Fingerprint = `calllog:<type>:<last10>:<dateMs>` — **same as the server journal row**, so `not_found` updates that row |
| `number`, `dateMs`, `durationSec`, `type`, `cachedName` | From CallLog |
| `status` | `pending` → `matched` \| `not_found` |
| `attempts` | Empty looks so far |
| `filePath` | OEM path once matched |
| `reportedAt` | When `not_found` reached the server |

### Deleted legacy code

Removed on this branch (master / git history has it if ever needed):
`_legacyFolderScan` (old `scanRecentAndProcess`), `_handlePostCallScan`,
`_handleRecordingFileEvent`, `_resolveAlternatePhone`,
`_contactNameConflictsWithCallPhone`, `_mtimeInLastCallWindow`,
`_journalSince`, native FileObserver + event buffering.

---

## 5. Things to watch / known limits

- **First run** only looks back 24 h (cursor default) — old history is not
  back-filled on purpose.
- **Dial-session** (CRM "call" button bind) is cleared 90 s after hangup, so
  by reconcile time the lead is resolved from the CallLog number. If two leads
  share a number, the existing `_matchLeadAndConversation` rules decide.
- **WorkManager timing on Chinese OEMs** can slip 15–30 min with the app
  closed. Nothing is lost, only delayed.
- **Upload latency** in the foreground: ~75 s – 3 min after hangup (by design;
  the file must be final).
- If the folder is unreadable, every call ends `not_found` — that is the true
  state, and the health gate already flags folder problems.

---

## 6. Build

```bash
cd mobile
flutter pub get
flutter analyze
flutter test
flutter build apk --release   # bump version in pubspec.yaml first (e.g. 1.0.0+22)
```

Native changes ⇒ **Shorebird patch cannot ship this**; it needs a new
build / release.

Build notes (seen on an 8 GB Mac, Flutter 3.47.6):
- `~/.gradle/gradle.properties` overrides the project's `-Xmx8G`. With
  `-Xmx1g` R8 (full mode) runs out of heap — use at least `-Xmx3g`.
- Android Studio's bundled JBR 17.0.9 can crash in `lintVitalRelease`
  (`C1 ... Field too big for insn`). Update Android Studio, or for a local
  test APK: `./gradlew assembleRelease -x lintVitalAnalyzeRelease -x lintVitalReportRelease -x lintVitalRelease`.
- Version is `1.0.0+24` (field already has 22/23; Android refuses a lower code).

Backend:

```bash
cd backend
npx tsc --noEmit -p tsconfig.json
npx jest src/modules/agent-reports
npm run db:migrate            # applies 0137 (additive, IF NOT EXISTS)
```

Frontend: `npx tsc --noEmit` (pre-existing errors in
`src/components/operations/*` are unrelated).

---

## 7. Test plan with pass criteria

**Use a test phone and your own / a test lead's number** — the build talks to
production and recordings attach to real leads.

Useful log filter:

```bash
adb logcat | grep -E "CallRecSyncWorker|CallRecordingAutoUpload|CallRecMonitor"
```

Inspect the local ledger (debug build):

```bash
adb shell run-as com.aicrm.aicrm_mobile sqlite3 databases/ventaiq_cache.db \
  "select status, attempts, number, datetime(dateMs/1000,'unixepoch','localtime'), filePath from call_log_sync order by dateMs desc limit 20;"
```

(If `sqlite3` is missing on the device, pull the DB with
`adb exec-out run-as com.aicrm.aicrm_mobile cat databases/ventaiq_cache.db > db.sqlite`.)

See what WorkManager has scheduled (prints to logcat, tag `WM-DiagnosticsWrkr`):

```bash
adb shell am broadcast -a "androidx.work.diagnostics.REQUEST_DIAGNOSTICS" -p com.aicrm.aicrm_mobile
```

To run a worker right now, use Android Studio → App Inspection →
**Background Task Inspector** (lists `CallRecordingSyncWorker`, its state and
history), or make a call with the app killed (after-call run fires ~90 s later).

### A. Static checks — must all pass before any device test

| # | Check | Pass criteria |
|---|---|---|
| A1 | `flutter analyze` | 0 errors, no new warnings in the changed files |
| A2 | `flutter test` | All pass, incl. `test/call_reconcile_plan_test.dart` (7 tests) and existing `call_log_recording_match_test.dart` |
| A3 | `flutter build apk` | Builds. Kotlin compiles (`CallRecordingSyncWorker`, `CallRecordingPlugin`) |
| A4 | Backend `tsc` + `jest src/modules/agent-reports` | 0 type errors, all tests pass |
| A5 | Migration 0137 on a staging/local DB | Column `recording_status` exists; rows with `has_recording=true` have `found` |

### B. Device tests (Samsung or any phone with the maker's own recorder ON)

| # | Scenario | Steps | Pass criteria |
|---|---|---|---|
| B1 | Fresh install / upgrade | Install, log in, set recording folder, open app | No ANR. Health gate passes. Log shows `reconcile` running. `call_log_sync` has rows for connected calls of last 24 h |
| B2 | Outgoing CRM call, app open | Call a test lead from chat, talk ≥ 30 s, hang up, stay in app | Within **3 min**: recording on that lead's chat/activity; row `matched` with correct `filePath`; no other lead got it |
| B3 | Incoming call | Receive a call from the test number ≥ 30 s | Same as B2, direction `incoming` |
| B4 | Back-to-back calls | Call A (≥ 2 min), immediately call B (~20 s) | A gets the long file, B the short one. Never swapped |
| B5 | Short / missed call | Call < 5 s, and a missed call | No `call_log_sync` row for them; nothing uploaded |
| B6 | Non-CRM number | Call a number not in CRM | Not attached to any lead; existing non-CRM handling (local "unmatched" + metadata) unchanged |
| B7 | **App killed** | Swipe app away from recents, make a call ≥ 30 s, **don't open the app** | Within ~**5 min** (worker 90 s after hangup + run): log `CallRecSyncWorker` ran; recording uploaded. (Slow OEMs: ≤ 30 min acceptable) |
| B8 | **After reboot** | Reboot, don't open app, make a call | Uploaded within ~30 min without opening the app |
| B9 | Offline | Make a call, then turn mobile data + Wi-Fi off for 10 min, then back on | Uploads after reconnect; nothing lost or duplicated |
| B10 | Recorder OFF | Disable phone auto-recording, make a call ≥ 30 s | Row stays `pending` (attempts grow). After **6 h and ≥ 3 looks** → `not_found`; `reportedAt` set once backend is deployed |
| B11 | Report | After B10 with backend deployed | Agent Reports → "Call log gap" shows **No recording on phone ≥ 1** and the agent listed |
| B12 | No duplicates | Open/close app many times, let the worker run several times | Each call uploaded **once** (one activity per call on the lead; server de-dupes) |
| B13 | Big folder / ANR | Phone with 1000+ old recordings; make calls, navigate the app | No "isn't responding" dialog; UI stays responsive |
| B14 | Logout | Log out, make a call | Worker exits without uploading (no token) |

### C. Google Dialer phone (expected limitation)

| # | Scenario | Pass criteria |
|---|---|---|
| C1 | Any call ≥ 30 s | No wrong attachment. After 6 h → `not_found` and shown in the report. (Recording cannot exist — this is correct) |
| C2 | Open the app (health gate) | Gate shows "Call recording on this phone" with an amber warning and a **Continue** button. App is **not** blocked. After Continue, next app open goes straight in |
| C3 | Tap the warning row | Android Default apps settings opens |
| C4 | Switch default Phone app to the maker's dialer (if installed), reopen app | Check turns green; recordings start working (B2) |
| C5 | Web → Agent health (backend deployed) | Agent row shows "Google Phone — recordings not possible"; check `recordingSupported` failed, overall `warn` (not `critical`) |
| C6 | Samsung / maker dialer phone | Gate shows the check green; no warning, no extra Continue step |

### Definition of done

- A1–A5 green, B1–B14 green on **at least two brands** (e.g. Samsung + one of
  Xiaomi/Vivo/Oppo/Tecno with the maker's dialer), C1 behaves as described.
- Zero wrong-lead attachments across the whole test.
- Then: bump version, release.

---

## 8. Debugging guide

| Symptom | Look at |
|---|---|
| Call never matched | `call_log_sync` row: still `pending`? `attempts`? Is the file inside the window `[start − 5 s, end + 90 s]` by mtime? Does `scanFolder` return it (folder correct, readable)? Is it vetoed by audio length (log the file `durationMs`)? |
| Wrong lead | `matchMethod` on the queue row / server `match_method` (`reconcile_*`). Check the CallLog number and filename phone |
| Worker never runs | Was `start` called (recording folder set + auto-upload on)? Battery optimization for the app? App Inspection → Background Task Inspector |
| `not_found` not on server | Backend deployed with migration 0137? Log line `not_found report deferred` |
| Duplicate uploads | Was the app foreground while the worker ran? `hasForegroundEngine()` should skip it |

---

## 9. Rollback

- Mobile: ship the previous build (master). The `call_log_sync` table is
  ignored by old code; no DB version change.
- Backend: the column is additive and nullable; old app versions never send
  it. No rollback needed. Revert the code if required; the migration can
  stay.

### Server reminders and exact-alarm removal (8 Oct 2026)

Exact-alarm requests are removed from startup, permission bootstrap and health
reporting. The Android manifest explicitly strips `SCHEDULE_EXACT_ALARM` and
`USE_EXACT_ALARM`; legacy scheduled-notification receivers are removed. Startup
cancels old `task_reminder|` schedules while preserving unrelated notifications.
Ordinary notification permission remains necessary for displaying server pushes.

Next-follow-up uses its existing durable BullMQ delayed job →
`onScheduledFollowupDue` → notification. Its second, local alarm is removed.
Personal reminders now use authenticated `GET/POST /tasks/personal` and
`DELETE /tasks/personal/:id`, scoped to the acting user and organization. The
optional linked chat is checked with the existing team access rules.

Migration **0141_personal_task_reminders** creates durable due state and a push
outbox, indexed for due scanning. The backend polls every 30 seconds, including
on restart. Row locks with SKIP LOCKED and an atomic notification/status write
prevent two replicas creating duplicate inbox notifications. Persisted push
leases retry FCM failure or missing tokens with backoff. Android notification
tags/foreground IDs reuse notification identity on retry. Push delivery remains
at least once across an external-send/process-crash boundary; it is not a device
alarm or a guarantee of delivery at the exact second.

Old `personal_tasks_v1` records migrate on restored login, new login, resume and
Tasks loading using the original ID as a server retry key. Each local row is
removed only after confirmed persistence. Partial failures retain unsaved rows.
Stored owner identity prevents import into another account; unknown-owner or
invalid records are preserved rather than reassigned or deleted. New reminders
require a successful server save; errors are shown. Cancelled reminders cannot
be revived by a replayed migration.

MCP uses the same service and scopes: `list_personal_reminders` (`tasks.read`),
`create_personal_reminder` / `delete_personal_reminder` (`tasks.write`). Personal
reminders always belong to the key owner.

Validation: real isolated PostgreSQL migration reapplication, restart, replica
concurrency, rollback, retry, cancellation, backlog and chat ownership tests;
Flutter legacy-transfer tests; backend typecheck; Dart bundle compile; merged
release manifest verified without exact-alarm permissions. Deploy backend with
migration 0140 before releasing the updated app. No production DB was touched.


## Platform mobile version policy and backend rollout (9 October 2026)

Working version codes, minimum build and Play Store URL are one platform policy in `platform_settings`, editable in `/admin` by actual platform superadmins only. Organization reads keep the old `mobileAppPolicy` response shape; legacy organization writes are ignored. Auth, mobile readiness, agent health and MCP use the same policy. MCP verifies the actual database superadmin flag.

Latest master is integrated, including Gemini defaults, DoubleTick template media and MCP bulk imports. All master journal entries remain unchanged. Recording migrations are appended in order:

- `0139_add_call_recording_status`: additive nullable column, backfills existing recorded rows.
- `0140_add_mobile_diagnostics`: additive diagnostics table.
- `0141_personal_task_reminders`: additive server reminders and durable push retry state.
- `0142_add_platform_settings`: shared mobile policy.

The platform migration snapshots only legacy version policies from every organization, including organizations using defaults. Reads combine their accepted builds: exact lists are unioned; if any organization used a minimum, the shared minimum covers that threshold and any explicitly allowed lower builds. This may allow additional builds, but does not exclude any build previously accepted by an organization. The existing `MIN_MOBILE_BUILD_NUMBER` fallback is honored. The newest policy provides the store URL. A superadmin save replaces the snapshot with the explicitly chosen global list/minimum. Existing platform settings are never overwritten by migration reruns.

Rollout checklist:

1. Deploy the merged backend with the normal LF-hash migration runner (`npm run db:migrate`). Do not replace master's journal with an older branch copy.
2. Check superadmin policy: keep every deployed old build allowed and add the actual new APK build. A nonempty list is exact; changing the minimum has no effect while the list is populated. An empty list uses the minimum.
3. Smoke test an existing APK: login, health gate, normal recording upload/retry and existing reminders. Old APK local reminders stay local until the updated APK migrates them.
4. Build a fresh signed APK from this commit; older Desktop build-24 artifacts predate these fixes. Verify installation over the existing APK on a pilot phone before distribution.
5. Remove older allowed builds only after migration is complete and an intentional forced-update decision.

Local regression checks cover legacy recording retry payloads without new call-log fields, unchanged org-settings response shape, superadmin enforcement, cross-organization policy consolidation, migration reruns and reminder delivery. Physical old/new APK smoke tests and production deployment remain required; repository checks do not replace them.


## Signed release artifact (9 October 2026)

- APK: `~/Desktop/VentaIQ-1.0.0+25-signed.apk` (universal ARM64, ARMv7 and x86_64; 74.7 MiB).
- APK SHA-256: `9422ec75ead018b7063ceb7ee6ec8e82f85f853b846be7ec90c56480dcf0cf75`.
- Signing certificate SHA-256: `ed0e22e8007c08f1a12c59309b71b1b056e21702e445331102d87e8fa1d3c74f` (matches the previous signed APK).
- `mobile/pubspec.lock` records the dependencies resolved by the release toolchain; generated iOS configuration changes were excluded.
- Production DB backup was explicitly declined by the owner; no DB backup or production DB write was performed in this build task.
