# Meta signals dry run: Stone eXpert (package M0)

Date: 2026-11-24. Read-only SQL on prod (`set default_transaction_read_only=on`), main org only.
Counts only: no names, phones or ids. Window: the last 90 days (2026-08-26 to 2026-11-24).
Nothing was sent to Meta.

## How it was counted

The `sales` table (S1) is not on prod yet, so a sale is approximated the way S1's own dry run did:
an entry of one of the three sale forms ("New Form For Dispatch to customer", "WhatsApp Sales ·
Pending dispatch details", "Order Booking (SRS Orders)"), else a `customer_purchases` row, else a move
to a Won stage. Qualified = first move to a stage that counts as qualified (or Won); visit = an entry of
the Ad ROI visit form. The ad click is the lead's own attribution, else the M0 person rule (earlier deal
in the `previous_lead_id` chain, same customer, same phone of 10 digits on at most 5 leads) with a click
at most 90 days older than the lead. Stage moves are read from `toStageId` only (the description
fallback of the lead funnel is left out), so stage counts may be slightly low.

## Purchase (sales)

| Sales in 90 days | Count | With an amount |
|---|---|---|
| On a lead with its own ad click (lead forms) | 3 | 0 |
| On a lead whose person clicked an ad on another lead (same phone, lead forms) | 1 | 0 |
| On a lead with no ad click at all (not from ads, as far as the data shows) | 118 | 1 |
| Not linked to any lead | 87 | 0 |
| **Total** | **209** | **1** |

- With M0, **4** sales would become Purchase events (3 own, 1 through the person rule), all on the
  lead-form channel. **None has an amount**, so all 4 wait as "no amount" until S3 adds amounts (exact or
  estimated). M0 never sends a Purchase with a made-up value.
- None of the 4 happened in the last 7 days, so a catch-up today sends **0** Purchases: Meta refuses
  events older than 7 days.
- **Lost to missing attribution:** 87 sales have no lead (S2's linking work); 118 are on leads with no
  ad click. 0 sales are on leads that are marked as from Meta but have no click.
- Click-to-WhatsApp: **0** sales on ad-clicking people in 90 days.

## QualifiedLead / Qualified

| Channel | Own click | Through the person rule | Since CAPI was on (31 Oct), own + person | Actually sent since 31 Oct |
|---|---|---|---|---|
| Lead forms (Qualified) | 301 | 83 (81 same phone, 2 earlier deal) | 15 | 8 |
| WhatsApp ads with a click id (QualifiedLead) | 10 | 1 (same phone) | 9 | 7 |
| WhatsApp ads without a click id | 14 | 0 | 14 | 0 |

- Most of the 301 lead-form qualifications happened before the Conversions API was switched on, so they
  were never sendable. Since 31 Oct, 15 lead-form and 9 WhatsApp qualifications had a click; 8 and 7
  were sent. The gap (about 9) is what the hourly catch-up and the person rule close from now on.
- **14** qualified WhatsApp ad chats had no click id; **11** of them were qualified within 7 days of the
  ad chat, so "Report ad chats without a click id" (hashed phone + Page id) could report them, in the
  countries where Meta supports that path.
- 45 qualified leads are marked as from Meta (lead source) but have no attribution row at all.
- Inside the last 7 days (what a catch-up could still send today): 5 lead-form, 2 WhatsApp with a click
  id, 6 WhatsApp without a click id and 3 through the person rule (some of these may already be sent).

## Visit

| Channel | Own click | Person rule | Sent |
|---|---|---|---|
| Lead forms (Visit) | 3 | 0 | 0 |
| Chat ads | n/a: Meta has no visit event for business messaging | | |

40 visits were on leads with no ad click. None of the 3 ad-lead visits is inside the last 7 days.

## Events actually sent in the last 90 days

| Channel | Event | Sent |
|---|---|---|
| WhatsApp ads | LeadSubmitted | 161 |
| WhatsApp ads | QualifiedLead | 7 |
| Lead forms | Lead | 63 |
| Lead forms | Qualified | 8 |
| Lead forms | HighIntent | 26 |
| Lead forms | Disqualified | 12 |
| Any | Purchase | **0** |

## Ad chats without a click id (where they come from)

Stored DoubleTick webhooks (`whatsapp_webhook_logs`, kept since 2026-10-15) were read for the 333
click-to-WhatsApp referrals of the last 90 days that were saved without a click id:

- All come from the one DoubleTick number. 165 referrals of the same number carry `ctwa_clid`.
- Meta itself sent no click id for them: the referral object has `source_id` (the ad), `source_url`,
  headline and media, but no `ctwa_clid`. Most of them (898 of the 1,109 such payloads) have a `wa.me`
  source URL; payloads with a click id have `fb.me` or `instagram.com` URLs.
- Only **4** of the 333 can be recovered: another payload of the same person and the same ad carried
  the click id. M0 recovers those from the webhook log (`recoverClickIds`, hourly for the last 8 days,
  90 days in a catch-up). The DoubleTick normalizer now also reads `referralObject` and Meta's own
  `entry[]` envelope, where some payloads carry the click id.
- The rest are marked "ad chat, click unknown": counted in the health panel, not sendable by click id.

## What could not be checked

- Whether Meta accepts the hashed-phone path for WhatsApp events for this ad account and country (no
  token; Meta says it works only in some countries).
- Event match quality: Meta shows it only for web events, in Events Manager.
- Real values: the sale forms have no amount, so every Purchase would wait for S3.
