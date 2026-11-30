> Build 28 follow-up: read README first for the confirmed 17:38 outgoing/incoming reproduction. The incoming file existed; matching was ambiguous against the just-completed outgoing call, and storage aliases duplicated the picker entry. Fixes and regression tests are in this branch. Lead/contact profiles and audio-only chat Calls now use the journal before upload. Build 28 remains a physical-phone pilot; do not claim 100% recording pickup.

> Build 27 follow-up: see README status. Build 25 was deployed at master `b9e3d29a`; Samsung field diagnostics revealed a missing separated timestamp format and cross-call audio linking. Calls tab now shows individual phone journal rows with upload state and manual file recovery.

# Agent handover — call recording reconcile (updated 9 Oct 2026)

For the next AI agent picking this up. Read this first, then
`call-recording-reconcile/README.md` (design, test plan, pass criteria).
The owner is Harshit (Hinglish, wants short honest answers; asks before
anything destructive).

---

## 1. The problem in one paragraph

Agents' calls are recorded by the phone maker's own dialer (Android 10+ does
not let apps record calls). The VentaIQ app finds those files and uploads them
to the right lead. The old design (live FileObserver + post-call folder walks,
file-first guessing) missed calls when the app was killed, mis-attached files,
and ANR-froze Tecno phones. We replaced it with a **call-log-first reconcile**
(each connected CallLog call → find its file once it has settled), run in app
and in the background via **Android WorkManager**. Google Phone (Pixel, new
Moto/Xiaomi/Realme/Vivo) keeps recordings private — impossible; we detect and
report it instead.

---

## 2. Repos, branches, worktrees

Repo: `harshit26667/AiCRM-Workspace` (origin). Main checkout may be used by other tasks; work in this recording worktree.

| Branch | Worktree | State |
|---|---|---|
| `feat/call-recording-reconcile` | `.claude/worktrees/call-recording-reconcile` | All the work below. Latest master is integrated. **Build 25 was merged and deployed; build 27 pilot follows.** See §7 and the README rollout checklist. |
| `fix/mobile-version-policy-superadmin` (deleted) | `.claude/worktrees/mobile-version-policy` | Separate, small: app build policy moved from org settings to super-admin console (`platform_settings` table, migration 0138). Original tip `879f9265`. Now integrated into this recording branch, including guarded MCP tools and permission/migration integration tests; merged to master with build 25. |
| `archive/build-22-23` (tag) | — | Source of field build 23 = our `c9bb0bd5` + 3 one-liners (already brought over in `e22a2f68`). Reference only. |

Worktrees have `backend/node_modules` and `frontend/node_modules` **symlinked**
to the main checkout (untracked, keep them out of commits).

---

## 3. What is on `feat/call-recording-reconcile`

Commits (oldest → newest): `c8dd673c` reconcile + not_found report ·
`0f70096e` WorkManager · `cf166eea` docs · `09c1bde2` legacy code deleted ·
`c9bb0bd5` Google Phone check · `7b44e4dd` master merge, migration → 0137 ·
`b43fcb8e` version `1.0.0+24` · `e22a2f68` Rohit's build-23 extras ·
`bd84f7b3` **remote diagnostics**.

- **Mobile:** `lib/core/utils/call_reconcile_plan.dart` (planner),
  `call_log_recording_match.dart` (matcher + audio-length veto +
  `explainPair`), `call_reconcile_diagnostics.dart`,
  `services/call_recording_auto_upload_service.dart` (`reconcileCallLog`,
  `runInBackground`, diagnostics send), `database_helper.dart`
  (`call_log_sync` table), `android/.../CallRecordingSyncWorker.kt`,
  `CallRecordingPlugin.kt` (background mode, dialer detection, no
  FileObserver), health gate non-blocking `recordingSupported` check.
- **Backend:** `agent_phone_call_events.recording_status` (migration
  **0139_add_call_recording_status** — appended after master, §7), journal
  summary counts, `callCapture.recordingSupported/defaultDialer` (+ agent
  health check), `mobile_diagnostics` table (migration
  **0140_add_mobile_diagnostics**), `POST/GET /agent-health/diagnostics`,
  MCP tool **`get_mobile_diagnostics`**.
- **Frontend:** Agent Reports "Recording on phone / No recording on phone";
  Agent Health "Google Phone — recordings not possible".
- Tests: mobile 51 pass (`flutter test` excluding stale
  `test/widget_test.dart`), backend agent-reports + MCP 107 pass, tsc clean.

---

## 4. Field reality (important)

- Field **build 23** (sideloaded APK, built by Rohit 5 Oct) **is this branch at
  `c9bb0bd5`** — the new reconcile is already live for some agents.
- Results 6–8 Oct on build 23 (from MCP `get_agent_activity` +
  `list_call_recordings`):
  - Works: Priyanka (OPPO), Chotu Ji (OPPO), Meenu (Xiaomi Redmi 6A).
  - **Broken: Priya Khubchandani (Samsung SM-J400F, folder `/sdcard/Call`)** —
    0 recordings since build 23 (had them until 5 Oct 13:35), scan sees files
    (`recordingFilesSeen: 2`) but nothing matches.
  - **Broken: Chandani (Tecno KD7, `/storage/emulated/0/PhoneRecord`)** — 1 of 8.
  - Rohit (vivo 1818): phone offline since 7 Oct, 49 queued.
  - Shifa (realme, still build 21), Virender/Vikram (build 22).
- Root cause for Samsung/Tecno is **unknown** — that is why remote
  diagnostics was built. Suspects: filename time parse
  (`filename_time_conflict`), audio-length veto, window/mtime.
- We **cannot get agent phones**. Debug only through diagnostics.
- Call-log journal data is noisy: ~70% of rows are flagged
  `timestamp_suspect` server-side — "Calls dialed" numbers are not trustworthy.
- Calls dashboard per-agent "recordings" count is wrong; use
  `list_call_recordings` (`attachedByUserId`) for real counts.

---

## 5. Signing & builds (Mac)

Latest pilot release: `~/Desktop/VentaIQ-1.0.0+27-signed.apk`, built 9 Oct from the current recording branch. Verified versionCode 27, same signing certificate as build 25, all three ABIs, no exact-alarm permissions. 97 mobile tests pass (excluding stale widget_test.dart), 77 focused backend tests pass, TypeScript and changed recording/Calls Dart analyzer clean. No app-version policy change was made; keep old accepted builds. Physical Samsung two-call smoke test is still pending. Earlier build notes below are historical.

- Release keystore (from Rohit's handover, fingerprint verified):
  `~/.ventaiq-signing/upload-keystore.jks` + `~/.ventaiq-signing/key.properties`
  (copied into `mobile/android/key.properties` of both checkouts — gitignored,
  `git check-ignore` verified). SHA-1 `1C:F7:C8:FB:…:B6:87:16`.
  **Never commit these.** `~/Downloads/VENTAIQ_MOBILE_HANDOVER.md` also holds
  the secrets.
- Field builds 22/23 were **sideloaded APKs signed with this key** (not Play,
  not Shorebird). An APK signed with it updates them in place, no uninstall.
  Shorebird releases exist only for 16–18.
- Built: `~/Desktop/VentaIQ-1.0.0+24-signed.apk` (versionCode 24, includes
  diagnostics). **Not given to anyone yet.**
- Toolchain: Flutter 3.47.6 at `~/development/flutter/bin`
  (`export PATH="$HOME/development/flutter/bin:$PATH"`), Android SDK
  `~/Library/Android/sdk`, NDK 30.0.14904198, Xcode + Android licenses accepted.
- Build recipe (8 GB Mac):
  ```bash
  # ~/.gradle/gradle.properties has -Xmx1g (owner's setting) — R8 needs 3g.
  cp ~/.gradle/gradle.properties /tmp/gp.bak
  sed -i '' 's/-Xmx1g -XX:MaxMetaspaceSize=384m/-Xmx3g -XX:MaxMetaspaceSize=768m/' ~/.gradle/gradle.properties
  cd mobile/android
  export ANDROID_HOME=~/Library/Android/sdk JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" PATH=~/development/flutter/bin:$PATH
  ./gradlew assembleRelease -x lintVitalAnalyzeRelease -x lintVitalReportRelease -x lintVitalRelease --no-daemon
  cp /tmp/gp.bak ~/.gradle/gradle.properties    # always restore
  ```
  (Android Studio's JBR 17.0.9 crashes in `lintVitalRelease` — hence the `-x`.)
  Output `mobile/build/app/outputs/flutter-apk/app-release.apk`; verify with
  `build-tools/*/apksigner verify --print-certs`.
- Owner's Pixel 6a (Google Phone, Android 17) pairs over Wi-Fi with
  `adb pair/connect` (mDNS finds the connect port). It has a **debug-signed**
  build 19→24 test install; the signed APK needs an uninstall there.

---

## 6. Next steps (agreed with the owner, in order)

1. **[Implemented 8 Oct; phone verification pending] "Attach recording" on the Calls screen** (mobile
   `lib/features/calls/calls_feed_screen.dart` / `call_log_tile.dart`): for a
   call with "No recording", a button that opens the existing picker
   (`ChatMediaActions` "Pick recording from your folder",
   `chat_media_actions.dart:55`) **filtered to files ±10 min around that call**,
   best candidate first (reuse `CallLogRecordingMatcher` score / `explainPair`),
   uploads to that call's lead/chat, and marks the `call_log_sync` row
   `queued` + `filePath`, then `matched` after confirmed audio upload. Same branch.
   Owner wants this as the stop-gap for Samsung/Tecno agents.
   Implementation is now in this branch: own connected CRM
   calls only; complete bounded native snapshot pagination; scored candidates;
   known different-phone files and claimed paths excluded; automatic work is
   paused during saving; failed uploads retain a durable copied-audio queue.
   Own failed/pending claims can be replaced atomically; only uploaded audio is
   matched. CallLog pages are oldest-first with native-ID timestamp ties; pending
   batches use keyset paging and competing context. Ambiguous files are rejected.
   Backend duplicate replay/replacement verifies chat, lead and call identity;
   filename equality alone cannot merge distinct calls. SQLite schema is v16.
   Calls feed now exposes `sourceFingerprint` so server-corrected timestamps
   still use the original device call identity. Manual imports cannot redirect
   to another chat. MCP `attach_call_recording` shares the import path, acting
   agent and chat access scope; it cannot access the phone-local picker/ledger.
   Existing Desktop signed build 24 **does not include this
   new button**; rebuild before phone verification.
   Validation: 74 mobile tests (stale widget test excluded), 124 selected backend
   tests, backend tsc, debug Dart compile and release Kotlin compile pass.
   Debug Kotlin was blocked by an uncached ARM64 Flutter artifact download;
   offline release Kotlin compilation succeeded. Two pre-existing chat-media
   analyzer findings remain; no new findings in the changed code.

2. **Local backend smoke test before deploy** (owner agreed): local Postgres runs
   in OrbStack (`whatsapp_crm_postgres`). Run migrations, start backend with
   **`DISABLE_BACKGROUND_WORKERS=true`** (memory rule: restarts drain real API
   budget otherwise), then exercise: `POST/GET /agent-health/diagnostics`,
   journal with and without `recordingStatus`, `/auth/me` PATCH with
   `callCapture.recordingSupported/defaultDialer`, agent-reports summary,
   `GET /agent-health`. See memory note on local preview from a worktree.
3. **Deploy backend** (owner/deployer decides) — migrations are additive.
4. Install signed 24 on owner's Pixel (uninstall first), make a call; confirm a
   `kind=reconcile` row arrives (`get_mobile_diagnostics`) and the Google Phone
   warning + Continue works.
5. Give signed 24 **only to Priya (Samsung) and Chandani (Tecno)**. After 1–2
   days read `get_mobile_diagnostics` → fix the real cause → build 25 for all.

Parked ideas the owner liked (not started, separate branches):
- **Task reminders via backend FCM push** instead of local exact alarms
  (`task_reminder_service.dart`): backend sweep on `tasks.dueAt` +
  `reminderSentAt`, drop `SCHEDULE_EXACT_ALARM`. Today AI/web-created tasks
  never get a due-time reminder on the phone. Branch idea
  `feat/task-reminders-via-push`.
- Kotlin 2.2.20 → 2.3.20+ (Flutter warns support ends soon).
- 100% recording needs cloud telephony / in-app VoIP (Exotel/Plivo/Twilio) —
  discussed, owner aware.

---

## 7. Gotchas

- **Latest master integrated on 9 October.** Preserve master's journal entries exactly. Recording migrations now append as 0139 recording status, 0140 diagnostics, 0141 personal reminders and 0142 platform settings. See the README rollout checklist. The shared policy preserves all legacy accepted builds until a superadmin explicitly saves a new policy.
- Prod backend uses `forbidNonWhitelisted` — any new field a phone sends to an
  old backend 400s. The app already sends `not_found`, dialer info and
  diagnostics in **separate** requests so old backends can't break the journal
  or health report. Keep that pattern.
- `flutter pub get` with Flutter 3.47.6 rewrites `pubspec.lock` and iOS
  xcconfig/Podfile — revert those before committing.
- `test/widget_test.dart` is stale (imports `package:aicrm_mobile`, real name
  `ventaiq_mobile`) and breaks a full `flutter test` run — exclude it.
- MCP rule (owner): every app feature should also exist on MCP with the same
  permissions.
- Testing LLM model rule: local test LLM calls on gemini-3.1-flash-lite only.
- Never `git stash` bare — other sessions share the stash stack.

### Alarms/reminders migration (implemented 8 Oct; deployment pending)

Exact-alarm permission prompts/health probe and local scheduling are removed.
Merged Android release manifest strips both exact-alarm permissions and has no
scheduled-notification receivers. Normal push permission remains. Follow-ups
use their existing backend BullMQ scheduler.

Personal reminders now have user/org-scoped backend CRUD, migration 0140,
durable due scanning every 30s, transactional notification deduplication and a
retrying FCM outbox. Old phone tasks migrate by stable client ID on startup,
login/resume/Tasks; local rows are removed only after successful server save.
Other/unknown owners and corrupt rows are preserved. MCP parity uses the same
service with tasks.read/tasks.write and the acting owner.

Local PostgreSQL integration tests verify migration reapplication, concurrent
workers, restart, rollback, push retry/cancellation, backlog and chat access.
Deploy backend + 0140 before shipping the new app. Production DB/push delivery
and a signed APK have not been exercised in this worktree.
