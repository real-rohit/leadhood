# Meta engine, sales records and clean data: findings and plan

Date: 2026-11-24. Status: research and plan. Packages S1 to S4 and M0 to M5 in the implementation plan.
Basis: the live code (current `master` plus the chat brain v3 branch), Stone eXpert prod data, Meta's developer docs and current practice.

## 1. Short answer

Most of a "Meta engine" is already written: events to Meta on five channels, audiences, a campaign builder, an optimizer, lead scoring, an ad ROI screen. It is not producing results for one reason above all others: **Meta is almost never told about a sale.**

- Sales are recorded in WhatsApp groups and forms, without the amount, and often without a link to the lead.
- So the lead is rarely marked Won, no sale value exists, and Meta gets no "this lead bought, for this much".
- Meta therefore optimises for cheap conversations and form fills, not buyers.

The plan is in two halves that feed each other: **one clean sales record for every sale, linked to its lead and customer with value**, and **a Meta loop that reports those outcomes, builds audiences from real buyers, and learns which ads bring them.**

## 2. What is measured (Stone eXpert, prod)

| Finding | Number |
|---|---|
| Leads from Meta in the last 90 days | 1,202 (790 lead forms, 412 click-to-WhatsApp) |
| Of those, marked Won | **1** |
| Of those, reached Qualified / Visit Planned / Material Selection | 47 / 41 / 7 |
| All Won leads ever | 812, of which 1 has a Meta ad attribution and 0 have any event sent to Meta |
| Events sent to Meta since 31 Oct | 272: LeadSubmitted 161, Lead 63, HighIntent 26, Qualified + QualifiedLead 15, Disqualified 7, **Purchase 0** |
| Purchase records (`customer_purchases`) | 647, of which **2** have a value |
| Dispatch form entries (the real record of a sale) | 104: 84 linked to a lead; of those 62 are Won; 20 have no lead at all |
| The dispatch form's fields | block, quality, category, sqft, slabs, city, seller. **No rate or amount** |
| "WhatsApp Sales · Pending dispatch details" + "Field Sales Customer Data" entries | 132, none linked to a lead |
| Phone numbers with two or more leads | 2,251 (4,632 leads) |
| Audiences sync, optimizer, cost alerts | Not switched on |
| WhatsApp groups | 501 |

## 3. Why, in the code

Paths under `backend/src/`.

**Sales records**

| Cause | Where |
|---|---|
| A group or form entry links to a lead only by a phone question flagged "Link to lead"; a message with only a customer name is never matched | `modules/leads/form-lead-link.service.ts`, `operations/forms/form-lead-link.util.ts` |
| The group bot skips "customer" and "salesperson" lookup questions | `modules/evolution/utils/group-action-flow.util.ts` |
| A form cannot set the sale amount on the lead; the amount stays inside the entry | `modules/leads/leads.service.ts` (field map) |
| A linked sale entry does not make the lead Won or create a customer; a repeat sale links to the old Won lead and starts no new deal | `form-lead-link.service.ts` |
| Sale value is split across `leads.value`, `customer_purchases` (one per lead), proformas, trade deals and entry payloads; no single sales table | `schema/leads.ts`, `schema/documents.ts`, `schema/trading.ts` |
| The "mark as customer" tool over MCP passes no value | `modules/mcp/mcp-executor.service.ts` |
| One way of changing a stage writes no activity and no ledger outcome | `modules/inbox/services/action-card.service.ts` |
| Revenue is summed by stage **name** containing "won" | `modules/analytics/analytics.service.ts` |
| Phones are normalised four different ways; no lead-merge path re-points form entries | several |

**Meta**

| Cause | Where |
|---|---|
| Events go only for leads with an ad attribution row; sales recorded on another lead of the same person are invisible | `modules/meta-ads/meta-capi.service.ts` |
| Click-to-WhatsApp chats that arrive without a referral payload get a source but no attribution row, so no events and no ROI | `modules/evolution/services/conversation.resolver.ts` |
| Chat-ad channels send only LeadSubmitted, QualifiedLead, InitiateCheckout, Purchase: no junk signal, no visit | `modules/meta-ads/meta-capi.util.ts` |
| "Quality leads" optimisation is offered only for instant forms; WhatsApp ads optimise for conversations | `modules/meta-ads-manager/meta-campaign-builder.service.ts` |
| Only events from the last 7 days are sent, which drops slow sales | `meta-capi.util.ts` |
| Audiences: phone only, one lookalike made once, no buyer-value seed; the daily sync runs only after the owner saves the setting | `modules/meta-ads/meta-audiences.service.ts` |
| Optimizer: fixed rules per ad; nothing learns which creative brings qualified leads or sales | `modules/meta-ads-manager/meta-optimizer.util.ts` |
| No browser pixel on the hosted sites and catalog pages | none found |
| "HighIntent" is documented as off by default but defaults to on in code | `meta-capi.util.ts` |

## 4. What Meta supports (checked 2026-11-24)

| Fact | Source |
|---|---|
| For click-to-WhatsApp and other messaging ads, the Conversions API accepts LeadSubmitted, QualifiedLead and Purchase, keyed by `ctwa_clid` (never hashed) and the WhatsApp business account id | Meta: Conversions API for Business Messaging https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging |
| "Conversion leads" optimisation (optimise for a later CRM stage) works with instant-form lead ads; the CRM sends stage events back; the chosen stage should happen for roughly 1% to 40% of leads; about 3 to 4 weeks to full effect | Meta: Conversion Leads integration and FAQ https://developers.facebook.com/documentation/ads-commerce/conversions-api/conversion-leads-integration |
| Event match quality should be 6.0 or higher; more customer identifiers raise it; only matched events drive delivery | Meta: Conversions API best practices https://developers.facebook.com/documentation/ads-commerce/conversions-api/best-practices |
| Events should be recent (a vendor reports a 7-day limit on `event_time`) | Third party: https://github.com/oussch702/whatsapp-conversions-api |
| Broad targeting with many clearly different creatives, and clean conversion signals, matter more than narrow interests since the 2025-26 delivery changes | Agency write-ups, not Meta: https://www.socialmediaexaminer.com/facebook-ad-algorithm-changes-for-2026-what-marketers-need-to-know/ |

What this means here:

- Stone eXpert's Qualified stage is reached by about 4% of Meta leads, inside Meta's 1% to 40% band, so it is a usable optimisation target for form ads now.
- "Tell Meta what was discussed" is possible only as structured outcomes (qualified, bought, value, product family), not chat text. Meta does not take conversation content, and sending it would be a privacy problem.
- For WhatsApp ads there is no documented junk event. The lever is to send QualifiedLead and Purchase reliably and let Meta optimise toward them, where the ad account offers that goal. That must be verified on the real ad account before it is promised.

## 5. Design

### 5.1 Sales records

**One sales ledger.** A new `sales` table: one row per sale (not per lead), with lead, customer, date, value and currency, items (lot, sqft, rate), salesperson, status (booked, dispatched, paid), where it came from (form entry, proforma, trade deal, manual) and whether the value is exact or estimated. Proformas, trade deals, dispatch and order forms and "mark as customer" all write to it. `customer_purchases` and `leads.value` become views of it.

**Every sale reaches its lead.** When a sale entry arrives from a group or form:

1. Match by phone (one shared phone normaliser).
2. If there is no phone: match by customer name plus city, salesperson and recent chats, with a confidence. High confidence links by itself and says so in the group; otherwise the bot asks in the group for the number.
3. Whatever is still unmatched goes to an **Unlinked sales** list (web and mobile) where staff link it in one tap or create the customer.

**A sale changes the record.** On a linked sale: the lead becomes Won (a repeat sale opens a new deal on the same customer), the customer and its purchase history are updated, an `outcome` event with the amount goes to the experience ledger, and Meta gets a Purchase with the value.

**Capture the amount.** Add rate and amount to the dispatch and order forms. When the amount is missing, estimate it from the lot's price times sqft, mark it "estimated", and ask the salesperson to confirm.

**Backfill.** The existing sale-type entries (104 dispatch, 132 in two other forms) and the 647 purchase rows are matched and valued where possible, as proposals the owner approves, not silent edits.

### 5.2 Clean data

- Lost reasons become a fixed list (with "other" plus text), filled by the AI from the chat and confirmable.
- City, customer type and source are normalised values.
- Duplicate leads on one phone (2,251 phones) get a merge tool that re-points chats, entries, sales and attributions.
- Every stage change, whoever makes it, writes an activity and a ledger outcome.
- Revenue is computed from the sales ledger, never from stage names.
- Group chatter in groups without an action, photos of bills and voice notes are offered for structuring: the bot proposes "this looks like a sale / payment / dispatch" for a person to confirm.

### 5.3 Meta engine

A daily loop with four jobs.

**1. Tell Meta the truth, completely.**
- Purchase with value from the sales ledger, QualifiedLead / Qualified from the funnel, for every lead that came from an ad, on every channel.
- Attribution repair: the same person's other leads and deals carry the ad attribution; click-to-WhatsApp chats without a referral are recovered where the provider gives the click id.
- More identifiers (email where known) to raise match quality; a browser pixel on hosted sites and catalog pages.
- A health panel: events sent per stage per channel, match quality, what was not sent and why.

**2. Aim the ads at buyers.**
- Form ads: switch to the conversion-leads goal on the Qualified stage.
- WhatsApp ads: use the purchase or qualified-lead goal where the ad account offers it (to be verified); otherwise keep conversations but feed the events.
- Audiences switched on and rebuilt: buyers weighted by value, qualified leads, visitors; lookalikes refreshed; existing customers, lost and junk excluded.

**3. Learn which ads bring buyers.**
- Per ad and per creative: cost per qualified lead, per visit, per sale, and sale value, by product family and customer type.
- Weekly proposals: pause, move budget, refresh a tired creative, new creatives from the lots that actually sell and the lines the best sellers use.

**4. The owner stays in charge of money.**
- Publishing ads, budget changes and pauses are proposals with a one-tap approve, with before and after and undo. Auto-apply is a setting, off by default, with a daily limit.
- One "Meta engine" page: what Meta was told this week, lead quality and ROI by ad, and the proposals waiting.

## 6. Packages (added to the implementation plan)

| ID | Package | Delivers | After |
|---|---|---|---|
| S1 | Sales ledger | `sales` table; writers from proformas, trade deals, forms, mark-as-customer; lead Won / new deal / customer update; ledger outcome with amount; revenue from the ledger; web and mobile sales list; MCP | P1 |
| S2 | Link every sale | Name + context matching with confidence; group bot asks for the number; customer and salesperson lookups filled by the bot; Unlinked sales list (web + mobile); lead merge that re-points everything; backfill proposals | S1 |
| S3 | Capture the amount | Rate and amount on sale forms; estimate from lot price × sqft; confirm prompts; value on "mark as customer" over MCP | S1 |
| S4 | Clean data | Fixed lost reasons, normalised city / type / source, one phone normaliser, stage-change logging everywhere, duplicate report and merge UI, structuring proposals for free-text group messages | S1 |
| M0 | Meta signals complete | Purchase with value from the sales ledger; attribution carried across a person's leads; referral-less click-to-WhatsApp recovery; more identifiers; fix the HighIntent default; signal health panel | S1 |
| M1 | Aim at buyers | Conversion-leads goal for form ads; verify and use purchase / qualified goals for WhatsApp ads; campaign builder options; migration guide for running campaigns | M0 |
| M2 | Audiences | Switch on; value-weighted buyer seed, qualified and visitor seeds, junk and customer exclusions, refreshed lookalikes, email identifiers; per product family | M0 |
| M3 | Creative learning | Outcomes per creative; weekly report; creative proposals from selling lots and top-seller lines | M0 |
| M4 | Meta engine loop and page | Daily loop, proposals with approve / undo, auto-apply setting with limits, the owner page, MCP, hints, i18n, mobile approvals | M1, M2, M3 |
| M5 | Pixel on hosted pages | Browser pixel with consent on sites and catalog pages, view and enquiry events deduplicated with server events | M0 |

All of it stays behind settings that are off by default. Nothing changes the ad account or spends money without the owner.

## 7. Questions for the owner

1. Which forms record a sale? (Proposed: "New Form For Dispatch to customer", "WhatsApp Sales · Pending dispatch details", "Order Booking (SRS Orders)".)
2. May the bot mark a lead Won by itself when a sale entry is linked, or should a person confirm each one?
3. May budget moves and pauses ever apply by themselves, and up to how much per day? (Proposed: never at first.)
4. Is it fine to send the sale amount to Meta? (It improves optimisation; Meta receives the number, not the customer's details beyond the hashed phone it already gets.)
