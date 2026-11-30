import api from '@/utils/api';

/** Sales ledger (package S1): one record per sale. REST contract: backend/src/modules/sales/README.md. */

export type SaleStatus = 'booked' | 'dispatched' | 'paid' | 'cancelled';
export type SaleSource = 'form_entry' | 'proforma' | 'trade_deal' | 'manual' | 'import';
export type SaleValueStanding = 'exact' | 'estimated' | 'missing';
export type SaleWinState = 'none' | 'proposed' | 'applied' | 'dismissed';
export type SalesGroupBy = 'period' | 'salesperson' | 'customer' | 'family' | 'leadSource';
export type SalesPeriod = 'day' | 'week' | 'month';

export interface SaleItem {
  productId?: string | null;
  name?: string | null;
  lotRef?: string | null;
  family?: string | null;
  quantity?: number | null;
  unit?: string | null;
  rate?: number | null;
  amount?: number | null;
}

export interface Sale {
  id: string;
  leadId: string | null;
  customerId: string | null;
  linkState: string;
  unlinked: boolean;
  saleDate: string;
  value: number | null;
  currency: string;
  valueStanding: SaleValueStanding;
  paidAmount: number;
  items: SaleItem[];
  productFamily: string | null;
  salespersonId: string | null;
  salespersonName: string | null;
  status: SaleStatus;
  source: SaleSource;
  sourceId: string;
  customerName: string | null;
  customerPhone: string | null;
  city: string | null;
  notes: string | null;
  winState: SaleWinState;
  repeatOfLeadId: string | null;
  /** S3: estimate basis (estimated only), why there is no value (missing only), who gave the value. */
  valueBasis?: { text: string; lines: SaleEstimateLine[]; estimatedAt: string } | null;
  valueMissingReason?: SaleMissingReason | null;
  valueGivenBy?: SaleValueGivenBy | null;
  valueSkipped?: boolean;
  valueAsked?: boolean;
  valueLocked?: boolean;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
}

export type SaleMissingReason =
  | 'no_items'
  | 'no_quantity'
  | 'no_price'
  | 'price_on_request'
  | 'unit_mismatch'
  | 'unit_unknown'
  | 'mixed_currency';

export interface SaleEstimateLine {
  name: string | null;
  quantity: number;
  unit: string | null;
  rate: number;
  amount: number;
  currency: string;
  source: 'proforma' | 'product';
  productName: string | null;
  proformaNumber: string | null;
  priceDate: string | null;
}

export interface SaleValueGivenBy {
  userId: string | null;
  name: string | null;
  phone: string | null;
  via: 'whatsapp_group' | 'web' | 'mobile' | 'mcp' | 'mark_customer';
  at: string;
  text?: string | null;
  confirmedEstimate?: boolean;
}

/** S3: a sum in one currency (totals never add currencies together). */
export interface CurrencyAmount {
  currency: string;
  value: number;
  sales: number;
}

/** S3: totals in the owner's reporting currency at the owner's rates; currencies with no rate apart. */
export interface ConvertedTotal {
  value: number;
  currency: string;
  unconverted: CurrencyAmount[];
}

export interface SaleListItem extends Sale {
  leadName: string | null;
  leadSource: string | null;
  customerDisplayName: string | null;
  salespersonDisplayName: string | null;
}

export interface SalesList {
  items: SaleListItem[];
  total: number;
  /** In `currency`; other currencies are in `byCurrency` (S3). */
  totalValue: number;
  currency?: string;
  byCurrency?: CurrencyAmount[];
  converted?: ConvertedTotal | null;
  missingValue: number;
  estimatedValue?: number;
  unlinked: number;
  limit: number;
  offset: number;
}

export interface SalesFilters {
  from?: string;
  to?: string;
  status?: string;
  source?: string;
  link?: 'linked' | 'unlinked';
  salespersonId?: string;
  customerId?: string;
  leadId?: string;
  family?: string;
  leadSource?: string;
  winState?: string;
  /** exact / estimated / missing, or to_confirm (S3). */
  valueStanding?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface SalesTotalsGroup {
  key: string;
  label: string | null;
  sales: number;
  value: number;
  paid: number;
  missingValue: number;
  estimatedValue: number;
  currency?: string;
  byCurrency?: CurrencyAmount[];
  converted?: ConvertedTotal | null;
}

export interface SalesTotals {
  groupBy: SalesGroupBy;
  period: SalesPeriod | null;
  groups: SalesTotalsGroup[];
  sales: number;
  value: number;
  currency?: string;
  byCurrency?: CurrencyAmount[];
  converted?: ConvertedTotal | null;
}

export interface SaleSourceRecord {
  kind: 'proforma' | 'trade_deal' | 'form_entry';
  id: string;
  // proforma
  number?: string | null;
  status?: string | null;
  currency?: string | null;
  grandTotal?: number;
  receivedTotal?: number;
  acceptedAt?: string | null;
  issueDate?: string | null;
  // trade deal
  dealNo?: string | null;
  stage?: string | null;
  totalValue?: number | null;
  qty?: number | null;
  unit?: string | null;
  customerRate?: number | null;
  // form entry
  formId?: string;
  formName?: string;
  submittedAt?: string;
  answers?: Array<{ key: string; label: string; value: unknown }>;
}

export interface SaleDetail {
  sale: Sale;
  lead: {
    id: string;
    name: string | null;
    phone: string | null;
    source: string | null;
    dealSequence: number | null;
    stageName: string | null;
    stageKind: string | null;
  } | null;
  sourceRecord: SaleSourceRecord | null;
}

export interface SaleInput {
  leadId?: string | null;
  saleDate?: string;
  value?: number | null;
  valueEstimated?: boolean;
  currency?: string;
  items?: SaleItem[];
  salespersonId?: string | null;
  status?: SaleStatus;
  customerName?: string | null;
  customerPhone?: string | null;
  city?: string | null;
  notes?: string | null;
}

export interface SalesSettings {
  moduleOn: boolean;
  autoMarkWon: boolean;
  repeatSaleGapDays: number;
  defaultCurrency: string;
  /** Tell the owner when a sale marks a lead Won (default on). */
  wonNoticeOn: boolean;
  wonNoticeTo: 'owner' | 'owner_admins';
  wonNoticeChannel: 'inapp' | 'inapp_whatsapp';
}

/** Parts of a sale a form question can fill. */
export const SALE_MAPPING_KEYS = [
  'customerName',
  'phone',
  'product',
  'lotRef',
  'family',
  'quantity',
  'unit',
  'rate',
  'amount',
  'currency',
  'date',
  'salesperson',
  'city',
  'notes',
] as const;
export type SaleMappingKey = (typeof SALE_MAPPING_KEYS)[number];

export type SaleFormMapping = Partial<Record<SaleMappingKey, string>> & {
  fixedUnit?: string;
  /** S3: currency of every entry when no question holds it. */
  fixedCurrency?: string;
  status?: 'booked' | 'dispatched' | 'paid';
};

export interface SaleForm {
  formId: string;
  name: string;
  recordsSale: boolean;
  mapping: SaleFormMapping;
  questions: Array<{ key: string; label: string; type: string | null }>;
}

export const SALES_KEYS = {
  all: ['sales'] as const,
  settings: ['sales', 'settings'] as const,
  list: (f: SalesFilters) => ['sales', 'list', f] as const,
  totals: (groupBy: SalesGroupBy, period: SalesPeriod, f: SalesFilters) => ['sales', 'totals', groupBy, period, f] as const,
  detail: (id: string) => ['sales', 'detail', id] as const,
  lead: (leadId: string) => ['sales', 'lead', leadId] as const,
  customer: (customerId: string) => ['sales', 'customer', customerId] as const,
  forms: ['sales', 'forms'] as const,
  valueSettings: ['sales', 'value-settings'] as const,
  toConfirm: (f: SalesFilters) => ['sales', 'to-confirm', f] as const,
  amountPlan: (formId: string) => ['sales', 'amount-plan', formId] as const,
  reminder: ['sales', 'value-reminder'] as const,
};

/** S3 sale-value settings (`/sales-value/settings`). Everything off by default. */
export interface SalesValueSettings {
  estimateMissing: boolean;
  askInGroup: boolean;
  digest: 'off' | 'daily' | 'weekly';
  digestToSalesperson: boolean;
  digestToOwner: boolean;
  reportingCurrency: string | null;
  fxRates: Record<string, number>;
  moduleOn: boolean;
  defaultCurrency: string;
}

export type SalesValuePatch = Partial<Omit<SalesValueSettings, 'moduleOn' | 'defaultCurrency'>> & {
  fxRatesRemove?: string[];
};

export interface AmountQuestionsPlan {
  formId: string;
  formName: string;
  quantityKey: string | null;
  unit: string | null;
  currency: string;
  add: Array<{ key: string; label: string; type: string; helpText?: string; emptyFormula?: string }>;
  insertAfter: string | null;
  mappingBefore: SaleFormMapping;
  mappingAfter: SaleFormMapping;
  nothingToAdd: boolean;
}

export interface SalesValueReminder {
  total: { estimated: number; missing: number };
  bySalesperson: Array<{ salespersonId: string | null; salespersonName: string | null; estimated: number; missing: number }>;
}

const clean = (f: SalesFilters) =>
  Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, string | number>;

export const SalesService = {
  list: (f: SalesFilters = {}) => api.get<SalesList>('/sales', clean(f)),
  totals: (groupBy: SalesGroupBy, period: SalesPeriod, f: SalesFilters = {}) =>
    api.get<SalesTotals>('/sales/totals', { ...clean(f), groupBy, period }),
  detail: (id: string) => api.get<SaleDetail>(`/sales/${id}`),
  forLead: (leadId: string) => api.get<SalesList>(`/sales/leads/${leadId}`),
  forCustomer: (customerId: string) => api.get<SalesList>(`/sales/customers/${customerId}`),
  create: (input: SaleInput) => api.post<Sale>('/sales', input),
  update: (id: string, input: SaleInput) => api.patch<Sale>(`/sales/${id}`, input),
  cancel: (id: string, reason?: string) => api.post<Sale>(`/sales/${id}/cancel`, reason ? { reason } : {}),
  link: (id: string, leadId: string) => api.post<Sale>(`/sales/${id}/link`, { leadId }),
  confirmWon: (id: string) => api.post(`/sales/${id}/confirm-won`),
  dismissWon: (id: string) => api.post(`/sales/${id}/dismiss-won`),
  settings: () => api.get<SalesSettings>('/sales/settings'),
  updateSettings: (patch: Partial<SalesSettings>) => api.patch<SalesSettings>('/sales/settings', patch),
  forms: () => api.get<SaleForm[]>('/sales/forms'),
  saveForm: (formId: string, body: { recordsSale?: boolean; mapping?: SaleFormMapping }) =>
    api.put<{ formId: string; recordsSale: boolean; mapping: SaleFormMapping }>(`/sales/forms/${formId}`, body),
};

/** Package S3: estimates, confirm list, settings, the sale-form helper (REST under /sales-value). */
export const SalesValueApi = {
  settings: () => api.get<SalesValueSettings>('/sales-value/settings'),
  updateSettings: (patch: SalesValuePatch) => api.patch<SalesValueSettings>('/sales-value/settings', patch),
  toConfirm: (f: { standing?: 'estimated' | 'missing'; salespersonId?: string; q?: string; limit?: number; offset?: number } = {}) =>
    api.get<SalesList>('/sales-value/to-confirm', clean(f as SalesFilters)),
  confirm: (saleId: string, body: { value?: number; currency?: string } = {}) =>
    api.post<Sale>(`/sales-value/${saleId}/confirm`, { ...body, via: 'web' }),
  estimate: (saleId: string, dryRun = false) => api.post(`/sales-value/${saleId}/estimate`, { dryRun }),
  amountPlan: (formId: string) => api.get<AmountQuestionsPlan>(`/sales-value/forms/${formId}/amount-questions`),
  addAmountQuestions: (formId: string) => api.post<AmountQuestionsPlan>(`/sales-value/forms/${formId}/amount-questions`),
  reminder: () => api.get<SalesValueReminder>('/sales-value/reminder'),
};

/** The API's 403 while the org has the sales ledger switched off. */
export function isSalesModuleOff(err: unknown): boolean {
  const e = err as { status?: number; response?: { status?: number; data?: { message?: unknown } }; message?: string } | null;
  const status = e?.status ?? e?.response?.status;
  if (status !== 403) return false;
  const msg = String(e?.response?.data?.message ?? e?.message ?? '');
  return /turned off/i.test(msg) || /sales ledger/i.test(msg);
}
