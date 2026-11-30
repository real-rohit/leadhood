# VentaIQ bridge SDK (custom dashboards and widgets)

Contract version **2** (2026-11-17). Stable: additive changes only. Pages check
`window.ventaiq.version >= 2` before using the v2 calls.

A custom dashboard (and a Widget Studio widget) is one HTML page that runs in a sandboxed
`srcdoc` frame with **no network of its own**. Every call is a `postMessage` to the VentaIQ page
around it (web), or the `VentaiqBridge` channel (Android WebView). The host calls the API with the
**viewer's own session**: the viewer's role and permissions decide what a page may read and change.

The shim is `frontend/src/components/custom-dashboards/runtime.ts` (`SHIM`), copied to
`mobile/assets/dashboard_runtime.js` by `node scripts/export-dashboard-runtime.mjs`.
The web host is `DashboardFrame.tsx`; the server end is
`POST /custom-dashboards/:id/tools/:name` (`mcp-dashboard-bridge.controller.ts`).

## 1. Calls

All calls return Promises. Errors reject with a `BridgeError` (section 4).

| Call | Since | What it does |
| --- | --- | --- |
| `ventaiq.callTool(name, args)` | 1 | Runs any VentaIQ MCP tool as the viewer (read, create, update, delete). Resolves with the tool's structured result. |
| `ventaiq.mutate(name, args, opts?)` | 2 | A write with optimistic UI, a host toast and optional Undo. See 1.1. |
| `ventaiq.subscribe(entity, handler, opts?)` | 2 | Live changes for an entity type. Returns an `unsubscribe()` function. See section 2. |
| `ventaiq.unsubscribe(entity, handler?)` | 2 | Stops one handler (or every handler of that entity). |
| `ventaiq.live(entities, load, opts?)` | 2 | `load()` now, then again (debounced) on every change of those entities and on `resync`. Returns `stop()`. |
| `ventaiq.connection()` / `ventaiq.onConnection(fn)` | 2 | `"live"` or `"offline"` (realtime link); `fn(state)` on every change. Returns `off()`. |
| `ventaiq.db.get / set / list / remove` | 1 | Dashboard's own small store (settings such as a rate master). Writes: owner / admin / manager. |
| `ventaiq.download(filename, data, type)` | 1 | Saves a file for the viewer. |
| `ventaiq.user()` | 1 | `{ userId, name, role, canEdit }`. |
| `ventaiq.open(page, filters)` | 1 | Opens a VentaIQ screen already filtered (`leads`, `lead`, `tasks`, `task`, `chat`, `form`, `product`). |
| `ventaiq.onBack(fn)` | 1 | Android Back goes back inside the page first. |
| `ventaiq.version` | 2 | `2`. |

`window.claude.use("mcp" | "db" | "downloads" | "user")` and `window.openai.callTool` are the same
bridge under the Claude-artifact and ChatGPT Apps names (unchanged).

### 1.1 `mutate(name, args, opts)`

```js
await ventaiq.mutate("update_lead", { leadId, stageId }, {
  optimistic() { row.stage = stageName; render(); return () => { row.stage = old; render(); }; },
  undo: { tool: "update_lead", args: { leadId, stageId: oldStageId } },  // or (result) => ({ tool, args })
  label: "Stage changed",          // toast text; default "Saved"
  onUndo() { load(); },            // after the host ran the undo
  silent: false,                   // true = no toast
});
```

- `optimistic()` runs at once; the function it returns (if any) runs when the call fails.
- On success the host shows a short toast (`label`) with **Undo** when `undo` is given (about 6 s).
  Undo is the viewer's own tap in VentaIQ, so it may run a confirm-guarded tool (for example the
  delete that undoes a create) without a second "Allow?" box.
- On failure the host shows the error in plain words and the Promise rejects with the
  `BridgeError`; the page needs no error toast of its own.
- Resolves with the tool's result, like `callTool`.

Undo pairs that work today: update → the same update with the old values; create → the matching
`delete_*` with the new id; `delete_ops_form_submission` → `restore_ops_form_submission`;
`delete_product` → `restore_product`.
Hard deletes with no restore tool get no Undo (the "Allow?" box is the safety).

### 1.2 Approval

Tools that delete or cannot be undone (`destructiveHint`, or a tool that needs `confirm`) first
answer `needs_approval`. The **host** (never the page) shows an "Allow?" box naming the action in
plain words; on Allow it calls again with `approved: true`. `confirm: true` sent by a page never
counts. If the viewer says no the call rejects with `{ code: "declined" }`.

## 2. Realtime

```js
const off = ventaiq.subscribe("lead", (e) => {
  if (e.action === "resync") return load();          // reconnect / tab back: reload everything
  if (e.action === "deleted") removeRow(e.id); else refreshRow(e.id);
}, { id: optionalRecordId });
```

`ChangeEvent`:

```ts
{
  entity: Entity;            // see below; "*" in subscribe() = every entity
  id: string | null;         // record id (null on resync)
  action: "created" | "updated" | "deleted" | "resync";
  at: string;                // ISO time on the server
  by?: string | null;        // userId who made the change (null = system / AI)
  data?: Record<string, string | number | boolean | null>; // small hints: formId, leadId, stageId, status…
}
```

Entities: `lead`, `note`, `task`, `followup`, `conversation`, `message` (a new chat message;
`data.conversationId`, also sends `conversation` updated), `customer`, `product`, `ops_entry`
(an ops form entry / slip; `data.formId`), `ops_form`, `notification`, `escalation`, `enquiry`,
`proforma`, `broadcast` (created / status changed; `data.status`), `dashboard_data` (this
dashboard's `db` store; `data.collection`).

`id: null` with `data.count` means many records of that entity changed at once (an import, a bulk
reassign): reload the list.

Rules:

- The event says **what** changed, not the new record: re-read with the tool you already use.
  Treat it as a hint and debounce (`live()` does this, 400 ms).
- Scope: events go only to members of the record's organization, and an **agent** only gets events
  for records assigned to them or changed by them; owner / admin / manager get the org's events.
  The data tools still decide what a re-read returns.
- **resync**: sent after the realtime link reconnects and when a hidden tab becomes visible again
  after missing events. Reload everything on it. While the tab is hidden the host holds events.
- Your own writes come back as events too (they confirm the optimistic change).
- No polling needed. `live()` also reloads every 5 minutes as a safety net, and every minute on a
  host with no live link (an Android app older than this contract answers `subscribe` with an error).
- Every writer is covered: Postgres triggers (migration 0393) NOTIFY on each committed write to
  leads, lead notes, chats, new messages, tasks, follow-ups, form entries, customers, proformas and
  broadcast status, whoever wrote it (app, MCP, inbound WhatsApp / Instagram / email, task engine,
  follow-up runs, AI employees, IndiaMART / Meta pulls, broadcast worker). The HTTP interceptor and
  the MCP executor add who did it (`by`), products, enquiries, escalations, notifications and the
  dashboard store. Changes are coalesced per record for 250 ms; more than 40 of one entity in that
  window become one `id: null` event.
- Web and the Android app both forward events (Android over the app's own socket, held while the
  app is in the background).

Socket wire format (host side only): socket.io event `record:changed`, payload = `ChangeEvent`
without `resync`. Server side: code emits raw `record.change`; `RecordChangeService`
(`backend/src/infrastructure/realtime/record-change.service.ts`) LISTENs on `vq_record_changed`,
coalesces and emits `record.changed`, which the gateway sends.

## 3. Widgets (React, inside the Desktop)

`frontend/src/lib/live/live-bus.ts`:

```ts
import { vq, useLiveInvalidate } from '@/lib/live/live-bus';
const off = vq.subscribe('task', (e) => …);   // same ChangeEvent, same resync rules
vq.unsubscribe('task', handler);
useLiveInvalidate(['task', 'followup'], [['desktop-widgets', 'tasks-today']]); // react-query refetch
```

A Widget Studio widget that runs as HTML in a frame uses the page SDK above unchanged.

## 4. Errors

Every rejection is `{ code, message, retryable? }`:

| code | When |
| --- | --- |
| `not_allowed` | The viewer's role may not use this tool (or it is off for the org). Hide that card. Also sent as `reason: "blocked_by_policy"` for Claude-artifact code. |
| `declined` | The viewer said no in the "Allow?" box. |
| `needs_approval` | (v1 name of `declined`; still accepted.) |
| `unknown_tool` | No such MCP tool. |
| `tool_error` | The tool refused (validation, not found…); `message` is for people. |
| `invalid_argument` | Bad call from the page. |
| `needs_reauth` | Session expired; the host signs the viewer in again. |
| `server_unavailable` | Network / server down; `retryable: true`. |

## 5. Patterns new dashboards use by default

- **Edit in place**: a table cell turns into an input on click; Enter / blur → `mutate(update_*)`
  with optimistic value and Undo with the old value; Esc cancels.
- **Quick add**: a one-line form above a list → `mutate(create_*)`, the row shows at once
  (greyed until saved), Undo deletes it.
- **Inline status**: a status / stage chip opens a small menu → `mutate(update_*)`.
- **Live**: `ventaiq.live(["lead"], load)` instead of timers.
- Writes only on a viewer's click, never on page load. Pass `externalRef` on creates when the
  tool takes one, so a double click saves once.
