# Meta Tech Provider — context and decisions

Goal: VentaIQ becomes a Meta **WhatsApp Tech Provider**, so client businesses connect their own WhatsApp Business number to VentaIQ with one "Connect WhatsApp" button (Embedded Signup) and VentaIQ sends/receives through the official **WhatsApp Cloud API**.

## Meta-side setup (done in the browser with the owner)

| Item | Value / status |
|---|---|
| Business portfolio | **Stone Expert**, ID `111429131792519` (was the empty "Shree Ram Stone" portfolio, created 2022, renamed) |
| Legal entity | STONE EXPERT, partnership, GSTIN 08AFJFS3254C1Z1, Khasra No 458, 241/10, Makrana Road, Khatoli, Kalidungri, Kishangarh, Ajmer, Rajasthan 305801 |
| Portfolio admins | "Shree Ram Stone" FB account + **Ankit Singhal** (personal FB `ankit.singhal.334212`, partner on GST) |
| Primary page | Stonexpert, page ID `933579259829778` |
| Website | https://www.stoneexpert.in (business), https://ventaiq.in (product) |
| Meta app | **VentaIQ**, App ID `2186641002210322`, use case "Connect with customers through WhatsApp", marked **Tech Provider** (irreversible) |
| Business verification | ✅ **Verified** (13 Oct 2026) — identity route, Ankit's passport, matched GST public record. Meta replaced business phone with the GST record's +91 80057 89940 |
| Access verification | ⏳ **Submitted 15 Oct 2026, in review** (Meta follows up within 5 days). SaaS Platform; "manages multiple portfolios" = No; website ventaiq.in. Deadline was 14/12/2026 |
| Legal pages | ✅ live: https://ventaiq.in/privacy, /terms, /data-deletion (master 4e9fda089) |
| App Review | ❌ not submitted — needs the features in `01-plan.md` + 2 screencasts |

### Do not touch
- Portfolio **"Shree Ram Stone & Company"** (verified, has a live WhatsApp number on **AiSensy** credit line). Never register that number on our app — one number can only be on one API host.
- Portfolio **"Shree Ram Stones"** (verified, owns existing apps SRS, Lead, N8N, CampaignDroid, Leads API used by the CRM lead sync).
- The other apps on the developer account.

## Decisions
- **VentaIQ under Stone Expert** (not under the already-verified "Shree Ram Stones") — owner wants VentaIQ legally tied to Stone Expert.
- **Build in dev mode first.** Meta's free test number + Embedded Signup for people with a role on the app work before App Review. App Review screencasts are recorded from dev mode.
- **New provider `meta_cloud`** alongside `evolution` (unofficial) and `doubletick` (BSP), modelled on DoubleTick because it is the existing WABA-style provider. Inbox / leads / AI pipeline stay unchanged.
- **Phase 1 = App Review slice only** (connect, send/receive, templates). Broadcasts, follow-up campaigns, IndiaMART welcome on `meta_cloud` = phase 2.
- Tokens stored in `whatsapp_instances.metadata` like the DoubleTick api key today (encryption at rest = phase 2).

## Things Claude cannot do in the browser (owner does them)
Grant admin access, accept Meta terms, enter GSTIN / ID numbers, upload ID documents, solve CAPTCHAs, press final Submit on Meta forms.

## Drafted texts for Meta forms
App description, permission descriptions (`whatsapp_business_messaging`, `whatsapp_business_management`), data-handling answers and screencast scripts: see `03-meta-form-texts.md`.

## Embedded Signup version — use v4 (checked against Meta docs 2026-10-15)
- Meta deprecated Embedded Signup **v2 on 15 Oct 2026**. v4 is current.
- v4 is chosen by the **login configuration** (selecting products sets v4). In code, `FB.login` `extras` carries only `setup: {}` — no `sessionInfoVersion` / `version` (those are v2/v3).
- Message event `WA_EMBEDDED_SIGNUP`: success events `FINISH`, `FINISH_ONLY_WABA`, `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, `FINISH_OBO_MIGRATION`, `FINISH_GRANT_ONLY_API_ACCESS` with `data.{phone_number_id, waba_id, business_id}`; `CANCEL` with `current_step` (abandoned) or `error_message/error_code` (user-reported error). Code from the login callback lives **30 s**.
- Config must be a **custom** configuration with login variation **"WhatsApp Embedded Signup"** + products. That variation did not appear for our app because the WhatsApp product is not activated yet (App → Use cases → Connect on WhatsApp → Customize → Tools asks to pick the portfolio and accept *Facebook Terms for WhatsApp Business* + *Meta Hosting Terms for Cloud API* — owner must accept). The template config `969005062314268` is a stop-gap with 60-day tokens.
- Token expiry: Facebook Login for Business system-user tokens default to never expiring; the 60-day expiry comes from the template. Still build a reconnect path — Meta can invalidate a token (e.g. password change / revoked access).
- Docs: developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/{implementation,versions}
