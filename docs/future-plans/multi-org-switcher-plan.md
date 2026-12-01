# Multi-Organization Switcher — Deep-Dive Plan

**Status:** Implemented (phases 0–5) on branch `harshit/admiring-bohr-9y9udh` · **Date:** 2026-10-19
**Goal:** An owner who runs several organizations can monitor and switch between them quickly. A team member (admin/manager/agent) who belongs to several orgs can switch too, on web and mobile.

---

## 1. Where we stand today

### What already works
- **Data model is already many-to-many.** `organization_memberships` (`userId`, `organizationId`, `role`, unique on the pair) means one user can hold different roles in different orgs. No schema rewrite is needed.
- **Request scoping is header-based.** Every request carries `x-organization-id`. `jwt.strategy.ts` and `OrganizationRoleGuard` resolve the role from the membership for that org, so per-request switching already works on the backend.
- **Every cron/queue job works from an orgId on the row/job.** None of them derive "the user's org" from a membership, so background processing is already multi-org safe.
- **Superadmin "View tenant" is a working prototype of a switcher.** It exists on web (`app/admin/page.tsx` `openTenantView`, `checkAuth({ organizationId })`) and mobile (`api_service.dart` `enterTenantView`).
- **Invites already allow joining a second org.** `team.service.ts` `acceptInvite` reuses an existing user and adds a membership.

### What is missing or broken
| # | Area | Problem | Where |
|---|------|---------|-------|
| B1 | Auth | `generateTokens` picks an **arbitrary** membership (`limit(1)`, no ORDER BY). The JWT org/role is random for multi-org users and is re-randomised on every refresh. | `backend/src/shared/auth/auth.service.ts` `generateTokens` |
| B2 | Auth | `exchangeMagicLogin` ignores `payload.organizationId`, so an action-card link for org B can land in org A. | `auth.service.ts` `exchangeMagicLogin` |
| B3 | Auth | If the header names an org the user is **not** a member of, `jwt.strategy` silently falls back to the JWT org instead of rejecting. | `jwt.strategy.ts` `validate` |
| B4 | Auth | `getUserProfile()` without an org (called from `updateMe`, `uploadAvatar`) joins an arbitrary membership. The response can carry the wrong role/org. | `auth.service.ts` |
| B5 | API | There is no endpoint that lists "my organizations". | — |
| B6 | Realtime | A socket's org comes from the JWT. `handshake.auth.organizationId` is honoured **only for superadmins**, so a normal user can never get realtime for a non-default org. | `infrastructure/realtime/realtime.gateway.ts` |
| B7 | Realtime | The `user_${userId}` room is not org-scoped, so notification/call events from every org hit every socket. | `realtime.gateway.ts` `emitToUser` |
| B8 | Realtime | Presence bug: `presence:user:${id}:sockets` is global but the online set is per org. A user is never removed from org A's online list while connected to org B. | `realtime.gateway.ts` |
| B9 | Push | FCM payloads have **no `organizationId`**. A tap for org B while the app is on org A gives a 404/403. | `notifications.service.ts`, `personal-task-reminders.service.ts`, `fcm-push.service.ts` |
| B10 | Security | An org admin can mutate the **global** user row of someone who also belongs to other orgs. That covers reset password (`resetMemberPassword`), soft-delete (kills the account everywhere), hard delete (cascades all memberships), suspend, and change email/name/WhatsApp. **This is a cross-tenant account-takeover risk.** | `organizations.service.ts` `updateMember`/`deleteMember`/`resetMemberPassword`, `team.service.ts` `suspendUser` |
| B11 | Security | `addMember` silently attaches **any existing user** to the caller's org with no consent. `acceptInvite` lets anyone holding the token attach an existing account. | `organizations.service.ts` `addMember`, `team.service.ts` `acceptInvite` |
| B12 | Org creation | There is no way for an existing user to create a second org. `register` and admin `onboard` both reject existing emails, and the seeding logic is duplicated in both. | `auth.service.ts` `register`, `admin.service.ts` |
| B13 | Per-org settings stored per-user | These fields live on the user but are really per org: `users.callSyncEnabled`, `profile.onboarding` user steps, `profile.mobileAppSettings.quickReplies/preferredLabels/callRecordingFolder/autoUpload…`, `profile.taskEngineLanguage`. `profile.whatsappNumber` is shared and editable by any org's admin. | `users.ts`, `auth.service.ts`, `onboarding.service.ts`, `task-engine-language.service.ts` |
| F1 | Web | `organizationId` lives in **localStorage**, which every tab shares. Switching in one tab makes the other tabs send the new header while they still show old data. | `frontend/src/utils/api.ts`, `store/auth.store.ts` |
| F2 | Web | Nothing resets on a switch. The React Query cache is not cleared, most keys are not org-scoped (`['org-settings']` etc.), the socket singleton does not re-handshake, and layout badges are keyed on `isAuthenticated` only. | `providers/index.tsx`, `utils/socket.ts`, `app/dashboard/layout.tsx` |
| M1 | Mobile | The socket sends only the token, with no org. | `mobile/lib/core/services/socket_service.dart` |
| M2 | Mobile | The sqflite cache (`conversations`, `messages`, `leads`, `tasks`) and the call queues (`call_recordings_queue`, `call_log_sync`) are keyed by **userId only**. After a switch, queued recordings carry old-org `leadId`s but get posted under the new org header. | `database_helper.dart`, `call_recording_auto_upload_service.dart` |
| M3 | Mobile | The WorkManager background upload builds a fresh `ApiService` and uses whatever `organization_id` is stored at that moment. | `CallRecordingSyncWorker.kt` → `callRecordingBackgroundMain` |

---

## 2. Design decisions

### D1. The active org is a per-client choice; the server also remembers a "default"
- **The header stays the source of truth per request.** That model is already how the code works, and it lets two browser tabs sit in two different orgs.
- **The JWT `organizationId` becomes the user's default/last-active org.** It is no longer random. Add `last_active_at` to `organization_memberships`. `generateTokens` picks `ORDER BY last_active_at DESC NULLS LAST, created_at ASC`.
- **We do not mint new tokens on switch.** Tokens stay user-level. This avoids token churn and multi-tab refresh races with the existing `auth_refresh_lock`.
- **Each tab keeps its own org.** On web, the active org moves to `sessionStorage` (per tab). `localStorage.organizationId` only seeds new tabs. Mobile has one active org per app.

### D2. Realtime gets an org per socket for everyone
- The gateway accepts `handshake.auth.organizationId` for **any user who is a member** (the superadmin path stays as it is). Otherwise it falls back to the JWT org.
- Per-user emits become org-aware. Either add `organizationId` to every `emitToUser` payload and have the client ignore other orgs, or (cleaner) join `user_${orgId}_${userId}` rooms and emit there. **Recommendation:** org-scoped user rooms, plus a separate `user_${userId}` room used only for the cross-org "unread in other orgs" counter (see D4).

### D3. Every push carries `organizationId`
- Add the org id to every FCM data payload. On tap, if it differs from the active org, the client **switches first and then deep-links**.
- Device tokens stay per user. A multi-org user should still get pushes from all orgs, especially an owner who is monitoring.

### D4. "Monitor all orgs" = a portfolio view, not cross-org queries everywhere
We should not make every screen multi-org. Instead:
- **Org switcher badge counts:** each org in the switcher shows unread notifications, open escalations and pending approvals.
- **Portfolio dashboard** (owner/admin only): one card per org with today's leads, conversations, escalations, pending approvals, follow-ups due, AI spend, subscription state and WhatsApp instance health. Clicking a card switches to that org.
- **Notification bell:** has an "All orgs" filter, and each item shows a small org tag.

### D5. Global account vs org membership — a hard boundary
- Once a user belongs to more than one org, org admins can manage only the **membership**: role, permissions, removal from *their* org, and nav sections.
- Global actions are blocked with a clear message. These are password reset, email change, account suspend and account delete. A global action is allowed only when the target has exactly one membership, or when a superadmin performs it.
- "Delete member" for a multi-org user = remove the membership only.
- Inviting an existing user always goes through an **invitation the user accepts while logged in as themselves**. There is no silent attach.

### D6. Phone calls/recordings on mobile belong to a pinned org
An agent's phone has one call log, so call sync cannot follow whichever org is on screen.
- Add a **"Call sync organization"** setting per device/user. It defaults to the org where the user is an agent, otherwise the last active org.
- Queue rows store `organizationId` at capture time. The uploader sends **that** header for each row, not the live one.
- The setting is visible in Settings. Changing it affects only future calls.

---

## 3. Implementation phases

### Phase 0 — Correctness & security fixes (do first, ship independently)
These are bugs today for any user with two memberships, even before there is a switcher.
1. **B1:** add `last_active_at` to `organization_memberships` (migration) and make `generateTokens` ordering deterministic.
2. **B2:** `exchangeMagicLogin` returns tokens for, and echoes back, `payload.organizationId` after a membership check. Web `MagicLoginClient.tsx` and mobile then set that org.
3. **B3:** `jwt.strategy` → if a non-superadmin sends a header for an org they are not a member of, throw `403` instead of silently using the JWT org.
4. **B4:** pass `req.organizationId` into `getUserProfile` from `updateMe`/`uploadAvatar`.
5. **B10/B11:** enforce D5 in `updateMember`, `deleteMember`, `resetMemberPassword`, `suspendUser`, `addMember` and `acceptInvite`. Add a duplicate-membership pre-check in `acceptInvite` (it currently throws on the unique index). For existing accounts, accepting must require being logged in as that email.
6. MCP API-key fallback (`mcp-auth.service.ts`): when the key has no creator, pick an `owner` membership, not an arbitrary member.

**Tests:** extend `jwt.strategy.spec.ts`. Add auth.service specs for ordering and magic-login org, and organizations.service specs for the D5 guards.

### Phase 1 — Backend switcher API
1. `GET /auth/organizations` → `[{ id, name, slug, role, logoUrl?, subscription: {status, trialEndsAt}, isDefault, lastActiveAt, counts: {unreadNotifications, openEscalations, pendingApprovals} }]`. Copy the `organizations ⨝ businessProfiles` / `organizationNameSql` pattern from `admin.service.ts` `getStats`, filtered by `organizationMemberships.userId`. Counts come from one grouped query per table, cached in Redis for 30–60s.
2. `POST /auth/switch-organization { organizationId }` → verifies membership, updates `last_active_at`, returns `getUserProfile(userId, orgId)`. This is just a profile fetch plus a bookkeeping step, so the client still owns the header.
3. `/auth/me` adds `organizationsCount` so clients show the switcher only when it is > 1. That saves an extra call for single-org users, who are the majority.
4. Realtime (D2): accept `auth.organizationId` for members, add org-scoped user rooms, fix the presence counter (B8) by keying it as `presence:user:${org}:${id}:sockets`, and add a `org:switch` socket event as an alternative to reconnecting (leave old rooms, join new ones).
5. Push (D3): add `organizationId` (and optionally `organizationName`) to every FCM payload in `notifications.service.ts`, `pushIncomingMessage`, personal task reminders and any other `sendToUser` callers. Prefix the notification title with the org name when the user has more than one membership.

### Phase 2 — Web switcher
1. **Storage:** active org goes in `sessionStorage.organizationId`. `localStorage.lastOrganizationId` seeds new tabs. `utils/api.ts`, `utils/socket.ts` and `hooks/useResolvedMediaUrl.ts` read through a single `getActiveOrgId()` helper.
2. **`switchOrganization(orgId)` in `auth.store.ts`:**
   1. `POST /auth/switch-organization`.
   2. Set the storage keys.
   3. `queryClient.clear()`.
   4. `disconnectSocket(); connectSocket()` (or emit `org:switch`).
   5. Set `userProfile`.
   6. `router.replace('/dashboard')`. The role or nav sections may differ, so don't stay on a page that may be forbidden.
3. **Hard reset safety net:** wrap the dashboard tree in `<Fragment key={userProfile.organizationId}>` so all local `useState` caches and effects remount. Re-key the layout badge effect (`app/dashboard/layout.tsx`) on `organizationId`.
4. **UI:** turn the header org pill (`.app-org-pill` in `app/dashboard/layout.tsx`) into a Mantine `Menu`. It lists orgs with role chip, unread badge and a search box when there are more than 6, plus "Portfolio overview" and "Create organization" (owner only). Add the same to the mobile sidebar footer. Keyboard shortcut: `Ctrl/⌘+Shift+O`.
5. Reuse the same `switchOrganization` path for the superadmin View tenant, replacing its ad-hoc localStorage writes. This also fixes View tenant's socket and cache leaks.
6. Login: if `organizationsCount > 1` and there is no `lastOrganizationId`, show an org-picker screen after login. Otherwise go straight to the default.
7. Notification bell: add an "All orgs" toggle and per-item org tag. Clicking an item from another org runs `switchOrganization` and then navigates.

### Phase 3 — Mobile switcher
1. Add an "Organization" tile in the drawer header (`features/main/main_layout.dart`) and in Settings. It opens a bottom sheet with the org list from `/auth/organizations`.
2. **`ApiService.switchOrganization(orgId)`:**
   1. Call the endpoint.
   2. `updateOrganizationId()`.
   3. `refreshProfile()`.
   4. `TtlCache.clearOrgCaches()`.
   5. `DatabaseHelper.clearForUser()`. Better: add an `org_id` column to the cache tables so switching back is instant.
   6. `MediaService.clearCache()`.
   7. Socket disconnect/connect, with the org added to `setAuth`.
   8. `FcmService.syncAfterAuth()`.
   9. Invalidate the Riverpod providers.
   10. Re-run the router destination (`app_router.dart`).

   Model this on the logout sequence in `main_layout.dart`.
3. **Call sync (D6):**
   - Add an `organization_id` column to `call_recordings_queue` and `call_log_sync`, filled at capture.
   - The uploader (foreground and the `CallRecordingSyncWorker` path) sends the header per row.
   - Add a "Call sync organization" picker in Settings.
   - Server: `callSyncEnabled` is read from the membership of that org (see Phase 5).
4. Push tap: read `organizationId` from the payload. If it differs from the active org, call `switchOrganization` first, then deep-link.

### Phase 4 — Owner multi-org monitoring & org creation
1. **Portfolio dashboard** (web `/dashboard/portfolio`, mobile tab for owners): `GET /auth/organizations/overview`. Run the existing per-org summary services (`analytics`, `escalations` counts, `approvals`, `agent-health`, AI spend) once per org the user is owner/admin in, in parallel, cached for 60s. Show KPI cards, sorted by "needs attention".
2. **Create another organization:** `POST /organizations` for authenticated users (owner of at least one org, or behind a platform setting). Extract the seeding logic duplicated between `auth.service.ts` `register` and `admin.service.ts` onboard into one `OrganizationProvisioningService`. The new org starts its own trial/subscription.
3. Optional **cross-org reports:** an owner-only combined CSV/report for leads and revenue across orgs. Defer this until there is demand.

### Phase 5 — Move per-org settings off the user row (B13)
1. Add `settings jsonb` to `organization_memberships`.
2. Move these there: `callSyncEnabled`; onboarding user steps (`daily_target`, `inbox_tour`, `call_recordings`, `agent_profile`); `quickReplies` and `preferredLabels`; `taskEngineLanguage` as an override; and per-org recording settings.
3. Backfill from `users` into every existing membership. Read with fallback to the old field for one release, then drop it.
4. `whatsappNumber` stays global (it identifies the person). Only the user themself or a superadmin can change it once the user has more than one membership (D5).

---

## 4. Rollout & effort (rough)

| Phase | Scope | Effort | Ship gate |
|-------|-------|--------|-----------|
| 0 | Auth/security fixes | 2–3 days | Specs green; can ship alone |
| 1 | Backend API + realtime + push org | 3–4 days | Behind flag `multiOrgSwitcher` |
| 2 | Web switcher + bell + View-tenant unification | 3–4 days | Flag on for internal owners |
| 3 | Mobile switcher + call-sync pinning | 4–5 days | Needs app release (Shorebird can't patch the native/DB migration) |
| 4 | Portfolio + create org | 3–4 days | After 1–3 are stable |
| 5 | Per-org settings migration | 2–3 days | Can run in parallel with 4 |

**Suggested order:** 0 → 1 → 2 → 4 (portfolio is what owners want most) → 3 → 5. Web-only owners get value early. Mobile follows once the call-sync design is agreed.

## 5. Test plan (key scenarios)
- A user who is owner in A and agent in B: login lands on the last-active org, nav and role change correctly on switch, and B's agent scoping (`scope.util`) applies.
- Two tabs in different orgs: requests, sockets and caches stay isolated, and a refresh in one tab doesn't move the other.
- A header for a non-member org returns 403. Superadmin View tenant still works.
- An action-card magic link for org B lands in B.
- A push from org B tapped while in A switches to B and opens the record.
- Mobile: a recording captured while the call-sync org is A uploads to A even after switching the UI to B.
- An org-B admin cannot reset the password of, suspend, or delete a user who also belongs to A.

## 6. Open questions for product
1. **Billing:** is each org a separate subscription (current model), or does the owner get a combined plan?
2. **Who may create extra orgs:** any owner, only paid plans, or superadmin only?
3. **Agents in multiple orgs with call sync:** is the pinned "call sync org" (D6) acceptable, or should calls be routed by matching the phone number against each org's leads?
4. **Portfolio scope:** owners only, or admins too (for orgs where they are admin)?
5. **Notifications:** should a user be able to mute pushes from specific orgs?

---

## 7. Product decisions (2026-10-19)
- **Billing:** per organization (each org is its own taxable entity). No combined plan.
- **Creating orgs:** superadmin only for now. A superadmin can make an *existing* user the owner of a new org. Self-serve creation comes after the payment gateway.
- **Agent calls across orgs:** pinned "call sync organization" (D6).
- **Portfolio dashboard:** owners **and** admins (only the orgs where they hold that role).
- **Mobile:** the switcher shows on mobile too, whenever the logged-in user has more than one membership.

## 8. API contract (implemented)

All endpoints sit under the existing API prefix and need `Authorization: Bearer`.

### `GET /auth/me` (additions)
```jsonc
{
  "...": "existing fields",
  "organizationsCount": 2,            // memberships of this user (switcher shows when > 1)
  "callSync": {                       // pinned org for phone calls/recordings (D6)
    "organizationId": "uuid|null",
    "organizationName": "string",
    "enabled": true                   // call sync policy for the user's role in THAT org
  }
}
```

### `GET /auth/organizations`
Lists the caller's memberships, most recently active first. Superadmins get their own memberships only. They keep using `/admin/stats` for the full tenant list.
```jsonc
{ "organizations": [ {
  "id": "uuid", "name": "Acme", "slug": "acme",
  "role": "owner|admin|manager|agent",
  "lastActiveAt": "iso|null",
  "isDefault": true,                  // the org a fresh login lands on
  "subscription": { "status": "trial|active|expired|...", "...": "resolveSubscription()" },
  "unreadNotifications": 3
} ] }
```

### `POST /auth/switch-organization` `{ "organizationId": "uuid" }`
Verifies membership (403 otherwise; superadmins may target any live org) and stamps `last_active_at`. Returns the **same shape as `GET /auth/me`** for the target org. The client then sends `x-organization-id: <id>` on every request. Tokens are NOT reissued.

### `GET /auth/organizations/overview` (portfolio)
Only orgs where the caller is `owner` or `admin`.
```jsonc
{ "generatedAt": "iso", "organizations": [ {
  "id": "uuid", "name": "Acme", "slug": "acme", "role": "owner|admin",
  "timezone": "Asia/Kolkata",
  "subscription": { "status": "..." },
  "metrics": {
    "leadsToday": 12, "leadsLast7Days": 80,
    "unreadConversations": 5,
    "needsAgentEscalations": 2,
    "pendingApprovals": 1,
    "followupsDueToday": 9, "overdueFollowups": 3,
    "unreadNotifications": 4,
    "whatsapp": { "total": 2, "connected": 1 }
  }
} ] }
```

### `PUT /auth/me/call-sync-organization` `{ "organizationId": "uuid" }`
Pins the org that receives this user's phone calls and recordings. The user must be a member. Returns `{ callSync: {...} }`, same shape as in `/auth/me`.

### Login / refresh / magic login
- `POST /auth/login` and `POST /auth/refresh` responses add `organizationId` (the default org) and `organizationsCount`.
- `POST /auth/magic-login` (exchange) adds `organizationId`, the org the link was issued for. Clients must make that org active.

### Realtime
- The socket handshake `auth: { token, organizationId }` is honoured for **any member** of that org. It falls back to the default org.
- Per-user events are emitted to an org-scoped room, so a socket only receives its own org's user events.
- Payloads of `notification_created` include `organizationId`.

### Push (FCM data)
Every push `data` map now includes `organizationId` and `organizationName`. On tap, if `organizationId` differs from the active org, the client switches first and then deep-links.

### Admin (superadmin)
`POST /admin/organizations/onboard` accepts an existing user's email. That user becomes the owner of the new org, and their password and name are left unchanged.

## 9. Implementation notes

- **Migration `0179_multi_org_switcher`** adds `organization_memberships.last_active_at` and `settings`. It also backfills `settings` from `users.call_sync_enabled` and from `users.profile` (onboarding, taskEngineLanguage, quickReplies, preferredLabels). Readers fall back to the old user fields when the membership has no value.
- **Kept on the user (one phone):** call-recording folder, auto-upload, save-unmatched, device health. The pinned call-sync org is `users.profile.callSyncOrganizationId`.
- **Error wording:** a header naming an org the user is not in returns **403 "You are not a member of this organization"** on data routes. Web and mobile detect "not a member" and drop the stale org. `/auth/*` routes fall back to the default org instead.
- **Account boundary:** removing a multi-org person from one org deletes only that membership (`mode: 'membership'`). Password reset, suspend and identity edits return 403 for org admins. A superadmin can still do them.
- **Tests:**
  - `backend/src/shared/auth/multi-org.integration.spec.ts` needs `MULTI_ORG_TEST_DATABASE_URL` pointing at a database with every migration applied. It is skipped without it.
  - A fresh database needs `CREATE EXTENSION vector` before migrating.
  - `mobile/test/org_override_test.dart` covers the per-request org header.
- **Mobile release:** the switcher needs a store build, not a Shorebird patch. The SQLite schema moves to v18 (`organization_id` on the call queues).
- **Not done (later):** an "All orgs" filter in the notification bell, a post-login org picker (login lands on the last-used org), and self-serve org creation (after the payment gateway).
- **Change (2026-10-19, product call):** an owner or admin may add an existing login directly with Settings → Team → Add member. The person keeps their own name and password, so no invite is needed. This replaces the "invitation only" rule in D5. If someone joins through an invite link with an existing email, they must enter that login's current password.

## 10. Merge accounts and multi-org MCP (2026-10-19)

**Merge accounts (superadmin).**
- Where: Admin console → org row → **Merge accounts** (`POST /admin/organizations/:id/merge-members` with `{ fromEmail, intoEmail, dryRun }`).
- Run a Preview first. It shows how many rows will move.
- What moves inside that org, from the old login to the login the person keeps:
  - The membership. The higher role wins and flags are OR-ed.
  - Every user column read from the database catalog, so tables added later are covered too.
  - The known user columns that have no foreign key.
  - User ids inside JSON settings and metadata.
- Rows the kept login already has under the same unique key are dropped.
- Other orgs are untouched.
- The old login is deactivated once it belongs to no org.

**One MCP connection, many orgs.**
- `mcp_api_keys.all_organizations` (migration 0180) defaults to true.
- With it on, a connection also works in every org where its user is **owner or admin**:
  - New orgs join automatically.
  - A removed membership drops out at once.
  - Agent or manager memberships are not reachable.
- When the connection can reach more than one org:
  - `tools/list` adds a `list_organizations` tool.
  - Every tool gets an optional `organization` argument (name, slug or id).
  - A call without it runs in the org the connection was made in.
- Each call runs with the role and permissions held in the target org. The audit is logged under that org.
- This is stateless, so it works the same in Claude, ChatGPT or any other client. One login and one connection cover all of them.
- Live Connect has an "All my organizations" switch per connection, to limit a connection to its own org.
