/**
 * Proforma invoices, packing lists, their templates, seller profile and HSN rates.
 * Dispatched by McpDocumentsExecutor (mcp-documents.executor.ts). Same permissions as the app.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { LIST_MERGE_SCHEMA } from './mcp-list-merge.util.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const O = (description: string) => ({ type: 'object', description, additionalProperties: true });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: false, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const DATA_DOC =
  'data = {firmId (which seller firm; default = template / org default), buyer:{name,address,gstin,stateCode,contact,phone,email,country}, placeOfSupplyStateCode (2-digit GST state; same as seller → CGST+SGST else IGST), poRef, ' +
  'items:[{productId?,description,hsn,qty,unit,rate,discountPct?,taxRatePct? (null = product/category/HSN-list/template rate),extra:{<template column key>:value}}], ' +
  'charges:[{key,label,amount}] (keys from the template), blocks:{<blockKey>:{<fieldKey>:value}} (Ship to, Shipment …), notes, ' +
  'terms:{advancePct,tolerancePct,deliveryDays,validityDays}}. Packing lists use packingRows:[{lot,length,width,less:[{length,width}],extra}] and packingHeader:{label:value}.';

export const MCP_DOCUMENTS_TOOLS: McpToolDef[] = [
  tool('get_document_settings', 'leads.read', 'The org\'s seller firms printed on proforma invoices (an org can have several, each with its own GSTIN): firms[] each {id, code, companyName, address, gstin, stateCode, identifiers (PAN, Udyam, IEC, LUT ARN…), bankAccounts, logo}, plus defaultFirmId. configured=false means PIs cannot be generated yet. hsnDirectoryCodes = HSN codes loaded from the GST portal list (0 = not loaded; a super admin uploads it in the app).', obj({}), READ),
  tool('update_document_settings', 'settings.write', 'Owner/admin: change a seller firm (only fields given; firmId picks the firm, default = the default firm) or send firms[] to add / change firms (merged by id: a sent id changes that firm, a firm without id is added; inside it identifiers / bankAccounts merge too). code = short letters for {FIRM} in PI numbers. defaultFirmId sets the default. identifiers = [{label,value}] merged by label. bankAccounts = [{id?, label, accountName, bankName, accountNumber, ifsc, swift, branch, adCode, intermediaryBank, currency, upiId (business UPI ID; payment reminders add a UPI pay link)}] merged by id, else by accountNumber. Lists only add / change: listRemove {"firms": [ids]} / {"identifiers": [labels]} / {"bankAccounts": [ids or account numbers]} removes (identifiers / bankAccounts of the firm picked by firmId); listReplace ["firms" | "identifiers" | "bankAccounts"] saves the sent list as the whole list (at least one firm). GSTIN is checked (format + check digit).', obj({
    firmId: S('Firm to change (default: default firm)'), firms: { type: 'array', description: 'Firms to add / change, merged by id [{id?, code, companyName, address, gstin, stateCode, phone, email, website, identifiers, bankAccounts}]; listRemove / listReplace', items: { type: 'object' } },
    defaultFirmId: S('Default firm id'), code: S('Short firm code for {FIRM} in PI numbers'),
    companyName: S('Legal name'), address: S('Full address'), gstin: S('Seller GSTIN'), stateCode: S('2-digit GST state code (defaults to GSTIN first 2 digits)'),
    phone: S('Phone'), email: S('Email'), website: S('Website'),
    identifiers: { type: 'array', description: 'Other IDs [{label,value}], merged by label; listRemove / listReplace', items: { type: 'object' } },
    bankAccounts: { type: 'array', description: 'Bank accounts, merged by id (else accountNumber); listRemove / listReplace', items: { type: 'object' } },
    ...LIST_MERGE_SCHEMA,
  }), WRITE),
  tool('list_document_templates', 'leads.read', 'PI / packing list templates of this org with their full config (tax mode, currency, units, custom columns, blocks, charges, defaults, terms, number pattern, approval rules, FMS chain started on accept). Also returns presets to start new ones from.', obj({ kind: S('proforma | packing_list'), templateId: S('Return only this template') }), READ),
  tool('create_document_template', 'settings.write', 'Owner/admin: new template from a preset (domestic_gst | export | simple | packing_list) with optional config overrides. Config keys: title, subtitle, taxMode (india_gst|export_lut|export_igst|simple|none), currency, units[], hsnDigits (0/4/6/8), hsnLabel, columns[{key,label,type text|number|select,options?,required?}], blocks[{key,title,enabled,fields[{key,label,defaultValue?}]}], charges[{key,label,taxable,defaultAmount?}], defaults{validityDays,advancePct,tolerancePct,deliveryDays,taxRatePct,unit,roundTotal,variables{}}, terms (one per line, {{advancePct}} {{tolerancePct}} {{deliveryDays}} {{validityDays}} + variables), termsVersion, numberPattern ({FIRM} {FY} {YYYY} {YY} {MM} {SEQ:4}), firmId (default seller firm), bankAccountId, showBuyerAcceptance, footerNote, approval{maxDiscountPct,belowListPricePct,approverUserIds[] (members of any role who may approve, besides owner/admin),managersCanApprove}, acceptanceChainId (from list_document_chains), chainFieldMap{startFormFieldKey:token}, onAcceptStageId / onPaidStageId (lead stage to move to), reminderDaysBefore (0-30, remind agent before validity ends), paymentSync{formId, orderField, amountField, utrField, statusField, paidValue} (FMS payment form kept in step with PI payments), packing{lengthUnit,areaUnit,divisor,lessCuts,columns[],rounding (row = each row rounded, default | total = only totals rounded | truncate = cut off, never up),decimals (0–3, default 2),source{mode manual|chain|both, formId (any ops form), rowsKey (repeat group / subform key whose items are rows), lotField, lengthField, widthField, piecesField, lessLengthField, lessWidthField (one deduction per row), unitField (question with inch / cm / mm: the list takes that unit), columnMap{packingColKey:formFieldKey}, autoCreate (make the PI packing list draft by itself when the form gets an entry — e.g. a WhatsApp group photo read by a fill_form group action), piField (the entry question holding the PI number)}}. Packing rows take pieces (identical pieces) and a packing list can carry its own packingUnits{lengthUnit,areaUnit,divisor}.', obj({
    name: S('Template name'), preset: S('domestic_gst | export | simple | packing_list'), config: O('Overrides (see description)'), isDefault: B('Make it the default for its kind'),
  }, ['name']), WRITE),
  tool('update_document_template', 'settings.write', 'Owner/admin: change a template. config merges at the top level (send the whole columns/blocks/charges list when changing one). PIs already generated keep their own copy.', obj({
    templateId: S('Template UUID'), name: S('Name'), config: O('Config keys to change'), isDefault: B('Default for its kind'), isActive: B('Can be picked for new PIs'),
  }, ['templateId']), WRITE),
  tool('delete_document_template', 'settings.write', 'Owner/admin: delete a template (archived instead when PIs use it). Requires confirm=true.', obj({ templateId: S('Template UUID'), confirm: B('Must be true') }, ['templateId', 'confirm']), DESTRUCTIVE),
  tool('list_document_chains', 'settings.read', 'FMS chains that a PI template can start when the buyer accepts, with each chain\'s start-form fields (for chainFieldMap) and the tokens a field can take.', obj({}), READ),
  tool('search_hsn', 'leads.read', 'Search the HSN/SAC directory (from the GST portal Excel) by code prefix or words; shows this org\'s own GST % when set. GST rates are never fetched automatically — set them with set_hsn_rate.', obj({ q: S('Code prefix (e.g. 6802) or words (e.g. marble)'), limit: N('Max 50') }, ['q']), READ),
  tool('list_hsn_rates', 'leads.read', 'This org\'s GST % per HSN code with effective dates.', obj({}), READ),
  tool('set_hsn_rate', 'settings.write', 'Owner/admin: set the GST % for an HSN code (prefix codes cover longer ones) from a date. Check the rate with the CA; it is used when a PI line, product and category have no rate.', obj({
    code: S('2–8 digit HSN'), taxRatePct: N('GST %'), effectiveFrom: S('YYYY-MM-DD (default 2017-07-01)'), note: S('Optional note'),
  }, ['code', 'taxRatePct']), WRITE),
  tool('delete_hsn_rate', 'settings.write', 'Owner/admin: remove an HSN rate row. Requires confirm=true.', obj({ rateId: S('Rate row UUID'), confirm: B('Must be true') }, ['rateId', 'confirm']), DESTRUCTIVE),
  tool('list_proformas', 'leads.read', 'Proforma invoices and packing lists (agents: only their leads). Each row: number, status (draft, pending_approval, approved, sent, viewed, accepted, rejected, expired, cancelled), buyer, totals, received and balance.', obj({
    leadId: S('Only this lead'), status: S('Only this status'), kind: S('proforma | packing_list'), q: S('Number / buyer / lead name'), limit: N('Max 200'), offset: N('Paging'), unlinked: B('Only packing lists linked to no customer yet'),
  }), READ),
  tool('get_proforma', 'leads.read', 'One PI / packing list with data, totals, payments, versions, public buyer link and advance due.', obj({ proformaId: S('UUID') }, ['proformaId']), READ),
  tool('prefill_proforma', 'leads.read', 'What a new PI for this lead would contain (buyer from the lead, items from its products and enquiries with list price, HSN and GST %). Nothing is saved.', obj({ leadId: S('Lead UUID'), templateId: S('Template UUID (default template if omitted)') }, ['leadId']), READ),
  tool('create_proforma', 'leads.write', `Create a draft PI on a lead. Omit data to prefill from the lead. ${DATA_DOC}`, obj({ leadId: S('Lead UUID'), templateId: S('Template UUID'), data: O('PI data (see description)') }, ['leadId']), WRITE),
  tool('update_proforma', 'leads.write', `Change a draft / approved PI or packing list (top-level keys of data replace; send the whole items list). After a change it needs generate again. ${DATA_DOC}`, obj({ proformaId: S('UUID'), templateId: S('Switch template'), data: O('Changed data keys') }, ['proformaId']), WRITE),
  tool('generate_proforma', 'leads.write', 'Check the PI and make its number + PDF. If a line breaks the template\'s discount / list-price rule and the caller is not owner/admin it goes to pending_approval and owners/admins are notified. Returns errors to fix when data is incomplete.', obj({ proformaId: S('UUID') }, ['proformaId']), WRITE),
  tool('approve_proforma', 'leads.write', 'Owner/admin, managers (unless the template turns it off) or members listed as approvers on the template: approve a PI waiting for approval (makes number + PDF) or reject it back to draft with a reason.', obj({ proformaId: S('UUID'), decision: S('approve | reject'), reason: S('Why (for reject)') }, ['proformaId', 'decision']), WRITE),
  tool('send_proforma', 'inbox.write', 'Send the PDF into the lead\'s chat as the calling user (agents: own leads only), with the buyer\'s view/accept link in the message. Marks it sent.', obj({ proformaId: S('UUID'), conversationId: S('Chat UUID (default: the lead\'s chat)'), message: S('Optional message instead of the default') }, ['proformaId']), WRITE),
  tool('update_proforma_status', 'leads.write', 'Record what happened: mark_sent (shared outside Leadhood), accepted (buyer agreed; starts the template\'s FMS chain), rejected, or revise (new editable version; old one kept). cancel is owner/admin only.', obj({
    proformaId: S('UUID'), action: S('mark_sent | accepted | rejected | revise | cancel'), name: S('Buyer person who accepted'), reason: S('Note / reason'),
  }, ['proformaId', 'action']), WRITE),
  tool('add_proforma_payment', 'leads.write', 'Record money received against a PI (advance / balance). Updates received and balance.', obj({
    proformaId: S('UUID'), amount: N('Amount in the PI currency'), receivedOn: S('YYYY-MM-DD (default today)'), mode: S('bank | upi | cash | cheque | tt | other'), reference: S('UTR / cheque no.'), note: S('Note'),
  }, ['proformaId', 'amount']), WRITE),
  tool('delete_proforma_payment', 'settings.write', 'Owner/admin: remove a wrongly entered payment (balance is recomputed). Requires confirm=true.', obj({ proformaId: S('PI UUID'), paymentId: S('Payment UUID'), confirm: B('Must be true') }, ['proformaId', 'paymentId', 'confirm']), DESTRUCTIVE),
  tool('create_packing_list', 'leads.write', 'Draft packing list for a PI (buyer/consignee copied), a lead, or of its own (no proformaId and no leadId). Then update_proforma with data.packingRows and generate_proforma.', obj({
    proformaId: S('PI UUID'), leadId: S('Lead UUID (when no PI)'), templateId: S('Packing list template UUID'), data: O('Optional packingRows / packingHeader'),
  }), WRITE),
  tool('get_packing_csv', 'leads.read', 'A packing list as CSV text (opens in Excel): header details, one line per row (lot, extra columns, pcs, L, W, gross, less cuts, net) and the totals, in its own units and rounding. Returns {csv, fileName}.', obj({ proformaId: S('Packing list UUID') }, ['proformaId']), READ),
  tool('preview_proforma', 'leads.read', 'The page of one PI / packing list as it prints (HTML; DRAFT mark until generated) — e.g. to check a packing list before link_packing_customer.', obj({ proformaId: S('UUID') }, ['proformaId']), READ),
  tool('get_proforma_pdf_link', 'leads.read', 'A download link (valid 1 hour) to the generated PDF of a PI / packing list — the same file sent on WhatsApp — and its file name. Fails until it is generated.', obj({ proformaId: S('UUID') }, ['proformaId']), READ),
  tool('preview_document_format', 'leads.read', 'How a PI / packing list format looks before saving: HTML of a sample document (sample buyer, 2 items or 3 packing rows) made with this config and the org firm — the same page the PDF is printed from. Nothing is saved.', obj({
    kind: S('proforma | packing_list'), name: S('Format name'), config: O('Format config, as in create_document_template / get of a template'),
  }), READ),
  tool('link_packing_customer', 'leads.write', 'Connect a packing list to its customer by phone number: the lead with that number (any stage). No lead has it → found=false and nothing changes; call again with create=true (and name) to make a new lead. The buyer on the list becomes the lead name, and a list that already has its PDF gets a fresh PDF with the same number.', obj({
    proformaId: S('Packing list UUID'), phone: S('Customer phone number'), leadId: S('Or link straight to this lead (instead of phone)'), name: S('Name for a new lead (create=true)'), create: B('Make a new lead when none has this number'),
  }, ['proformaId']), WRITE),
  tool('get_proforma_report', 'leads.read', 'PI numbers for a date range (agents: their own leads): count, sent, accepted, rejected, waiting approval, total value, accepted value, received, balance, conversion %, and the same by status, by agent and by firm.', obj({ from: S('YYYY-MM-DD (default: 1st of this month)'), to: S('YYYY-MM-DD (default: today)') }), READ),
  tool('get_packing_source', 'leads.read', 'Production entries a packing list can pull rows from (its template\'s packing source: form + field map). Each item: submissionId, lot, pieces, length, width, extra columns, used (already in this list). q filters by text.', obj({ proformaId: S('Packing list UUID'), q: S('Lot / block no. or any text') }, ['proformaId']), READ),
  tool('import_packing_rows', 'leads.write', 'Add the rows of these production entries (submissionIds from get_packing_source) to a draft packing list. Rows can then be changed with update_proforma.', obj({ proformaId: S('Packing list UUID'), submissionIds: { type: 'array', description: 'Production entry ids', items: { type: 'string' } } }, ['proformaId', 'submissionIds']), WRITE),
  tool('delete_proforma', 'leads.write', 'Delete a draft PI / packing list. Requires confirm=true.', obj({ proformaId: S('UUID'), confirm: B('Must be true') }, ['proformaId', 'confirm']), DESTRUCTIVE),
];
