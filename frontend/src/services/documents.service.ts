import api from '@/utils/api';

/** Proforma invoices + packing lists (backend: modules/documents). Generic per org via templates. */

export type DocumentKind = 'proforma' | 'packing_list';
export type TaxMode = 'india_gst' | 'export_lut' | 'export_igst' | 'simple' | 'none';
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

export type BankAccount = {
  id?: string;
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
  upiId?: string;
};

export type DocumentSettings = {
  companyName: string;
  address: string;
  gstin?: string;
  stateCode?: string;
  phone?: string;
  email?: string;
  website?: string;
  logoKey?: string | null;
  signatureKey?: string | null;
  logoUrl?: string | null;
  identifiers: { label: string; value: string }[];
  bankAccounts: BankAccount[];
  gstinCheck?: { valid: boolean; stateCode: string | null; reason?: string } | null;
  configured?: boolean;
  /** Firm id (one org can sell under several firms). */
  id: string;
  /** Short code printed through {FIRM} in PI numbers. */
  code?: string;
};

export type OrgDocumentSettings = { firms: DocumentSettings[]; defaultFirmId: string | null; configured: boolean };

export type TemplateColumn = { key: string; label: string; type: 'text' | 'number' | 'select'; options?: string[]; required?: boolean };
export type TemplateCharge = { key: string; label: string; taxable: boolean; defaultAmount?: number };
export type TemplateBlock = { key: string; title: string; enabled: boolean; fields: { key: string; label: string; defaultValue?: string }[] };
export type PackingUnits = { lengthUnit: string; areaUnit: string; divisor: number };

/** Where packing rows come from: typed by hand, pulled from a production (ops) form, or both. */
export type PackingSourceConfig = {
  mode: 'manual' | 'chain' | 'both';
  formId?: string | null;
  rowsKey?: string | null;
  lotField?: string | null;
  lengthField?: string | null;
  widthField?: string | null;
  piecesField?: string | null;
  lessLengthField?: string | null;
  lessWidthField?: string | null;
  /** Question holding the unit the entry was measured in (inch / cm / mm); empty = the format's unit. */
  unitField?: string | null;
  columnMap?: Record<string, string>;
  /** Make the packing list by itself when an entry is saved (WhatsApp group, app, web). */
  autoCreate?: boolean;
  /** The entry's question holding the PI number. */
  piField?: string | null;
};

export type PackingConfig = PackingUnits & {
  lessCuts: number;
  /** Area rounding: 'row' (each row, default), 'total' (only the totals), 'truncate' (cut off, never up). */
  rounding?: 'row' | 'total' | 'truncate';
  /** Decimals for areas (0–3, default 2). */
  decimals?: number;
  columns: TemplateColumn[];
  source?: PackingSourceConfig;
};

/** Link PI payments with an FMS payment form (both directions). */
export type PaymentSyncConfig = {
  formId?: string | null;
  orderField?: string | null;
  amountField?: string | null;
  utrField?: string | null;
  statusField?: string | null;
  paidValue?: string | null;
};

export type PackingSourceItem = {
  submissionId: string;
  rowIndex: number;
  lot: string;
  pieces: number;
  length: number;
  width: number;
  date: string;
  extra: Record<string, string>;
  used: boolean;
};

export type ProformaReport = {
  totals: {
    count: number;
    sent: number;
    accepted: number;
    rejected: number;
    pendingApproval: number;
    value: number;
    acceptedValue: number;
    received: number;
    balance: number;
    conversionPct: number;
  };
  byStatus: { status: ProformaStatus; count: number; value: number }[];
  byAgent: { userId: string | null; name: string | null; count: number; sent: number; accepted: number; value: number; acceptedValue: number; received: number }[];
  byFirm: { firmName: string | null; count: number; value: number; acceptedValue: number }[];
};

export type DocumentTemplateConfig = {
  title: string;
  subtitle?: string;
  taxMode: TaxMode;
  currency: string;
  units: string[];
  hsnDigits: number;
  hsnLabel: string;
  columns: TemplateColumn[];
  blocks: TemplateBlock[];
  charges: TemplateCharge[];
  defaults: {
    validityDays: number;
    advancePct: number;
    tolerancePct: number;
    deliveryDays: number;
    taxRatePct: number;
    unit: string;
    roundTotal: boolean;
    variables: Record<string, string>;
  };
  terms: string;
  termsVersion: string;
  numberPattern: string;
  bankAccountId?: string | null;
  firmId?: string | null;
  showBuyerAcceptance: boolean;
  footerNote?: string;
  approval: {
    maxDiscountPct: number | null;
    belowListPricePct: number | null;
    approverUserIds?: string[];
    managersCanApprove?: boolean;
  };
  acceptanceChainId?: string | null;
  chainFieldMap?: Record<string, string>;
  packing?: PackingConfig;
  /** Move the lead to this stage when the buyer accepts / when fully paid (null = don't move). */
  onAcceptStageId?: string | null;
  onPaidStageId?: string | null;
  /** Remind the agent this many days before validity ends (0 = off). */
  reminderDaysBefore?: number;
  paymentSync?: PaymentSyncConfig | null;
};

export type DocumentTemplate = {
  id: string;
  kind: DocumentKind;
  name: string;
  isDefault: boolean;
  isActive: boolean;
  config: DocumentTemplateConfig;
  version: number;
  createdAt: string;
};

export type TemplatePreset = { key: 'domestic_gst' | 'export' | 'simple' | 'packing_list'; name: string; kind: DocumentKind; config: DocumentTemplateConfig };

export type ChainOption = {
  id: string;
  name: string;
  active: boolean;
  usable: boolean;
  startForm: { id: string; name: string; fields: { key: string; label: string; type: string; required: boolean }[] } | null;
  subjectKeyField: string | null;
};

export type HsnRow = { code: string; description: string; kind: 'hsn' | 'sac'; orgRatePct: number | null };
export type HsnRate = { id: string; code: string; description: string | null; taxRatePct: string; effectiveFrom: string; note: string | null };

export type ProformaItem = {
  id?: string;
  productId?: string | null;
  description: string;
  hsn?: string;
  qty: number;
  unit: string;
  rate: number;
  discountPct?: number;
  taxRatePct?: number | null;
  extra?: Record<string, string>;
};

export type PackingRow = {
  id?: string;
  lot: string;
  length: number;
  width: number;
  less: { length: number; width: number }[];
  /** Identical pieces in this row (default 1). */
  pieces?: number;
  sourceSubmissionId?: string;
  extra?: Record<string, string>;
};

export type PartyDetails = {
  name: string;
  address?: string;
  gstin?: string;
  stateCode?: string;
  contact?: string;
  phone?: string;
  email?: string;
  country?: string;
};

export type ProformaData = {
  firmId?: string | null;
  buyer: PartyDetails;
  blocks: Record<string, Record<string, string>>;
  placeOfSupplyStateCode?: string;
  poRef?: string;
  items: ProformaItem[];
  charges: { key: string; label: string; amount: number; taxable: boolean }[];
  notes?: string;
  terms: { advancePct: number; tolerancePct: number; deliveryDays: number; validityDays: number };
  packingRows?: PackingRow[];
  packingHeader?: Record<string, string>;
  /** This packing list's own units (else the template's). */
  packingUnits?: PackingUnits | null;
};

export type ProformaTotals = {
  itemsSubtotal: number;
  discountTotal: number;
  chargesTotal: number;
  taxableValue: number;
  taxLines: { label: string; ratePct: number; amount: number }[];
  taxTotal: number;
  roundOff: number;
  grandTotal: number;
  totalQty: number;
  amountInWords: string;
  toleranceNote: string;
};

export type PackingTotals = {
  pieces: number;
  gross: number;
  less: number;
  net: number;
  lots: { lot: string; pieces: number; gross: number; less: number; net: number }[];
  rows: { id: string; gross: number; less: number; net: number }[];
};

export type ProformaPayment = {
  id: string;
  amount: string;
  receivedOn: string;
  mode: string;
  reference: string | null;
  note: string | null;
  createdAt: string;
};

export type ProformaListRow = {
  id: string;
  leadId: string | null;
  leadName: string | null;
  templateId: string | null;
  kind: DocumentKind;
  number: string | null;
  status: ProformaStatus;
  version: number;
  currency: string;
  issueDate: string | null;
  validUntil: string | null;
  grandTotal: string;
  receivedTotal: string;
  balance: number;
  buyerName: string | null;
  firmName: string | null;
  firmId: string | null;
  sourceProformaId: string | null;
  createdAt: string;
  sentAt: string | null;
  acceptedAt: string | null;
  /** Packing lists: customer phone (lead's, else typed on the list), pieces, net area, header, PDF made. */
  buyerPhone?: string | null;
  pieces?: number | string | null;
  netArea?: number | string | null;
  areaUnit?: string | null;
  packingHeader?: Record<string, string> | null;
  hasPdf?: boolean;
};

export type LinkCustomerResult =
  | { found: false; phone: string }
  | { found: true; createdLead: boolean; leadId: string; leadName: string; proforma: Proforma };

export type Proforma = Omit<ProformaListRow, 'leadName' | 'buyerName' | 'buyerPhone' | 'pieces' | 'netArea' | 'areaUnit' | 'packingHeader' | 'hasPdf'> & {
  data: ProformaData;
  totals: ProformaTotals | PackingTotals | null;
  approvalReasons: string[];
  statusNote: string | null;
  acceptedVia: string | null;
  acceptedByName: string | null;
  chainSubmissionId: string | null;
  payments: ProformaPayment[];
  versions: { id: string; version: number; number: string | null; status: ProformaStatus; createdAt: string }[];
  publicUrl: string | null;
  hasPdf: boolean;
  advanceDue: number;
  createdBy: string | null;
};

export type Prefill = { templateId: string; templateName: string; config: DocumentTemplateConfig; data: ProformaData };

const fileBody = async (file: File) => {
  const fileData = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  return { fileData, fileName: file.name, mimeType: file.type || 'application/octet-stream' };
};

export const DocumentsService = {
  // settings
  settings: () => api.get<OrgDocumentSettings>('/documents/settings'),
  /** firms replaces the whole list (keep ids); defaultFirmId picks the default. */
  updateSettings: (data: { firms: Partial<DocumentSettings>[]; defaultFirmId: string | null }) =>
    api.put<OrgDocumentSettings>('/documents/settings', data),
  uploadImage: async (kind: 'logo' | 'signature', file: File, firmId: string) =>
    api.post<OrgDocumentSettings>('/documents/settings/image', { kind, firmId, ...(await fileBody(file)) }),
  presets: () => api.get<TemplatePreset[]>('/documents/template-presets'),
  templates: (params?: { kind?: DocumentKind; activeOnly?: boolean }) =>
    api.get<DocumentTemplate[]>('/documents/templates', params),
  createTemplate: (data: { name: string; preset?: TemplatePreset['key']; config?: Partial<DocumentTemplateConfig>; isDefault?: boolean }) =>
    api.post<DocumentTemplate>('/documents/templates', data),
  updateTemplate: (id: string, data: { name?: string; config?: Partial<DocumentTemplateConfig>; isDefault?: boolean; isActive?: boolean }) =>
    api.patch<DocumentTemplate>(`/documents/templates/${id}`, data),
  deleteTemplate: (id: string) => api.delete<{ success: boolean; archived: boolean }>(`/documents/templates/${id}`),
  chains: () => api.get<{ tokens: string[]; chains: ChainOption[] }>('/documents/chains'),
  // HSN
  searchHsn: (q: string, limit = 20) => api.get<HsnRow[]>('/documents/hsn/search', { q, limit }),
  hsnMasterStatus: () =>
    api.get<{ count: number; lastUpdatedAt: string | null; sourceUrl: string; pageUrl: string; refreshDays: number }>(
      '/documents/hsn/master-status',
    ),
  hsnRates: () => api.get<HsnRate[]>('/documents/hsn/rates'),
  setHsnRate: (data: { code: string; taxRatePct: number; effectiveFrom?: string; note?: string }) =>
    api.put<HsnRate>('/documents/hsn/rates', data),
  deleteHsnRate: (id: string) => api.delete(`/documents/hsn/rates/${id}`),
  // proformas
  list: (params?: { leadId?: string; status?: string; kind?: DocumentKind; q?: string; unlinked?: boolean; limit?: number; offset?: number }) =>
    api.get<ProformaListRow[]>('/proformas', params),
  get: (id: string) => api.get<Proforma>(`/proformas/${id}`),
  prefill: (leadId: string, templateId?: string) => api.get<Prefill>('/proformas/prefill', { leadId, templateId }),
  create: (data: { leadId: string; templateId?: string; data?: ProformaData }) => api.post<Proforma>('/proformas', data),
  update: (id: string, data: { templateId?: string; data?: Partial<ProformaData> }) => api.patch<Proforma>(`/proformas/${id}`, data),
  remove: (id: string) => api.delete(`/proformas/${id}`),
  preview: (id: string) => api.get<{ html: string }>(`/proformas/${id}/preview`),
  /** PDF bytes (auth needed, so no plain link). */
  pdf: (id: string) => api.get<Blob>(`/proformas/${id}/pdf`, undefined, { responseType: 'blob' }),
  generate: (id: string) => api.post<Proforma>(`/proformas/${id}/generate`),
  approve: (id: string) => api.post<Proforma>(`/proformas/${id}/approve`),
  rejectApproval: (id: string, reason?: string) => api.post<Proforma>(`/proformas/${id}/reject-approval`, { reason }),
  send: (id: string, data: { conversationId?: string; message?: string; providerInstanceId?: string } = {}) =>
    api.post<{ proforma: Proforma }>(`/proformas/${id}/send`, data),
  markSent: (id: string) => api.post<Proforma>(`/proformas/${id}/mark-sent`),
  accept: async (id: string, data: { name?: string; note?: string; po?: File | null }) => {
    const po = data.po ? await fileBody(data.po) : null;
    return api.post<Proforma>(`/proformas/${id}/accept`, {
      name: data.name,
      note: data.note,
      ...(po ? { via: 'po_upload', poFileData: po.fileData, poFileName: po.fileName, poMimeType: po.mimeType } : { via: 'agent' }),
    });
  },
  reject: (id: string, reason?: string) => api.post<Proforma>(`/proformas/${id}/reject`, { reason }),
  cancel: (id: string, reason?: string) => api.post<Proforma>(`/proformas/${id}/cancel`, { reason }),
  revise: (id: string) => api.post<Proforma>(`/proformas/${id}/revise`),
  addPayment: (id: string, data: { amount: number; receivedOn?: string; mode?: string; reference?: string; note?: string }) =>
    api.post<Proforma>(`/proformas/${id}/payments`, data),
  deletePayment: (id: string, paymentId: string) => api.delete<Proforma>(`/proformas/${id}/payments/${paymentId}`),
  /** Packing list → its customer by phone; create=true makes a lead when none has the number. */
  linkCustomer: (id: string, data: { phone?: string; leadId?: string; name?: string; create?: boolean }) =>
    api.post<LinkCustomerResult>(`/proformas/${id}/link-customer`, data),
  createPackingList: (data: { proformaId?: string; leadId?: string; templateId?: string }) =>
    api.post<Proforma>('/proformas/packing-lists', data),
  packingSource: (id: string, q?: string) =>
    api.get<{ mode: PackingSourceConfig['mode']; formName: string | null; items: PackingSourceItem[] }>(
      `/proformas/${id}/packing-source`,
      q ? { q } : undefined,
    ),
  packingImport: (id: string, submissionIds: string[]) =>
    api.post<Proforma>(`/proformas/${id}/packing-import`, { submissionIds }),
  report: (from: string, to: string) => api.get<ProformaReport>('/proformas/report', { from, to }),
};

/** Packing list as CSV (Excel), downloaded by the browser. */
export async function downloadPackingCsv(id: string, fileName: string) {
  const blob = await api.get<Blob>(`/proformas/${id}/csv`, undefined, { responseType: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function downloadProformaPdf(id: string, fileName: string) {
  const blob = await DocumentsService.pdf(id);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
