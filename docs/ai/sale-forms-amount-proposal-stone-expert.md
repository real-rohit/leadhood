# Sale forms: rate and amount questions — proposal for Stone eXpert

Date: 2026-11-24. Package S3. **A proposal for the owner; nothing on prod was changed.** Each change below
is what the "Add rate and amount questions" button (form editor → Records a sale, or MCP
`add_sale_form_amount_questions`) would do once the sales ledger is on and the form is marked "records a
sale". Questions were read from prod read-only (`ops_forms.fields`).

Why: the sales are recorded in these forms, but none of them asks for a rate or an amount. S1's dry run
found 0 of 818 candidate sales with a value; Meta cannot be told what a sale was worth.

What the button never does: it does not remove, rename or re-key any question, makes nothing required
(a group entry is never held up for the rate), and changes no old entry. Old entries keep their answers.

## 1. New Form For Dispatch to customer (`cf32612a-b3f6-464c-89c5-6a05ba6b5ee7`, 104 entries)

**Sale mapping** (Settings → Sales → this form, "Entries of this form are sales"):

| Sale part | Question key | Question |
|---|---|---|
| Customer | `name_of_new_client` | Name of new client |
| Phone | `client_contact_number` | Client Contact Number |
| Product | `quality` | Quality (lookup) |
| Lot reference | `block_number` | Block Number (lookup) |
| Family | `categorys` | Categorys |
| Quantity | `square_feet_at_dispatch` | SQUARE FEET AT DISPATCH |
| Fixed unit | `sqft` | — |
| Date | `dispatch_kab_hoga` | Dispatch Kab hoga ? |
| Salesperson | `kisne_sold_karwaya` | Kisne SOLD Karwaya |
| City | `city` | City |
| Status of new entries | `dispatched` | — |
| Currency | `INR` (fixed) | — |
| Rate / Amount | `sale_rate` / `sale_amount` | added below |

**Questions added right after "SQUARE FEET AT DISPATCH":**

| Key | Label | Type | Required | Help text | Worked out when left empty |
|---|---|---|---|---|---|
| `sale_rate` | Rate per sqft (INR) | number, min 0 | no | Price per unit of the quantity. Leave empty when you fill the amount. | `ROUND({sale_amount} / {square_feet_at_dispatch}, 2)` |
| `sale_amount` | Amount (INR) | number, min 0 | no | Total of this sale. Leave empty: it is worked out as quantity × rate. | `ROUND({square_feet_at_dispatch} * {sale_rate}, 2)` |

So a salesperson writes either the rate or the total; the other is filled on save. "Old Client"
(select) is not mapped as the customer name: it holds a picked customer, not a name; S2 links it.

## 2. WhatsApp Sales · Pending dispatch details (`26b06c18-ea2a-4f17-9052-6fd0f3831a3c`, 64 entries)

| Sale part | Question key |
|---|---|
| Customer | `name_of_new_client` |
| Phone | `client_contact_number` |
| Product | `quality` |
| Lot reference | `block_number` |
| Family | `categorys` |
| Quantity | `square_feet_reported` (Reported sale area in sqft — 13 entries have it; "Verified dispatch sqft" has none) |
| Fixed unit | `sqft` |
| Date | `dispatch_kab_hoga` |
| City | `city` |
| Status of new entries | `booked` (these are sales still waiting for dispatch details) |
| Currency | `INR` (fixed) |

Salesperson: not mapped — `source_sender` is "Message posted by (not necessarily salesperson)".

**Questions added right after "Reported sale area in sqft":** `sale_rate` "Rate per sqft (INR)" and
`sale_amount` "Amount (INR)", same as form 1 with `{square_feet_reported}` in the formulas.

## 3. Order Booking (SRS Orders) (`6a8337cb-3015-4488-aef9-967add63df63`, 3 entries)

| Sale part | Question key |
|---|---|
| Customer | `customer_name` |
| Phone | `customer_phone` |
| Product | `material` |
| Lot reference | `block_number` |
| Quantity | `quantity` (unit picker sqft / slab / ton) |
| Unit | `quantity__unit` (the picker's answer) |
| Amount | `pi_amount` (PI amount, already on the form) |
| City | `customer_city` |
| Status of new entries | `booked` |
| Currency | `INR` (fixed) |

**Question added right after "Quantity":**

| Key | Label | Type | Required | Help text | Worked out when left empty |
|---|---|---|---|---|---|
| `sale_rate` | Rate (INR) | number, min 0 | no | Price per unit of the quantity. Leave empty when you fill the amount. | `ROUND({pi_amount} / {quantity}, 2)` |

No amount question is added: `pi_amount` is the amount. The rate label has no unit because the quantity
can be sqft, slab or ton. Suggestion for the owner (not done by the button): rename "PI amount (agar PI
hai)" to "Amount (INR)" so it is filled for every order, not only when a PI exists.

## Settings proposed with these forms (Settings → Sales → Sale values)

| Setting | Proposed | Why |
|---|---|---|
| Estimate missing values | on | 16 old entries and every new entry with sqft and a catalogue lot get an estimate (see the dry run) |
| Ask in the WhatsApp group | on | the group bot asks the salesperson once for the rate or the total of a dispatch posted without one |
| Reminder of values to confirm | daily, to each salesperson and the owner | 9 am notification, one tap to confirm in Sales → To confirm |
| Reporting currency | none | every sale is INR |

## How to apply (owner)

1. Settings → Sales: turn the sales ledger on.
2. Form editor of each form → "Entries of this form are sales": set the mapping above, save.
3. Press "Add rate and amount questions", check the preview, press "Add questions".
4. Settings → Sales → Sale values: switch on what you want from the table above.
