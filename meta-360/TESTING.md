# Meta 360 — testing

Two parts: the automated suite (no real Meta call, safe to run any time) and the owner's checklist
for the first test with real Meta assets.

## 1. Automated suite

Files in `backend/src/meta360/`:

| File | Needs | What it proves |
|---|---|---|
| `app-boot.spec.ts` | local Postgres + Redis URLs in the environment | The whole backend starts: every module file loads, every import resolves, every provider gets its dependencies. This is the check that would have caught the circular import that broke prod, and it caught `MetaLeadgenModule` not finding `MetaAdsGraphClient`. |
| `meta360-flow.db.spec.ts` | local Postgres with migrations 0316, 0320, 0322, 0328 | The full loop on a real database with Meta answered by a stand-in (see below). |
| `meta360-webhook-signature.http.spec.ts` | nothing | Messenger and Instagram webhook signature over real HTTP, on the exact bytes Meta signs. |
| `fake-meta-graph.ts` | — | The stand-in for graph.facebook.com. Records every call (path, token, body). Nothing leaves the laptop. |

### Run it

From `backend/` (one run at a time on this laptop; take the lock first):

```bash
until mkdir /tmp/ventaiq-tsc.lock 2>/dev/null; do sleep 20; done
DB="postgresql://<local user>:<local password>@localhost:5433/whatsapp_crm"   # same value as DATABASE_URL in backend/.env
LC_ALL=C DISABLE_BACKGROUND_WORKERS=true NODE_OPTIONS=--max-old-space-size=4096 \
META360_TEST_DATABASE_URL="$DB" META_LEADGEN_TEST_DATABASE_URL="$DB" META_CAPI_TEST_DATABASE_URL="$DB" \
node --env-file=.env node_modules/.bin/jest --watchman=false --runInBand --forceExit \
  src/meta360 src/modules/meta-leadgen src/modules/meta-ads src/modules/meta-connection \
  src/modules/social/accounts src/modules/instagram/controllers src/modules/messenger
rmdir /tmp/ventaiq-tsc.lock
```

- Local database only (`localhost:5433`). The flow spec writes two test organizations and deletes
  them at the end; the boot spec only builds the app and never opens a queue worker.
- Without `META360_TEST_DATABASE_URL` the flow spec is skipped; without `DATABASE_URL`, `REDIS_URL`
  and `JWT_SECRET` the boot spec is skipped. The signature spec always runs. A skipped spec is not
  a passed one: check the "skipped" count.
- A new local database needs the four migrations first. They are `IF NOT EXISTS`, so running the
  SQL files by hand is safe:
  `0316_meta_business_connections`, `0320_meta_leadgen`, `0322_meta_capi_realtime`,
  `0328_meta_webhook_routing_idx` (in `backend/src/core/database/migrations/`).
- Type check: `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p tsconfig.json`.

### What each test in the flow spec proves

**Connect once**
- Sign-in lists the Page, Instagram account, ad account, WhatsApp number, catalog and dataset; no
  token is returned to the browser.
- Saving writes one `meta_business_connections` row (ticks saved, tokens encrypted), a Messenger
  inbox for the Page, an Instagram account, the WhatsApp number, and switches Meta Ads on with the
  ad account, Page, dataset and catalog. No token is pasted anywhere.
- The Page is subscribed to messages and `leadgen` with its own Page token.

**Which token is used**
- An org that never used Connect Meta keeps its old token for ads, leads, Page, Instagram and
  WhatsApp.
- After Connect Meta, that sign-in's token wins for every purpose.
- Token marked invalid → every reader goes back to the old token. Business token expired → its
  Page tokens still work, the rest goes back to the old token.

**Lead form → lead**
- A `leadgen` webhook becomes one queue job (job id = leadgen id), the lead is read from Meta with
  the Connect Meta Page token, and a CRM lead is created with source `meta_form`, its chat, the
  routing rules, no task, and the first WhatsApp message.
- The attribution row has ad, ad set, campaign, Page, `ingest_status = created`, quality flags and
  the auto-reply result.
- Meta's webhook retry and the hourly poll create nothing new.
- The same person filling the form again joins the same lead, is flagged `duplicate`, and gets no
  second message.
- Meta's test lead is stored with its flags and makes no lead.
- A lead Meta cannot hand over yet fails the job, so the queue retries it.

**Conversions API**
- `Lead` is sent once to the dataset, with the Connect Meta token, the leadgen id as a number, and
  event id `lead_ads:<lead id>:lead`. A second run sends nothing.
- Stage → Qualified sends `Qualified`. PI sent → `InitiateCheckout`, PI accepted → `Purchase`,
  payment → `AddPaymentInfo`, each with the right value and the PI's currency (USD in the test).
- A repeat order is its own `Purchase` (INR in the test). A send Meta refuses is retried on the
  next run and never doubled.
- `meta_capi_events` holds every event once with value and currency.
- An old CRM lead that fills a form gets no `Lead` event, but its later stages are sent.
- A lost ad lead sends `Disqualified`. A lead that is not from an ad queues nothing.

Limits of the suite: stage moves, PI rows and payments are written straight to the database and
the same in-process signal is raised that the app raises; the PI screens themselves are not
driven. Queue jobs are captured and handed to the worker's handler by the test, so the 45-second
delay and BullMQ itself are not exercised. Messenger / Instagram / website / click-to-WhatsApp
Conversions API events are covered by the unit specs in `src/modules/meta-ads`, not by this flow.

## 2. Owner checklist — first test with real Meta

Use test assets only: a test Page, a test Instagram professional account linked to that Page, a
test ad account, a test lead form on the test Page, and the WhatsApp test number. Do it on a test
organization, not Stone Expert.

Before you start
- [ ] Backend deployed with migrations 0316, 0320, 0322, 0328 (check the boot log).
- [ ] Server has `META_APP_ID`, `META_APP_SECRET`, `META_UNIFIED_CONFIG_ID` (2478992035963463),
      `META_WEBHOOK_VERIFY_TOKEN`, `SOCIAL_TOKEN_ENCRYPTION_KEY`.
- [ ] Meta app dashboard → Webhooks → Page: callback URL is the Messenger webhook, and the
      `leadgen` field is subscribed (next to messages and feed).
- [ ] `META_WEBHOOK_SIGNATURE_MODE` is `log` for this first test.

A. Connect
- [ ] Social → Settings → Connect Meta → Continue with Facebook, pick the test business.
- [ ] Tick the test Page, Instagram account, ad account, WhatsApp number, catalog, dataset → Save.
- [ ] Status card shows Connected, the business name, and each asset by name. No warning lines.
- [ ] Meta Ads page shows the ad account as connected with no token pasted.
- [ ] Meta Ads → Sync now works and shows the test campaign.

B. Messages and signature
- [ ] Message the test Page from a personal Facebook account → the chat appears in the Inbox.
- [ ] DM the test Instagram account → the chat appears in the Inbox.
- [ ] Database: `select event_type, processing_status, error from messenger_webhook_logs order by
      created_at desc limit 20;` shows no `signature_rejected` row for these messages. Same check
      on `instagram_webhook_logs`. Only when both are clean for a day, set
      `META_WEBHOOK_SIGNATURE_MODE=enforce`.

C. Lead form
- [ ] Meta Ads → Settings → Leads from Meta forms: turn on "Create leads", choose the test number
      and the first message (an approved template for a Cloud API or DoubleTick number).
- [ ] The card shows the Page as subscribed (no error under it).
- [ ] Open Meta's Lead Ads Testing Tool, choose the test Page and form, press Create lead.
      Expected: no lead in the CRM (Meta's test lead is skipped on purpose); the settings card
      counts 1 "skipped" within a minute. This proves the webhook arrives.
- [ ] Press "Preview form" in the tool and submit the form with your own name and phone number
      (or run a small test ad). Expected within a minute: a new lead with source Meta form, the
      ad / campaign on the lead, an Inbox chat with the form answers as a note, and the first
      WhatsApp message on your phone.
- [ ] Submit the same form again with the same phone: no second lead, no second message.
- [ ] Reply on WhatsApp: the AI answers (on an AI-active number).

D. Conversions API
- [ ] Meta Ads → Settings → Conversions API: dataset filled in by the sign-in, paste the Test
      event code from Events Manager → Test events, send the test event (the button on that card,
      or MCP `send_meta_capi_test`) → it shows in Events Manager.
- [ ] Turn the Conversions API on, "Send in real time" on.
- [ ] With the lead from step C: within about 2 minutes Events Manager shows `Lead`.
- [ ] Move the lead to a qualified stage → `Qualified` within about 2 minutes.
- [ ] Create a PI for the lead and send it → `InitiateCheckout` with the PI total and currency.
- [ ] Mark the PI accepted → `Purchase` with the same total and currency.
- [ ] Add a payment → `AddPaymentInfo` with the amount.
- [ ] Meta Ads → Conversions API status: sent counts match, nothing failed or blocked.
- [ ] Remove the Test event code when done (events with a test code are not used for ads).

E. After the test
- [ ] Meta Ads dashboard shows revenue / ROAS for the test campaign after the next hourly sync.
- [ ] Disconnect Meta on the test org and confirm the banner asks to reconnect; reconnect works.
- [ ] Note anything that did not match this list, with the time, so the logs can be checked.
