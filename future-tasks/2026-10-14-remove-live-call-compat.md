# Remove old-app live-call pairing fallback

**Due:** 2026-10-14 (5 days after build 30 went to every phone on 2026-10-10)

## Why it exists

A phone call reaches the server twice: a "live" row at hangup and the Android
CallLog row. From build 30 the app sends the CallLog row with
`liveFingerprint` (found by CallLog `_ID`, not by time), so the server keeps
one row per call exactly.

Builds ≤ 29 do not send it. For them the server pairs by order with a small
time bound (`COMPAT_LIVE_BEFORE_SECONDS` / `COMPAT_LIVE_AFTER_SECONDS`). That
bound is a guess and must not live on.

## Before removing — check

No phone is still on ≤ 29:

```sql
SELECT app_build, count(DISTINCT user_id)
FROM mobile_diagnostics
WHERE created_at > now() - interval '2 days'
GROUP BY 1 ORDER BY 1;
```

## What to remove

In `backend/src/modules/agent-reports/phone-call-events.service.ts`:

- `COMPAT_LIVE_BEFORE_SECONDS`, `COMPAT_LIVE_AFTER_SECONDS`
- `compatLiveForCallLog()` and its call in `absorbLiveIntoCallLog()` (keep the
  explicit `liveFingerprint` path)
- `attachLiveToEarlierCallLog()` and its call in `upsert()` (keep
  `callLogOwningLive()`)
- the constants' mirror in `backend/src/scripts/merge-live-call-duplicates.ts`
  (the one-time cleanup script can be deleted once it has been run)
- the "old builds" cases in
  `backend/src/modules/agent-reports/tests/phone-call-live-pairing.db.spec.ts`

Consider then also enforcing a minimum app build of 30 in the platform
mobile-app policy.
