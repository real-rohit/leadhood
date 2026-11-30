/**
 * Trading desk tools, part B (close, fulfilment, approvals, control, Stone Gyaan, Rate Index).
 * Dispatched by McpTradingCloseExecutor; same services and permissions as /trading/* routes.
 * Every write takes dryRun (show first, nothing sent or changed).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const SEND = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const tool = (name: string, scope: string, description: string, inputSchema: Record<string, unknown>, annotations: Record<string, boolean>): McpToolDef => ({
  name,
  scope,
  description,
  inputSchema,
  annotations,
});

const DEAL = S('Trading deal id (from list_trade_deals)');
const DRY = B('true = show what would happen, send and change nothing. Use it first and show the user.');
const PHOTOS = { type: 'array', items: { type: 'object', properties: { url: S('Public photo URL'), storageKey: S('Stored file key'), messageId: S('WhatsApp message id') } }, description: 'Photos' };

export const MCP_TRADING_CLOSE_TOOLS: McpToolDef[] = [
  tool(
    'reconfirm_vendor',
    'leads.write',
    'Trading desk: ask the chosen vendor to reconfirm rate, quantity and lot and to hold the stock (deal must be AGREED). Pass vendorReply instead to record the vendor\'s answer: { confirmed, rate?, stockQty? }; a changed rate or short stock asks the owner for approval. Goes through the trading send path (privacy filter, autonomy). dryRun first.',
    obj(
      {
        dealId: DEAL,
        vendorReply: { type: 'object', properties: { confirmed: B('Vendor holds the stock'), rate: N('Rate the vendor gave now'), stockQty: N('Stock the vendor has now') }, description: 'Record the vendor answer instead of asking' },
        dryRun: DRY,
      },
      ['dealId'],
    ),
    SEND,
  ),
  tool(
    'close_deal',
    'leads.write',
    'Trading desk: make the PI from the deal in the org\'s own name (existing proforma module: qty, customer rate, HSN + GST by form, spec lines, advance %), create a Razorpay payment link on the org\'s own account, and send both to the customer (deal must be VENDOR_RECONFIRMED). Margin below minimum, value above the approval limit, credit, first vendor deal or shadow mode → an approval to the owner instead. The deal moves to ADVANCE_PAID only on a verified Razorpay webhook. dryRun first and show the PI preview.',
    obj({ dealId: DEAL, dryRun: DRY }, ['dealId']),
    SEND,
  ),
  tool(
    'request_trade_approval',
    'leads.write',
    'Trading desk: ask the approvers (owner on WhatsApp) one question. trigger = low_margin | high_value | first_vendor_deal | credit | vendor_rate_changed | unusual_rate | qc_low_match | shadow_quote | unbacked_exposure | max_rounds. payload.kind = what runs on OK: send_customer_quote {quoteId, rate} | send_counter {side, rate, vendorLeadId} | send_rfq {dealItemId, vendorLeadIds} | relay_answer {threadId, answer} | close_deal | send_po | qc_override | accept_vendor_rate {rate}. A numeric payload.rate lets the owner reply "counter <n>".',
    obj(
      {
        dealId: DEAL,
        trigger: S('Approval trigger'),
        contextLine: S('One line the owner reads, e.g. "Alaska White 2000 sqft · customer ₹172, vendor ₹140, freight ₹15 → margin ₹17 (min ₹20)"'),
        payload: { type: 'object', additionalProperties: true, description: '{ kind, ... } run on OK' },
        dryRun: DRY,
      },
      ['dealId', 'trigger', 'contextLine', 'payload'],
    ),
    WRITE,
  ),
  tool(
    'decide_trade_approval',
    'leads.write',
    'Trading desk: approve, reject or counter a pending trade approval (owner, admin or a trading approver only). approve/counter runs the approved action (sends the quote, counter, RFQ, PI, PO …). Show the approval line to the user and get their decision first.',
    obj(
      {
        approvalId: S('Approval id from list_trade_approvals'),
        decision: { type: 'string', enum: ['approve', 'reject', 'counter'] },
        counter: N('Counter rate (decision = counter)'),
        note: S('Optional note'),
        dryRun: DRY,
      },
      ['approvalId', 'decision'],
    ),
    SEND,
  ),
  tool(
    'list_trade_approvals',
    'leads.read',
    'Trading desk approvals with deal number, trigger, the one-line context and status. status = pending (default) | approved | rejected | countered | expired, comma-separated.',
    obj({ status: S('Status filter, default pending'), dealId: DEAL, limit: N('1–200, default 50') }),
    READ,
  ),
  tool(
    'get_trader_today',
    'leads.read',
    'Trading desk today board: new enquiries (sourcing), negotiating, pending approvals, QC / dispatch, today\'s margin and deals won today. Members see their own deals.',
    obj({}),
    READ,
  ),
  tool(
    'get_deal_pnl',
    'leads.read',
    'Trading P&L: per won deal customer amount − vendor amount − freight − other − message cost = margin, plus totals. Pass dealId for one deal, or from/to (ISO dates, default last 30 days). vendorScorecard=true adds each vendor\'s grade A–D (reply speed, rate accuracy, QC pass %, thickness variance, breakage %, complaints; owner/admin).',
    obj({ dealId: DEAL, from: S('ISO date'), to: S('ISO date'), vendorScorecard: B('Also return the vendor scorecards'), autonomySuggestions: B('Also return steps ready for auto (≥95% approved unedited in 14 days)') }),
    READ,
  ),
  tool(
    'get_trading_ops_settings',
    'settings.read',
    'Trading desk extra settings: the owner\'s daily trading brief (briefEnabled, briefHour 0–23 in the business time zone) and the transporters asked for transport rates (transporterLeadIds with names; empty = service vendors whose name or notes say transport).',
    obj({}),
    READ,
  ),
  tool(
    'update_trading_ops_settings',
    'settings.write',
    'Change the trading brief and transporters (owner / admin; only the fields you send). briefEnabled true/false, briefHour 0–23, transporterLeadIds: up to 10 lead ids (find them with search_leads or list_vendors). Show the change first; dryRun returns what it would save.',
    obj({ briefEnabled: B('Send the daily trading brief'), briefHour: N('Hour 0–23 in the business time zone'), transporterLeadIds: { type: 'array', items: { type: 'string' }, description: 'Transporter lead ids (max 10)' }, dryRun: DRY }),
    WRITE,
  ),
  tool(
    'get_rate_index',
    'leads.read',
    'Rate Index: rate range (min, median, max, samples) per material from vendor quotes of the last 30 days, city first then all cities, plus the daily points. Without material: newest points. Also lookup=question answers from approved Stone Gyaan (null when not sure).',
    obj({ material: S('Material name, e.g. Alaska White'), city: S('City'), question: S('Customer question to answer from Stone Gyaan') }),
    READ,
  ),
  tool(
    'upsert_material_knowledge',
    'leads.write',
    'Stone Gyaan: create or update what the bot may say about a material (by name): aliases, category, usage, thicknessOptions, finishes, pros, cons, care, faq [{q, a, approved}], approved. Only approved entries / FAQ answer customers; only owner/admin can approve. faqIndex + faqApproved approves one learned FAQ. Show the user before saving.',
    obj(
      {
        material: S('Material name'),
        aliases: { type: 'array', items: { type: 'string' } },
        category: S('Category, e.g. Granite'),
        usage: S('Where it is used'),
        thicknessOptions: { type: 'array', items: { type: 'string' } },
        finishes: { type: 'array', items: { type: 'string' } },
        pros: S('Good points'),
        cons: S('Points to note'),
        care: S('Care / maintenance'),
        faq: { type: 'array', items: { type: 'object', properties: { q: S('Question'), a: S('Answer'), approved: B('Bot may use it') } } },
        approved: B('Bot may use this entry'),
        faqIndex: N('Approve one FAQ by index (with faqApproved)'),
        faqApproved: B('Approve (true) or unapprove (false) the FAQ at faqIndex'),
        dryRun: DRY,
      },
      ['material'],
    ),
    WRITE,
  ),
  tool(
    'update_trade_shipment',
    'leads.write',
    'Trading fulfilment. action = request_qc (QC protocol to the vendor) | qc_photos {photos, checklist, thicknessMm} (photo match vs quote photos; under the minimum stops and asks the owner) | customer_qc_ok | transport_rfq {transporterLeadIds?} | transport {transporterName, transportRate} | dispatch {lrNo, vehicleNo, driverPhone, ewayBillNo} | tracking {note, notifyCustomer} | delivered {photos, breakageQty} | complaint {description, photos, fault, claimAmount} (task for the team, no refund promise). Messages go through the trading send path. dryRun first.',
    obj(
      {
        dealId: DEAL,
        action: { type: 'string', enum: ['request_qc', 'qc_photos', 'customer_qc_ok', 'transport_rfq', 'transport', 'dispatch', 'tracking', 'delivered', 'complaint'] },
        photos: PHOTOS,
        checklist: { type: 'object', properties: { numberedSlabs: B('Slabs numbered'), tapeOnEdge: B('Tape on edge'), daylight: B('Daylight + tilt'), fullLot: B('Full lot shot'), referenceCard: B('White reference card') } },
        thicknessMm: N('Measured thickness from the tape photo'),
        transporterLeadIds: { type: 'array', items: { type: 'string' } },
        transporterName: S('Transporter'),
        transportRate: N('Truck rate (total)'),
        lrNo: S('LR number'),
        vehicleNo: S('Vehicle number'),
        driverPhone: S('Driver phone (kept on the shipment, never sent)'),
        ewayBillNo: S('E-way bill number'),
        note: S('Tracking update'),
        notifyCustomer: B('Also tell the customer'),
        breakageQty: N('Broken quantity on delivery'),
        description: S('Complaint text'),
        fault: { type: 'string', enum: ['vendor', 'transport', 'customer', 'unknown'] },
        claimAmount: N('Claimed amount'),
        dryRun: DRY,
      },
      ['dealId', 'action'],
    ),
    SEND,
  ),
];
