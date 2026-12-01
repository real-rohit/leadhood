/**
 * Proforma invoices and packing lists. Nothing here is industry specific: every business sets its
 * own columns, units, tax mode and terms in a template. Stone Expert is one configuration of it.
 */

export type DocumentKind = 'proforma' | 'packing_list';

/**
 * india_gst   = CGST+SGST when buyer state = seller state, else IGST
 * export_lut  = export under LUT/bond, no tax
 * export_igst = export with IGST paid
 * simple      = one flat tax % on taxable value (VAT / sales tax)
 * none        = no tax lines
 */
export type TaxMode = 'india_gst' | 'export_lut' | 'export_igst' | 'simple' | 'none';

export const TAX_MODES: TaxMode[] = ['india_gst', 'export_lut', 'export_igst', 'simple', 'none'];

export type ProformaStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'sent'
  | 'viewed'
  | 'accepted'
  | 'rejected'
  | 'expired'
  | 'cancelled'
  | 'revised';

export interface SellerIdentifier {
  label: string;
  value: string;
}

export interface BankAccount {
  id: string;
  label: string;
  accountName: string;
  bankName: string;
  accountNumber: string;
  ifsc?: string;
  swift?: string;
  branch?: string;
  adCode?: string;
  intermediaryBank?: string;
  currency?: string;
  /** UPI ID (VPA) of this account, e.g. "shop@okhdfcbank": payment reminders add a UPI pay link. */
  upiId?: string;
}

export interface DocumentSettingsValue {
  companyName: string;
  address: string;
  gstin?: string;
  /** 2-digit GST state code of the seller (e.g. "08" Rajasthan). */
  stateCode?: string;
  stateName?: string;
  phone?: string;
  email?: string;
  website?: string;
  /** Storage key of the logo / signature image (products/ prefix = public). */
  logoKey?: string | null;
  signatureKey?: string | null;
  identifiers: SellerIdentifier[];
  bankAccounts: BankAccount[];
}

/** One legal firm of the org (an org can sell under several, e.g. two GSTINs). */
export interface SellerFirm extends DocumentSettingsValue {
  id: string;
  /** Short code for PI numbers ({FIRM} in the number pattern), e.g. "SRS". */
  code?: string;
}

/** What org_document_settings.value holds. Older rows held one DocumentSettingsValue. */
export interface OrgDocumentSettings {
  firms: SellerFirm[];
  defaultFirmId: string | null;
}

export type TemplateColumnType = 'text' | 'number' | 'select';

/** A custom column on line items (Thickness / Finish, Size, Colour, Lot no. …). */
export interface TemplateColumn {
  key: string;
  label: string;
  type: TemplateColumnType;
  options?: string[];
  required?: boolean;
}

/** Extra charge lines under the items (freight, loading, insurance …). */
export interface TemplateCharge {
  key: string;
  label: string;
  taxable: boolean;
  defaultAmount?: number;
}

/** Optional header blocks. Each one is a list of labelled fields the agent fills. */
export interface TemplateBlock {
  key: string;
  title: string;
  enabled: boolean;
  fields: { key: string; label: string; defaultValue?: string }[];
}

export interface TemplateDefaults {
  validityDays: number;
  advancePct: number;
  tolerancePct: number;
  deliveryDays: number;
  /** Used when neither line, product, category nor HSN list gives a rate. */
  taxRatePct: number;
  unit: string;
  /** Round the grand total to a whole unit and show the round off line. */
  roundTotal: boolean;
  /** Extra named values usable in terms as {{name}} (e.g. breakagePct, jurisdiction). */
  variables: Record<string, string>;
}

export interface ApprovalRules {
  /** A line discount above this % needs owner/admin approval. Null = no limit. */
  maxDiscountPct: number | null;
  /** A rate more than this % below the product's list price needs approval. Null = no check. */
  belowListPricePct: number | null;
  /** Members (any role) who may approve, besides owner / admin. */
  approverUserIds?: string[];
  /** Managers may approve PIs of their team (default true). */
  managersCanApprove?: boolean;
}

/** Measuring units of a packing list: L × W in lengthUnit, ÷ divisor = area in areaUnit. */
export interface PackingUnits {
  lengthUnit: string;
  areaUnit: string;
  divisor: number;
}

export interface PackingConfig {
  /** Label for measurements, e.g. "inch", "cm". */
  lengthUnit: string;
  /** Label for the area, e.g. "SQFT", "SQM". */
  areaUnit: string;
  /** L × W ÷ divisor = area. inch→SQFT 144, cm→SQM 10000, mm→SQM 1000000. */
  divisor: number;
  /** How many less cuts (L × W each) a row can have. */
  lessCuts: number;
  /** Extra per-row text columns (Slab ref, Variety …). */
  columns: TemplateColumn[];
  /** Where rows come from: typed by hand, pulled from a production form, or both. */
  source?: PackingSourceConfig;
  /** Area rounding: 'row' (each row, default), 'total' (only the totals), 'truncate' (cut off, never up). */
  rounding?: 'row' | 'total' | 'truncate';
  /** Decimals for areas (0–3, default 2). */
  decimals?: number;

}

/**
 * Pull packing rows from an ops form (e.g. a cutting form): one row per entry, or one per item of a
 * repeat group. Keys are the form's question keys; nested follow-up keys are read the same way.
 */
export interface PackingSourceConfig {
  mode: 'manual' | 'chain' | 'both';
  formId?: string | null;
  /** Repeat group / subform key whose items are rows (empty = each entry is one row). */
  rowsKey?: string | null;
  lotField?: string | null;
  lengthField?: string | null;
  widthField?: string | null;
  piecesField?: string | null;
  /** One less cut per row: its length and width questions. */
  lessLengthField?: string | null;
  lessWidthField?: string | null;
  /**
   * The question holding the unit the entry was measured in (inch / cm / mm …). A new list takes that
   * unit; rows in another unit are converted to the list's. Empty = the format's unit.
   */
  unitField?: string | null;
  /** Packing column key → form question key. */
  columnMap?: Record<string, string>;
  /**
   * Make the packing list by itself when an entry is saved (e.g. from a WhatsApp group photo):
   * piField = the entry's question holding the PI number the list belongs to.
   */
  autoCreate?: boolean;
  piField?: string | null;
}

export interface DocumentTemplateConfig {
  title: string;
  subtitle?: string;
  taxMode: TaxMode;
  currency: string;
  units: string[];
  /** 4, 6 or 8 digits required in the HSN/HS column. 0 = column hidden. */
  hsnDigits: number;
  hsnLabel: string;
  columns: TemplateColumn[];
  blocks: TemplateBlock[];
  charges: TemplateCharge[];
  defaults: TemplateDefaults;
  /** One term per line. Variables: {{advancePct}} {{validityDays}} {{tolerancePct}} {{deliveryDays}} + defaults.variables. */
  terms: string;
  termsVersion: string;
  /** e.g. "SRS/PI/{FY}/{SEQ:4}". Tokens: {FIRM} {FY} {YYYY} {YY} {MM} {SEQ:n}. */
  numberPattern: string;
  bankAccountId?: string | null;
  /** Firm this format prints under by default (null = the org's default firm). */
  firmId?: string | null;
  showBuyerAcceptance: boolean;
  footerNote?: string;
  approval: ApprovalRules;
  /** Move the lead to this stage when the PI is accepted / fully paid (null = leave it). */
  onAcceptStageId?: string | null;
  onPaidStageId?: string | null;
  /** Remind the PI's agent this many days before validity ends (0 = off). */
  reminderDaysBefore?: number;
  /**
   * Keep PI payments and an FMS payment form in step: when the PI is fully paid that form is
   * submitted for the order; money entered in that form is added as a PI payment.
   */
  paymentSync?: {
    formId: string;
    orderField: string;
    amountField?: string | null;
    utrField?: string | null;
    statusField?: string | null;
    paidValue?: string | null;
  } | null;
  /** FMS chain (process_templates.id) started when a PI on this template is accepted. */
  acceptanceChainId?: string | null;
  /**
   * Start-form field key → PI value token. Tokens: number, buyerName, buyerPhone, buyerGstin,
   * grandTotal, advanceAmount, currency, itemsSummary, totalQty, poRef, leadName.
   * Fields not mapped are filled by name guess (phone, name, PI/order no., amount).
   */
  chainFieldMap?: Record<string, string>;
  packing?: PackingConfig;
}

export interface PartyDetails {
  name: string;
  address?: string;
  gstin?: string;
  stateCode?: string;
  contact?: string;
  phone?: string;
  email?: string;
  country?: string;
}

export interface ProformaItem {
  id: string;
  productId?: string | null;
  description: string;
  hsn?: string;
  qty: number;
  unit: string;
  rate: number;
  discountPct?: number;
  /** Null/undefined = use the resolved rate from product / category / HSN list / template. */
  taxRatePct?: number | null;
  /** Custom column values keyed by TemplateColumn.key. */
  extra?: Record<string, string>;
}

export interface ProformaChargeLine {
  key: string;
  label: string;
  amount: number;
  taxable: boolean;
}

export interface PackingRow {
  id: string;
  lot: string;
  length: number;
  width: number;
  /** Each less cut is L × W in the same length unit. */
  less: { length: number; width: number }[];
  /** Identical pieces in this row (default 1); area and counts multiply by it. */
  pieces?: number;
  /** Production entry the row came from (ops_form_submissions.id), when pulled. */
  sourceSubmissionId?: string;
  extra?: Record<string, string>;
}

export interface ProformaData {
  /** Which of the org's firms issues this document (null = template / org default). */
  firmId?: string | null;
  buyer: PartyDetails;
  /** Values for enabled template blocks: blockKey → fieldKey → value. */
  blocks: Record<string, Record<string, string>>;
  /** State code where supply happens (ship-to for goods). Drives CGST+SGST vs IGST. */
  placeOfSupplyStateCode?: string;
  poRef?: string;
  items: ProformaItem[];
  charges: ProformaChargeLine[];
  notes?: string;
  /** Per-document overrides of the template's numbers used in terms. */
  terms: {
    advancePct: number;
    tolerancePct: number;
    deliveryDays: number;
    validityDays: number;
  };
  /** Packing list only. */
  packingRows?: PackingRow[];
  packingHeader?: Record<string, string>;
  /** Packing list only: this document's own measuring units (else the template's). */
  packingUnits?: PackingUnits;
}

export interface TaxLine {
  label: string;
  ratePct: number;
  amount: number;
}

export interface ProformaTotals {
  itemsSubtotal: number;
  discountTotal: number;
  chargesTotal: number;
  taxableValue: number;
  taxLines: TaxLine[];
  taxTotal: number;
  roundOff: number;
  grandTotal: number;
  totalQty: number;
  amountInWords: string;
  /** Tolerance range line, empty when tolerance is 0. */
  toleranceNote: string;
  lines: { id: string; gross: number; discount: number; net: number; taxRatePct: number }[];
}

export interface PackingTotals {
  pieces: number;
  gross: number;
  less: number;
  net: number;
  lots: { lot: string; pieces: number; gross: number; less: number; net: number }[];
  rows: { id: string; gross: number; less: number; net: number }[];
}

/** Frozen copy of what the document was printed with, so later edits to settings don't change it. */
export interface ProformaSnapshot {
  seller: DocumentSettingsValue;
  template: DocumentTemplateConfig;
  templateName: string;
  bank: BankAccount | null;
}
