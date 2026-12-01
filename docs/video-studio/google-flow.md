# Video Studio → Google Flow in the member's own Chrome

Owner ask (2026-11-11): Veo API clips are too expensive; the owner already pays for a Google AI plan
that includes Google Flow, and we have our own Chrome extension. So B-roll can be made in Flow by the
VentaIQ Capture extension (1.10.0+) with the member's own Google credits.

## Pieces

| Piece | Where |
| --- | --- |
| Provider `flow` ("Google Flow (your Chrome)", 0 USD in the price table) | `backend/src/modules/video-studio/providers/flow.provider.ts`, `price-table.ts` |
| Jobs, batches, cap, log, upload, expiry | `backend/src/modules/video-studio/flow/studio-flow.service.ts` (+ `.util.ts`), table `studio_flow_jobs` (migration 0368) |
| Chrome routes (signed, DeviceAuthGuard) | `flow/studio-flow-device.controller.ts` → `/api/device/flow/*` |
| Web routes | `flow/studio-flow.controller.ts` → `/api/video-studio/flow/*`, `PUT /api/video-studio/projects/:id/broll/import-flow` |
| Device port (no module import between Studio and AI Employees v2) | `flow/studio-flow-device.port.ts`, `ai-employees/device/device-flow.adapter.ts` |
| MCP | `studio_flow_status`, `studio_flow_jobs`, `studio_flow_cancel_job`, `studio_import_flow_clip`; `studio_regenerate_broll` takes `provider: flow` |
| Switches | Super Admin module `videoStudioFlow` (default on, env `VIDEO_STUDIO_FLOW`), `settings.videoStudio.flow` |
| Extension | `extensions/ventaiq-capture/agent/flow-page.js` (all selectors), `agent/flow-runner.js`, panel cards |
| Web UI | Studio → Settings → Google Flow card; provider picker; editor swap picker → Import from Flow |

## Rules

- A batch (all Flow clips of one AI edit, 15 min window) waits for the person's own click on the
  Chrome panel's confirm card. No AI, MCP call or web button can confirm it.
- Daily cap per member (India day), editable 1–100; jobs over it end with `daily_cap`.
- One running job per device (`leaseNext`), 20 min lease kept alive by every step.
- The B-roll row stays `generating`; the AI edit does not wait for it. When Chrome reports back, the
  Flow service calls `StudioBrollService.poll` itself, so a clip confirmed hours later still lands on
  the timeline. An unconfirmed / failed job → the slot's product photo (normal fallback).
- Never a silent switch to paid Veo: the paid Veo API is tried after Flow only with `fallbackToVeo`.
  `preferWhenOnline` makes the planner pick Flow while the video owner's Chrome is online.
- The extension never opens accounts.google.com or touches a password; a sign-in page ends the job
  with `signed_out` ("Sign in to Flow in Chrome").

## Owner checks (local only)

1. Load the new extension (Developer mode → Load unpacked, or the 1.10.0 zip), sign in to VentaIQ,
   Settings → Connect this browser.
2. In the same Chrome, sign in to flow.google.com yourself.
3. Studio → Settings → Google Flow: on, your Chrome shows online. Pick provider "Google Flow (your
   Chrome)" (or keep "prefer when online").
4. Run the AI edit (or Regenerate one B-roll clip): the panel shows "Make N in Google Flow?" → Allow
   Google Flow → Yes. Watch the steps; the clip lands on the timeline.
