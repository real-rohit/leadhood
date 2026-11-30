# Connected Apps (MCP) + HeyGen videos — MCP only

Status: 2026-11-03 — step 2 (Connected Apps page, OAuth connect, MCP client, our MCP tools) built; step 1 spike and steps 3–4 (videos, limits enforcement) not yet.

## Owner rule

- HeyGen connects **only through HeyGen's MCP (OAuth)**. No API key box, no API-key fallback,
  ever. Reason: API-key calls bill the prepaid API wallet (~$2.3–4.8 per Avatar IV minute);
  MCP calls bill the user's web plan premium credits (~$0.8–1.5 per minute on Creator/Pro).
  A silent fallback would spend the expensive balance.
- If MCP is down or the token is dead, the CRM says so and asks the user to reconnect. It never
  tries another route.

## What we checked (2026-11-03)

- MCP server: `https://mcp.heygen.com/mcp/v1/`, returns 401 + `resource_metadata` without a token.
- Auth server `https://api2.heygen.com` metadata: authorization_code + PKCE (S256),
  refresh_token, **dynamic client registration** (`/v1/oauth/register`), client ID metadata
  documents, token auth method `none` allowed, revocation endpoint. Scopes: openid, profile,
  email (+ browser:handoff on the root resource).
- HeyGen's MCP page: "Video generation uses the premium credits included in your existing
  HeyGen plan. There are no separate API charges." Available on all plans. Tools listed:
  Video Agent (prompt → full video), avatar video (stock / photo avatar / digital twin),
  templates + batch (one video per row), voices, translation/lipsync, clipping, looks.
- HeyGen's REST OAuth for partner apps needs Partnerships approval (intake form
  https://form.typeform.com/to/m3EYcOaM). The MCP endpoint itself allows dynamic registration,
  so we can start without it, but we should apply anyway so HeyGen knows a CRM is a client.
- **Not verified yet:** exact MCP tool names and input schemas, how the MCP reports credits,
  rate limits, and whether HeyGen's terms allow a server-side app (not a chat agent) to use
  the MCP for its users. Step 1 below settles these before any UI work.

## Build order

### 1. Spike (no UI)
- Script in `scripts/dev/heygen-mcp-spike.mjs`: register a client (DCR), open the consent URL,
  take the code, swap for tokens, call `initialize` + `tools/list`, save the tool list to
  `docs/heygen/tools.json`. Owner logs in with his own HeyGen account.
- Write down: tool names, inputs, how a render is started and polled, where the MP4 link
  comes from, how credits are shown, token lifetime and refresh.
- Read HeyGen terms on MCP use by integrations. Owner sends the partner intake form.

### 2. Connected Apps — one page for every outside MCP service (owner ask 2026-11-03)

HeyGen is the first of many. The connection part is generic, so tomorrow's service (any
OAuth MCP server) is added by one registry entry, not a new module.

- **Two pages side by side in Settings → Organization:**
  - *Live Connect* (exists, `settings/organization/live-connect`): outside AI connects **into**
    the CRM.
  - *Connected Apps* (new, `settings/organization/connected-apps`): the CRM connects **out** to
    services over MCP. Nav label "Connected Apps", title "Connected Apps (MCP)".
- **Provider registry** in code (`modules/connected-apps/providers.ts`): key, name, icon,
  MCP URL, what it is used for, which CRM features use it, allowed tools (allow-list; nothing
  outside it is ever called), and per-provider settings schema. First entry: `heygen`.
  Adding a service = registry entry + its feature code; the page, connect flow, token store,
  refresh, status and audit come for free.
- **Table `mcp_app_connections`**: org id, provider key, connected by, account name/email
  (from userinfo), OAuth client id (from dynamic registration, per provider), encrypted
  access + refresh tokens (`encryptToken` from `social-crypto.util.ts`), expires at, status
  (`active` / `needs_reconnect` / `disabled`), last error, last used, settings jsonb
  (definedOnly merges, never spread). One active connection per org per provider.
- **Page, one card per provider:** Connect (OAuth popup, PKCE, state check), connected
  account, status badge, last used, credits left when the provider's MCP reports it,
  On/Off switch, provider settings (for HeyGen: monthly minute cap, who may make videos),
  tool list it exposes (read-only, from `tools/list`), activity log (who used it, when, cost),
  Reconnect, Disconnect (calls revoke, deletes tokens). Not-yet-connected providers show as
  "Available".
- Owner/admin connect, change or disconnect. Others see status only. Super admin "View
  tenant" acts as owner.
- **One backend MCP client** (`modules/connected-apps/mcp-app.client.ts`): streamable HTTP,
  JSON-RPC `tools/call`, refresh token in one place, 401 → refresh once → else
  `needs_reconnect` + owner notification. Tokens only ever go to that provider's own hosts.
  No API-key route for any provider.
- **Our MCP tools for the page:** `list_connected_apps`, `get_connected_app`,
  `update_connected_app_settings` (switch, settings). Connect/disconnect needs the browser
  OAuth step, so MCP returns the page link for that.

### 3. Making videos
- Reuse `marketing_videos` with `template = 'heygen'` (new option fields: mode, avatar, voice,
  heygen template id, variables, HeyGen video id, credits used). Finished MP4 is downloaded to
  R2 and saved as a `marketing_materials` row, like the ffmpeg videos today, so it can be sent
  from Inbox, follow-ups and social posts.
- Modes (depends on what step 1 finds):
  1. **Product video** — product page button; script drafted from product details (English,
     editable), user picks avatar + voice from their HeyGen account.
  2. **Template video for a lead** — pick a HeyGen template, fill `{name}`, `{product}`, etc.
     from the lead. Batch for a list of leads only after a cost preview.
  3. **Video Agent** — one prompt, HeyGen makes the whole video.
- Before every render: show length estimate and credits estimate; user confirms. Batch needs
  a second confirm with the total.
- Render runs in the BullMQ videos queue: start via MCP, poll status with backoff, timeout,
  then download + store. Respects `DISABLE_BACKGROUND_WORKERS`.

### 4. Limits and access (set on the HeyGen card in Connected Apps)
- Per-member grant "Make HeyGen videos" (default off for agents, like upload grants).
- Org monthly cap on HeyGen minutes set by owner; render refused over the cap.
- Every render logged (who, mode, seconds, credits, lead/product) and shown in the card's
  activity log.

### 5. Our own MCP tools (owner rule: every feature on MCP, same permissions)
- `list_heygen_avatars` / `voices` / `templates`,
  `generate_heygen_video` (dryRun first: returns estimate; then confirm),
  `get_heygen_video_status`, plus the settings above (cap, grants).

### 6. UI text
- All strings in English; Hinglish/Hindi only in `frontend/src/i18n/app/*.ts` and the app
  export. Every setting has a web control (no MCP-only settings).

## Open questions for the owner
- Which mode first: product video, lead template video, or Video Agent?
- Which plan is the user on (Creator / Pro / Business)? Business credits cost about 2× per minute.
- Monthly minute cap default per org?
- Should agents be allowed to make videos, or owner/admin only?
