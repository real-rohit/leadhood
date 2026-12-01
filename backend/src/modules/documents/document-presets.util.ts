import { randomUUID } from 'crypto';
import {
  TAX_MODES,
  type BankAccount,
  type DocumentKind,
  type DocumentSettingsValue,
  type OrgDocumentSettings,
  type SellerFirm,
  type DocumentTemplateConfig,
  type PackingConfig,
  type TemplateBlock,
  type TemplateCharge,
  type TemplateColumn,
} from './document.types.js';

/** Starting points only; every org edits columns, units, terms and numbering. */
export type TemplatePreset = 'domestic_gst' | 'export' | 'simple' | 'packing_list';

export const TEMPLATE_PRESETS: { key: TemplatePreset; name: string; kind: DocumentKind }[] = [
  { key: 'domestic_gst', name: 'Domestic PI (GST)', kind: 'proforma' },
  { key: 'export', name: 'Export PI', kind: 'proforma' },
  { key: 'simple', name: 'Simple quotation / PI', kind: 'proforma' },
  { key: 'packing_list', name: 'Packing list', kind: 'packing_list' },
];

const GENERIC_TERMS = `1. Acceptance: This proforma invoice and these terms form a binding contract once the buyer signs it, issues a PO referring to it, or pays the advance.
2. Payment: {{advancePct}}% advance with order, balance before dispatch, only to the bank account printed here.
3. Quantity: ±{{tolerancePct}}% variation allowed; the final invoice is raised on the actual quantity supplied.
4. Delivery: Dispatch within {{deliveryDays}} days of receiving the advance.
5. Validity: Prices are valid for {{validityDays}} days from the date of this proforma invoice.
6. Taxes: Taxes as applicable on the date of the final invoice.`;

const EXPORT_TERMS = `1. Acceptance: This proforma invoice and these terms form a binding contract once the buyer signs it, issues a purchase order referring to it, or remits the advance.
2. Payment: {{advancePct}}% advance by TT; balance against scanned copy of the bill of lading.
3. Quantity: ±{{tolerancePct}}% variation in quantity; the commercial invoice is raised on the actual quantity shipped.
4. Shipment: Within {{deliveryDays}} days of receiving the advance. Partial shipment and transhipment allowed.
5. Destination costs: Import duties, taxes and port charges at destination are on the buyer's account.
6. Validity: {{validityDays}} days from the date of this proforma invoice.`;

const shipmentBlock = (enabled: boolean): TemplateBlock => ({
  key: 'shipment',
  title: 'Shipment details',
  enabled,
  fields: [
    { key: 'origin', label: 'Country of origin', defaultValue: 'India' },
    { key: 'destination', label: 'Country of final destination' },
    { key: 'portLoading', label: 'Port of loading' },
    { key: 'portDischarge', label: 'Port of discharge' },
    { key: 'incoterm', label: 'Incoterm (2020)', defaultValue: 'FOB' },
    { key: 'containers', label: 'Containers' },
    { key: 'packing', label: 'Packing' },
  ],
});

const shipToBlock = (enabled: boolean): TemplateBlock => ({
  key: 'shipTo',
  title: 'Ship to',
  enabled,
  fields: [
    { key: 'name', label: 'Name' },
    { key: 'address', label: 'Address' },
    { key: 'priceBasis', label: 'Price basis' },
  ],
});

const notifyBlock = (enabled: boolean): TemplateBlock => ({
  key: 'notifyParty',
  title: 'Notify party',
  enabled,
  fields: [
    { key: 'name', label: 'Name', defaultValue: 'Same as consignee' },
    { key: 'address', label: 'Address' },
  ],
});

const baseDefaults = {
  validityDays: 7,
  advancePct: 30,
  tolerancePct: 0,
  deliveryDays: 15,
  taxRatePct: 18,
  unit: 'pcs',
  roundTotal: true,
  variables: {} as Record<string, string>,
};

export function presetConfig(key: TemplatePreset): DocumentTemplateConfig {
  const common = {
    columns: [] as TemplateColumn[],
    charges: [] as TemplateCharge[],
    termsVersion: 'T&C v1.0',
    showBuyerAcceptance: true,
    approval: { maxDiscountPct: null, belowListPricePct: null },
    acceptanceChainId: null,
    chainFieldMap: {},
    bankAccountId: null,
    firmId: null,
  };
  switch (key) {
    case 'export':
      return {
        ...common,
        title: 'PROFORMA INVOICE',
        subtitle: 'Export – supply meant for export under LUT without payment of IGST',
        taxMode: 'export_lut',
        currency: 'USD',
        units: ['pcs', 'kg', 'sqm', 'box'],
        hsnDigits: 8,
        hsnLabel: 'HS code',
        blocks: [shipmentBlock(true), notifyBlock(true)],
        charges: [
          { key: 'freight', label: 'Ocean freight', taxable: false },
          { key: 'insurance', label: 'Insurance', taxable: false },
        ],
        defaults: { ...baseDefaults, taxRatePct: 0, roundTotal: false },
        terms: EXPORT_TERMS,
        numberPattern: 'EXP/{FY}/{SEQ:4}',
      };
    case 'simple':
      return {
        ...common,
        title: 'PROFORMA INVOICE',
        taxMode: 'simple',
        currency: 'INR',
        units: ['pcs', 'kg', 'box', 'hour'],
        hsnDigits: 0,
        hsnLabel: 'HSN',
        blocks: [shipToBlock(false)],
        defaults: { ...baseDefaults },
        terms: GENERIC_TERMS,
        numberPattern: 'PI-{SEQ:4}',
      };
    case 'packing_list':
      return {
        ...common,
        title: 'PACKING LIST',
        taxMode: 'none',
        currency: 'INR',
        units: [],
        hsnDigits: 0,
        hsnLabel: 'HSN',
        blocks: [],
        defaults: { ...baseDefaults, taxRatePct: 0 },
        terms: '',
        numberPattern: 'PL/{FY}/{SEQ:4}',
        showBuyerAcceptance: false,
        packing: { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 3, columns: [] },
      };
    case 'domestic_gst':
    default:
      return {
        ...common,
        title: 'PROFORMA INVOICE',
        subtitle: 'This is not a tax invoice.',
        taxMode: 'india_gst',
        currency: 'INR',
        units: ['pcs', 'kg', 'box', 'sqft', 'sqm'],
        hsnDigits: 8,
        hsnLabel: 'HSN',
        blocks: [shipToBlock(true)],
        charges: [{ key: 'freight', label: 'Freight / loading / packing', taxable: true }],
        defaults: { ...baseDefaults },
        terms: GENERIC_TERMS,
        numberPattern: 'PI/{FY}/{SEQ:4}',
      };
  }
}

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : v == null ? '' : String(v).slice(0, max));
const n = (v: unknown, fallback: number, min = 0, max = 1e9) => {
  const x = Number(v);
  return Number.isFinite(x) ? Math.min(Math.max(x, min), max) : fallback;
};
const key = (v: unknown, fallback: string) =>
  (str(v, 60).replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '') || fallback).slice(0, 60);
const nullablePct = (v: unknown) => (v === null || v === undefined || v === '' ? null : n(v, 0, 0, 100));

function columns(input: unknown): TemplateColumn[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 12).map((c: any, i) => ({
    key: key(c?.key || c?.label, `col${i + 1}`),
    label: str(c?.label, 60) || `Column ${i + 1}`,
    type: c?.type === 'number' || c?.type === 'select' ? c.type : 'text',
    ...(Array.isArray(c?.options) ? { options: c.options.map((o: unknown) => str(o, 80)).filter(Boolean).slice(0, 50) } : {}),
    ...(c?.required ? { required: true } : {}),
  }));
}

function packingSource(input: any) {
  const mode = ['manual', 'chain', 'both'].includes(input?.mode) ? input.mode : 'manual';
  const k = (v: unknown) => str(v, 80) || null;
  const columnMap: Record<string, string> = {};
  for (const [a, b] of Object.entries(input?.columnMap || {}).slice(0, 12)) if (str(b, 80)) columnMap[key(a, 'col')] = str(b, 80);
  return {
    mode,
    formId: k(input?.formId),
    rowsKey: k(input?.rowsKey),
    lotField: k(input?.lotField),
    lengthField: k(input?.lengthField),
    widthField: k(input?.widthField),
    piecesField: k(input?.piecesField),
    lessLengthField: k(input?.lessLengthField),
    lessWidthField: k(input?.lessWidthField),
    unitField: k(input?.unitField),
    autoCreate: !!input?.autoCreate,
    piField: k(input?.piField),
    columnMap,
  } as const;
}

/** Clean an incoming template config, filling anything missing from the preset. */
export function normalizeTemplateConfig(
  input: Partial<DocumentTemplateConfig> | undefined,
  base: DocumentTemplateConfig,
): DocumentTemplateConfig {
  const i: any = input || {};
  const d: any = i.defaults || {};
  const blocks: TemplateBlock[] = Array.isArray(i.blocks)
    ? i.blocks.slice(0, 8).map((b: any, bi: number) => ({
        key: key(b?.key || b?.title, `block${bi + 1}`),
        title: str(b?.title, 60) || `Block ${bi + 1}`,
        enabled: b?.enabled !== false,
        fields: (Array.isArray(b?.fields) ? b.fields : []).slice(0, 15).map((f: any, fi: number) => ({
          key: key(f?.key || f?.label, `field${fi + 1}`),
          label: str(f?.label, 60) || `Field ${fi + 1}`,
          ...(f?.defaultValue ? { defaultValue: str(f.defaultValue, 300) } : {}),
        })),
      }))
    : base.blocks;
  const charges: TemplateCharge[] = Array.isArray(i.charges)
    ? i.charges.slice(0, 8).map((c: any, ci: number) => ({
        key: key(c?.key || c?.label, `charge${ci + 1}`),
        label: str(c?.label, 80) || `Charge ${ci + 1}`,
        taxable: !!c?.taxable,
        ...(c?.defaultAmount !== undefined && c?.defaultAmount !== null && c?.defaultAmount !== ''
          ? { defaultAmount: n(c.defaultAmount, 0) }
          : {}),
      }))
    : base.charges;
  const variables: Record<string, string> = {};
  const rawVars = d.variables && typeof d.variables === 'object' ? d.variables : base.defaults.variables;
  for (const [k, v] of Object.entries(rawVars || {}).slice(0, 30)) variables[key(k, 'var')] = str(v, 300);
  const pk: any = i.packing ?? base.packing;
  const packing: PackingConfig | undefined = pk
    ? {
        lengthUnit: str(pk.lengthUnit, 16) || 'inch',
        areaUnit: str(pk.areaUnit, 16) || 'SQFT',
        divisor: n(pk.divisor, 144, 0.0001, 1e9),
        lessCuts: Math.round(n(pk.lessCuts, 3, 0, 6)),
        columns: columns(pk.columns),
        source: packingSource(pk.source),
        rounding: pk.rounding === 'total' || pk.rounding === 'truncate' ? pk.rounding : 'row',
        decimals: Math.round(n(pk.decimals, 2, 0, 3)),
      }
    : undefined;
  const fieldMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(i.chainFieldMap ?? base.chainFieldMap ?? {}).slice(0, 40)) {
    fieldMap[str(k, 80)] = str(v, 40);
  }
  return {
    title: str(i.title ?? base.title, 60) || 'PROFORMA INVOICE',
    subtitle: str(i.subtitle ?? base.subtitle ?? '', 200) || undefined,
    taxMode: TAX_MODES.includes(i.taxMode) ? i.taxMode : base.taxMode,
    currency: (str(i.currency ?? base.currency, 8) || 'INR').toUpperCase(),
    units: (Array.isArray(i.units) ? i.units : base.units).map((u: unknown) => str(u, 20)).filter(Boolean).slice(0, 30),
    hsnDigits: [0, 4, 6, 8].includes(Number(i.hsnDigits)) ? Number(i.hsnDigits) : base.hsnDigits,
    hsnLabel: str(i.hsnLabel ?? base.hsnLabel, 20) || 'HSN',
    columns: i.columns !== undefined ? columns(i.columns) : base.columns,
    blocks,
    charges,
    defaults: {
      validityDays: Math.round(n(d.validityDays, base.defaults.validityDays, 0, 365)),
      advancePct: n(d.advancePct, base.defaults.advancePct, 0, 100),
      tolerancePct: n(d.tolerancePct, base.defaults.tolerancePct, 0, 100),
      deliveryDays: Math.round(n(d.deliveryDays, base.defaults.deliveryDays, 0, 3650)),
      taxRatePct: n(d.taxRatePct, base.defaults.taxRatePct, 0, 100),
      unit: str(d.unit ?? base.defaults.unit, 20) || 'pcs',
      roundTotal: d.roundTotal !== undefined ? !!d.roundTotal : base.defaults.roundTotal,
      variables,
    },
    terms: str(i.terms ?? base.terms, 20000),
    termsVersion: str(i.termsVersion ?? base.termsVersion, 60),
    numberPattern: str(i.numberPattern ?? base.numberPattern, 80) || base.numberPattern,
    bankAccountId: i.bankAccountId !== undefined ? str(i.bankAccountId, 60) || null : base.bankAccountId ?? null,
    firmId: i.firmId !== undefined ? str(i.firmId, 60) || null : base.firmId ?? null,
    showBuyerAcceptance: i.showBuyerAcceptance !== undefined ? !!i.showBuyerAcceptance : base.showBuyerAcceptance,
    footerNote: str(i.footerNote ?? base.footerNote ?? '', 200) || undefined,
    approval: {
      maxDiscountPct: i.approval ? nullablePct(i.approval.maxDiscountPct) : base.approval.maxDiscountPct,
      belowListPricePct: i.approval ? nullablePct(i.approval.belowListPricePct) : base.approval.belowListPricePct,
      approverUserIds: (Array.isArray(i.approval?.approverUserIds) ? i.approval.approverUserIds : base.approval.approverUserIds || [])
        .map((u: unknown) => str(u, 60))
        .filter(Boolean)
        .slice(0, 50),
      managersCanApprove:
        i.approval?.managersCanApprove !== undefined ? !!i.approval.managersCanApprove : base.approval.managersCanApprove !== false,
    },
    acceptanceChainId:
      i.acceptanceChainId !== undefined ? str(i.acceptanceChainId, 60) || null : base.acceptanceChainId ?? null,
    chainFieldMap: fieldMap,
    onAcceptStageId: i.onAcceptStageId !== undefined ? str(i.onAcceptStageId, 60) || null : base.onAcceptStageId ?? null,
    onPaidStageId: i.onPaidStageId !== undefined ? str(i.onPaidStageId, 60) || null : base.onPaidStageId ?? null,
    reminderDaysBefore: Math.round(n(i.reminderDaysBefore ?? base.reminderDaysBefore ?? 1, 1, 0, 30)),
    paymentSync: (() => {
      const p: any = i.paymentSync !== undefined ? i.paymentSync : base.paymentSync;
      if (!p || !str(p.formId, 60) || !str(p.orderField, 80)) return null;
      return {
        formId: str(p.formId, 60),
        orderField: str(p.orderField, 80),
        amountField: str(p.amountField, 80) || null,
        utrField: str(p.utrField, 80) || null,
        statusField: str(p.statusField, 80) || null,
        paidValue: str(p.paidValue, 200) || null,
      };
    })(),
    ...(packing ? { packing } : {}),
  };
}

export function emptySettings(orgName = ''): DocumentSettingsValue {
  return { companyName: orgName, address: '', identifiers: [], bankAccounts: [] };
}

export function normalizeSettings(input: Partial<DocumentSettingsValue> | undefined, current: DocumentSettingsValue): DocumentSettingsValue {
  const i: any = input || {};
  const pick = (k: keyof DocumentSettingsValue, max = 300) =>
    i[k] !== undefined ? str(i[k], max) : (current[k] as string | undefined);
  const banks: BankAccount[] = Array.isArray(i.bankAccounts)
    ? i.bankAccounts.slice(0, 10).map((b: any) => ({
        id: str(b?.id, 60) || randomUUID(),
        label: str(b?.label, 60) || 'Bank',
        accountName: str(b?.accountName, 120),
        bankName: str(b?.bankName, 120),
        accountNumber: str(b?.accountNumber, 40),
        ...(b?.ifsc ? { ifsc: str(b.ifsc, 20).toUpperCase() } : {}),
        ...(b?.swift ? { swift: str(b.swift, 20).toUpperCase() } : {}),
        ...(b?.branch ? { branch: str(b.branch, 200) } : {}),
        ...(b?.adCode ? { adCode: str(b.adCode, 40) } : {}),
        ...(b?.intermediaryBank ? { intermediaryBank: str(b.intermediaryBank, 200) } : {}),
        ...(b?.currency ? { currency: str(b.currency, 8).toUpperCase() } : {}),
        ...(b?.upiId ? { upiId: str(b.upiId, 80).toLowerCase() } : {}),
      }))
    : current.bankAccounts;
  const gstin = i.gstin !== undefined ? str(i.gstin, 15).toUpperCase() : current.gstin;
  return {
    companyName: pick('companyName', 200) || '',
    address: pick('address', 1000) || '',
    gstin: gstin || undefined,
    stateCode: (i.stateCode !== undefined ? str(i.stateCode, 2) : current.stateCode) || (gstin ? gstin.slice(0, 2) : undefined),
    stateName: pick('stateName', 60) || undefined,
    phone: pick('phone', 60) || undefined,
    email: pick('email', 120) || undefined,
    website: pick('website', 120) || undefined,
    logoKey: i.logoKey !== undefined ? str(i.logoKey, 400) || null : current.logoKey ?? null,
    signatureKey: i.signatureKey !== undefined ? str(i.signatureKey, 400) || null : current.signatureKey ?? null,
    identifiers: Array.isArray(i.identifiers)
      ? i.identifiers
          .slice(0, 15)
          .map((x: any) => ({ label: str(x?.label, 40), value: str(x?.value, 120) }))
          .filter((x: { label: string }) => x.label)
      : current.identifiers,
    bankAccounts: banks,
  };
}

/** Firm id for settings saved before firms existed (keeps their PI number series). */
export const LEGACY_FIRM_ID = 'main';

/** Read org_document_settings.value whatever its age (one seller object or a firms list). */
export function readOrgSettings(raw: unknown): OrgDocumentSettings {
  const v: any = raw || {};
  if (Array.isArray(v.firms)) {
    const firms: SellerFirm[] = v.firms.filter((f: any) => f && f.id);
    const def = firms.some((f) => f.id === v.defaultFirmId) ? v.defaultFirmId : firms[0]?.id ?? null;
    return { firms, defaultFirmId: def };
  }
  if (v.companyName !== undefined || v.address !== undefined) {
    return { firms: [{ ...(v as DocumentSettingsValue), id: LEGACY_FIRM_ID }], defaultFirmId: LEGACY_FIRM_ID };
  }
  return { firms: [], defaultFirmId: null };
}

/** Clean one firm from input, keeping its id; code = short letters for {FIRM}. */
export function normalizeFirm(input: any, current: SellerFirm | undefined, fallbackName = ''): SellerFirm {
  const base = current || { ...emptySettings(fallbackName), id: '' };
  const value = normalizeSettings(input, base);
  const code = input?.code !== undefined ? str(input.code, 12).toUpperCase().replace(/[^A-Z0-9-]/g, '') : current?.code;
  return { ...value, id: current?.id || str(input?.id, 60) || randomUUID(), ...(code ? { code } : {}) };
}
