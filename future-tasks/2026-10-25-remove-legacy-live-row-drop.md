# Remove the pre-32 live-row drop (due 2026-10-25)

**What:** `POST /agent-reports/phone-call-events/journal` skips `calllog:live:*`
rows from requests without an `X-App-Build` header (apps before build 32)
when that phone already syncs its CallLog (`PhoneCallEventsService.syncsCallLog`).

**Why it exists:** builds ≤31 on OPPO phones stamped the live hangup row with
the *previous* call's number (late CallLog write + a 90-second stale number),
creating fake "connected" calls. Build 32 fixes the number at the source and
sends `X-App-Build`.

**When to remove:** once every agent reports build 32+ on the Calls → Live
phone sync table. Delete the `legacyApp` block in
`agent-reports.controller.ts` and `syncsCallLog` in
`phone-call-events.service.ts`, then delete this file and its README row.
