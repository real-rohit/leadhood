import api from '@/utils/api';

/**
 * Vendor suite API client (docs/vendors/contracts.md §3). The shared axios instance unwraps the
 * response body (utils/api.ts), so every call resolves to the data. All routes need the Vendors page
 * on the server too (VendorsPageGuard).
 */

export type VendorKind = 'goods' | 'service' | 'other';
export type VendorOfferingStatus = 'ai_draft' | 'confirmed' | 'rejected';
export type VendorProfileStatus = 'active' | 'needs_check' | 'suggested_remove' | 'removed';
export type VendorVerdict =
  | 'goods_vendor'
  | 'service_vendor'
  | 'buyer'
  | 'auto_reply'
  | 'spam'
  | 'peer_business'
  | 'unclear';
export type VendorVerdictSource = 'rule' | 'ai' | 'human';
export type VendorProfileSource = 'chat' | 'label' | 'customer_type' | 'group' | 'capture' | 'import' | 'manual';
export type VendorCatalogueStatus = 'none' | 'requested' | 'received';
export type VendorOfferingSource = 'chat' | 'call' | 'pdf' | 'website' | 'group' | 'capture' | 'manual' | 'ai';
export type VendorMediaSource = 'chat' | 'group' | 'catalogue_pdf' | 'website' | 'upload';
export type VendorCatalogueKind = 'pdf' | 'website' | 'images';
export type VendorCatalogueRunStatus = 'queued' | 'reading' | 'done' | 'failed';
export type VendorListSort = 'last_contact' | 'products' | 'rate_date' | 'name' | 'best_match';
export type VendorListTab = 'all' | 'review' | 'suggested_remove';
export type VendorOutreachGoal = 'catalogue' | 'rates' | 'custom';
export type VendorOutreachCampaignStatus = 'active' | 'done' | 'cancelled';
export type VendorOutreachOutcome = 'catalogue_received' | 'no_answer' | 'not_interested' | 'wrong_number';
export type VendorBulkAction = 'verify' | 'unverify' | 'not_vendor' | 'keep' | 'recheck' | 'reprofile';

/** Verdicts that mean "a real vendor"; the rest (except unclear) put it on the "AI says not a vendor" list. */
export const VENDOR_KEEP_VERDICTS: readonly VendorVerdict[] = ['goods_vendor', 'service_vendor'];
export const VENDOR_OUTREACH_OUTCOMES: readonly VendorOutreachOutcome[] = [
  'catalogue_received',
  'no_answer',
  'not_interested',
  'wrong_number',
];

export interface VendorMediaRef {
  url?: string;
  storageKey?: string;
  mediaType?: string;
}

export interface VendorOfferingEvidence {
  kind: 'message' | 'call' | 'pdf' | 'website' | 'group' | 'manual';
  ref: string | null;
  excerpt: string | null;
}

export interface VendorOffering {
  id: string;
  rawName: string;
  normalizedKey: string;
  catalogProductId: string | null;
  catalogMatchScore: number | null;
  categoryId: string | null;
  categoryLabel: string | null;
  varietyKey: string | null;
  grade: string | null;
  sizes: string | null;
  thickness: string | null;
  quantity: string | null;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  notes: string | null;
  status: VendorOfferingStatus;
  confidence: number | null;
  mediaRefs: VendorMediaRef[];
  embedded: boolean;
  quotedAt?: string | null;
  evidence?: VendorOfferingEvidence[];
  source?: VendorOfferingSource | null;
  photoCount?: number;
  /** Publish-to-catalog: margin last applied, the vendor rate it was made from, when, and the state now. */
  marginPct?: string | null;
  marginFixed?: string | null;
  catalogCost?: string | null;
  catalogPublishedAt?: string | null;
  catalogState?: VendorCatalogState;
  createdAt: string;
  updatedAt: string;
}

export type VendorCatalogState = 'ready' | 'no_rate' | 'needs_confirm' | 'in_catalog' | 'published' | 'price_changed';
export interface VendorProductRow {
  offeringId: string;
  vendorId: string;
  vendorName: string;
  city: string | null;
  vendorPhone: string | null;
  name: string;
  categoryLabel: string | null;
  grade: string | null;
  sizes: string | null;
  thickness: string | null;
  quantity: string | null;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  quotedAt: string | null;
  status: VendorOfferingStatus;
  photoCount: number;
  thumbUrl: string | null;
  catalogState: VendorCatalogState;
  catalogProductId: string | null;
  updatedAt: string;
}

export type VendorProductShow = 'all' | 'missing_rate' | 'in_catalog' | 'not_in_catalog' | 'needs_review';

export type VendorMarginSource = 'item' | 'request' | 'org_default' | 'none';

export interface VendorCatalogPublishInput {
  items: Array<{ offeringId: string; marginPct?: number | null; marginFixed?: number | null }>;
  marginPct?: number | null;
  marginFixed?: number | null;
  categoryId?: string | null;
}

export interface VendorCatalogPreviewRow {
  offeringId: string;
  vendorId: string;
  vendorName: string;
  name: string;
  state: VendorCatalogState;
  cost: number | null;
  currency: string;
  unit: string | null;
  marginPct: number;
  marginFixed: number;
  marginSource: VendorMarginSource;
  sellingPrice: number | null;
  catalogPrice: number | null;
  productId: string | null;
  photoCount: number;
  warning: string | null;
}

export interface VendorCatalogPublishResult {
  results: Array<{
    offeringId: string;
    name: string;
    outcome: 'created' | 'updated' | 'skipped';
    productId: string | null;
    sellingPrice: number | null;
    photos: number;
    reason: string | null;
  }>;
  created: number;
  updated: number;
  skipped: number;
}

/** What a reviewer needs to judge whether this contact really sells to us. */
export interface VendorEvidence {
  customerMessages: Array<{ at: string; text: string }>;
  customerMessageCount: number;
  stage: string | null;
  customerType: string | null;
  purchases: number;
  leadCreatedAt: string | null;
  who: string | null;
}

export interface VendorMediaView {
  id: string;
  vendorId: string;
  offeringId: string | null;
  catalogueId: string | null;
  url: string | null;
  thumbUrl: string | null;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  source: VendorMediaSource;
  sourceRef: string | null;
  pageNumber: number | null;
  /** productName ?? aiProductName. */
  name: string | null;
  aiProductName: string | null;
  aiCaption: string | null;
  aiTags: string[];
  productName: string | null;
  caption: string | null;
  labelStatus: 'ai' | 'edited';
  embedded: boolean;
  embedError: string | null;
  createdAt: string;
}

export interface VendorCatalogueView {
  id: string;
  vendorId: string;
  kind: VendorCatalogueKind;
  url: string | null;
  fileName: string | null;
  status: VendorCatalogueRunStatus;
  pages: number | null;
  productsFound: number | null;
  photosFound: number | null;
  error: string | null;
  source: 'chat' | 'group' | 'upload' | 'link' | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface Vendor {
  id: string;
  leadId: string;
  conversationId: string | null;
  leadName: string | null;
  company: string | null;
  contactName: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  phone: string | null;
  website: string | null;
  vendorKind: VendorKind;
  notes: string | null;
  mediaRefs: VendorMediaRef[];
  lastContactAt: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  status: VendorProfileStatus;
  verdict: VendorVerdict | null;
  verdictConfidence: number | null;
  verdictReason: string | null;
  verdictSource: VendorVerdictSource | null;
  verdictAt: string | null;
  source: VendorProfileSource | null;
  aiSummary: string | null;
  aiSummaryEditedAt: string | null;
  aiCategories: string[];
  catalogueStatus: VendorCatalogueStatus;
  catalogueReceivedAt: string | null;
  mergedIntoId: string | null;
  profiledAt: string | null;
  profileError: string | null;
  offerings: VendorOffering[];
  evidence?: VendorEvidence;
}

export interface VendorLatestRate {
  offeringId: string;
  rawName: string;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  quotedAt: string | null;
}

export interface VendorListItem extends Vendor {
  photoCount: number;
  catalogueCount: number;
  offeringCount: number;
  thumbs: VendorMediaView[];
  latestRate: VendorLatestRate | null;
  matchScore?: number;
  hasChat: boolean;
}

export interface VendorTaskRow {
  id: string;
  title: string;
  status: string;
  dueAt: string | null;
  assignedToId: string | null;
  assigneeName: string | null;
  taskType: string | null;
  campaignId: string | null;
  outcome: string | null;
}

export interface VendorDetail extends VendorListItem {
  media: VendorMediaView[];
  catalogues: VendorCatalogueView[];
  evidence: VendorEvidence & {
    calls: Array<{ at: string | null; direction: string; durationSeconds: number | null; transcriptExcerpt: string | null }>;
  };
  tasks: VendorTaskRow[];
  duplicates: Array<{ id: string; name: string | null; phone: string | null; city: string | null }>;
  mergedFrom: Array<{ id: string; name: string | null }>;
}

export interface VendorStats {
  vendors: number;
  withProducts: number;
  withPhotos: number;
  withCatalogue: number;
  needsReview: number;
  suggestedRemove: number;
  removed: number;
  draftOfferings: number;
  openOutreach: number;
  photos: number;
  photosPending: number;
}

export interface VendorCategoryChip {
  key: string;
  label: string;
  categoryId: string | null;
  count: number;
}

export interface VendorFilterOption {
  value: string;
  /** Vendors with this city / offering this product. */
  count: number;
}

export interface VendorFilterOptions {
  cities: VendorFilterOption[];
  products: VendorFilterOption[];
}

/** Filters shared by the list, the export and the outreach picker. */
export interface VendorListFilters {
  search?: string;
  product?: string;
  category?: string;
  city?: string;
  kind?: VendorKind;
  status?: VendorProfileStatus;
  offeringStatus?: VendorOfferingStatus;
  hasOfferings?: boolean;
  verified?: boolean;
  verdict?: VendorVerdict;
  source?: VendorProfileSource;
  hasPhotos?: boolean;
  hasCatalogue?: boolean;
  noChat?: boolean;
  tab?: VendorListTab;
  sort?: VendorListSort;
}

export interface VendorListQuery extends VendorListFilters {
  cursor?: string;
  limit?: number;
  withTotal?: boolean;
}

export interface VendorCursorPage {
  items: VendorListItem[];
  nextCursor: string | null;
  total: number | null;
}

export interface VendorDuplicateGroup {
  key: string;
  vendors: Array<{
    id: string;
    name: string | null;
    city: string | null;
    phone: string | null;
    leadId: string;
    conversationId: string | null;
    offeringCount: number;
    photoCount: number;
    createdAt: string;
  }>;
}

export interface VendorSuiteSettings {
  aiProcessing: boolean;
  photoMatch: boolean;
  vendorMatches: boolean;
  dailyPhotoLimit: number;
  dailyPageLimit: number;
  /** Default margin when a vendor product is published to the catalog. */
  defaultMarginPct: number;
  defaultMarginFixed: number;
  /** Products posted in an "Add vendor products" WhatsApp group go to the catalog at the default margin. */
  groupAutoCatalog: boolean;
  /** The AI asks a vendor, in their private chat, for the rate of products that have none. */
  autoAskRates: boolean;
  usedToday: { photos: number; pages: number };
}

/** On a sent message (team only): the vendor who supplies a vendor product we sent. */
export interface MessageVendorSource {
  productId: string;
  productName: string;
  vendorId: string;
  vendorName: string;
  phone: string | null;
  city: string | null;
  conversationId: string | null;
  leadId: string;
  vendorRate: number | null;
  rateUnit: string | null;
  currency: string;
  sellingPrice: number | null;
  rateChanged: boolean;
}

export type UpdateVendorSuiteSettingsInput = Partial<Omit<VendorSuiteSettings, 'usedToday'>>;

export interface VendorVerdictResult {
  verdict: VendorVerdict;
  confidence: number;
  reason: string;
  source: VendorVerdictSource;
  status?: VendorProfileStatus;
}

export interface RemoveVendorOptions {
  /** Give the lead this customer type instead. */
  leadCustomerTypeId?: string;
  /** Clear the lead's customer type so the classifier re-types it. */
  clearLeadCustomerType?: boolean;
}

export interface SupplierMatch {
  vendorId: string;
  company: string | null;
  contactName: string | null;
  city: string | null;
  phone: string | null;
  leadId: string;
  conversationId: string | null;
  offeringId: string;
  offeringName: string;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  status: VendorOfferingStatus;
  score: number;
  matchedBy: Array<'keyword' | 'semantic' | 'variety' | 'name'>;
}

export interface SupplyMatchItem {
  name: string;
  count: number;
  vendors: SupplierMatch[];
}

export type UpdateVendorInput = Partial<
  Pick<Vendor, 'company' | 'contactName' | 'city' | 'state' | 'country' | 'phone' | 'website' | 'vendorKind' | 'notes' | 'aiSummary'>
> & {
  verified?: boolean;
  status?: 'active' | 'needs_check';
  catalogueStatus?: VendorCatalogueStatus;
};

export type UpdateOfferingInput = Partial<
  Pick<VendorOffering, 'rawName' | 'grade' | 'sizes' | 'thickness' | 'quantity' | 'rateUnit' | 'currency' | 'notes' | 'status' | 'categoryId'>
> & { rate?: string | number | null; quotedAt?: string | null };

export interface AddVendorInput {
  company: string;
  contactName?: string;
  phone?: string;
  country?: string;
  city?: string;
  website?: string;
  mainProducts?: string;
}

export interface AddVendorResult {
  results: Array<{ company: string; status: 'created' | 'updated' | 'existing_lead' | 'skipped'; vendorId?: string; leadId?: string; reason?: string }>;
  created: number;
  updated: number;
  skipped: number;
}

/** Drop empty strings / undefined so the query never carries params the server rejects. */
function cleanParams<T extends object>(q: T): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    out[k] = v as string | number | boolean;
  }
  return out;
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const RAW = { headers: { 'Content-Type': 'application/octet-stream' }, timeout: 0 };

export const VendorsService = {
  /** Cursor list (no `page`): { items, nextCursor, total }. */
  list(query: VendorListQuery): Promise<VendorCursorPage> {
    return api.get<VendorCursorPage>('/vendors', cleanParams(query));
  },
  stats(): Promise<VendorStats> {
    return api.get<VendorStats>('/vendors/stats');
  },
  categories(): Promise<{ items: VendorCategoryChip[] }> {
    return api.get<{ items: VendorCategoryChip[] }>('/vendors/categories');
  },
  /** Distinct cities and offered products, for the filter dropdowns. */
  filters(): Promise<VendorFilterOptions> {
    return api.get<VendorFilterOptions>('/vendors/filters');
  },
  duplicates(): Promise<{ groups: VendorDuplicateGroup[] }> {
    return api.get<{ groups: VendorDuplicateGroup[] }>('/vendors/duplicates');
  },
  /** Browser download of the CSV (filters, or just these ids). */
  async exportCsv(filters: VendorListFilters, ids?: string[]): Promise<void> {
    const params = cleanParams({ ...filters, ids: ids?.length ? ids.join(',') : undefined });
    const blob = await api.get<Blob>('/vendors/export', params, { responseType: 'blob' });
    saveBlob(blob, `vendors-${new Date().toISOString().slice(0, 10)}.csv`);
  },
  settings(): Promise<VendorSuiteSettings> {
    return api.get<VendorSuiteSettings>('/vendors/settings');
  },
  updateSettings(input: UpdateVendorSuiteSettingsInput): Promise<VendorSuiteSettings> {
    return api.patch<VendorSuiteSettings>('/vendors/settings', input);
  },
  products(params: { search?: string; show?: VendorProductShow; vendorId?: string; page?: number; limit?: number }): Promise<{
    items: VendorProductRow[];
    total: number;
    page: number;
    limit: number;
  }> {
    return api.get('/vendors/products', cleanParams(params));
  },
  previewCatalog(input: VendorCatalogPublishInput): Promise<{ rows: VendorCatalogPreviewRow[] }> {
    return api.post('/vendors/catalog/preview', input);
  },
  publishCatalog(input: VendorCatalogPublishInput): Promise<VendorCatalogPublishResult> {
    return api.post('/vendors/catalog/publish', input);
  },
  bulk(
    action: VendorBulkAction,
    vendorIds: string[],
    opts: { leadCustomerTypeId?: string; clearLeadCustomerType?: boolean } = {},
  ): Promise<{ action: VendorBulkAction; updated: number; skipped: Array<{ vendorId: string; reason: string }> }> {
    return api.post('/vendors/bulk', { action, vendorIds, ...opts });
  },
  get(id: string): Promise<VendorDetail> {
    return api.get<VendorDetail>(`/vendors/${id}`);
  },
  update(id: string, input: UpdateVendorInput): Promise<VendorDetail> {
    return api.patch<VendorDetail>(`/vendors/${id}`, input);
  },
  /** Run the vendor check now (rules, then AI). */
  check(id: string): Promise<VendorVerdictResult> {
    return api.post<VendorVerdictResult>(`/vendors/${id}/check`);
  },
  /** A person's decision on the AI's suggestion (owner / admin / manager). */
  decide(
    id: string,
    decision: 'not_vendor' | 'keep',
    opts: { leadCustomerTypeId?: string; clearLeadCustomerType?: boolean; note?: string } = {},
  ): Promise<VendorDetail> {
    return api.post<VendorDetail>(`/vendors/${id}/verdict`, { decision, ...opts });
  },
  merge(
    targetId: string,
    sourceIds: string[],
  ): Promise<{ target: VendorDetail; merged: number; offeringsMoved: number; mediaMoved: number; cataloguesMoved: number }> {
    return api.post(`/vendors/${targetId}/merge`, { sourceIds });
  },
  reprofile(id: string, withVerdict = false): Promise<{ queued: boolean }> {
    return api.post<{ queued: boolean }>(`/vendors/${id}/reprofile`, { withVerdict });
  },
  /** Kept for old flows only; the Vendors page uses decide(id, 'not_vendor'). */
  remove(id: string, opts: RemoveVendorOptions = {}): Promise<{ deleted: boolean; leadId: string; leadCustomerType: string | null }> {
    return api.delete(`/vendors/${id}`, { params: opts });
  },
  async forLead(leadId: string): Promise<Vendor | null> {
    return (await api.get<Vendor | null>(`/vendors/by-lead/${leadId}`)) || null;
  },
  suppliers(name: string): Promise<SupplierMatch[]> {
    return api.get<SupplierMatch[]>('/vendors/suppliers', { name });
  },
  async match(names: string[]): Promise<{ items: SupplyMatchItem[] }> {
    if (!names.length) return { items: [] };
    return api.get<{ items: SupplyMatchItem[] }>('/vendors/match', { names: names.join(',') });
  },
  /** Add one vendor by hand (same path as the Capture extension: lead + vendor profile, deduped by phone). */
  addVendor(input: AddVendorInput): Promise<AddVendorResult> {
    return api.post<AddVendorResult>('/vendors/capture', {
      site: 'Manual entry',
      importAs: 'vendor',
      vendors: [cleanParams(input)],
    });
  },
  addOffering(vendorId: string, input: UpdateOfferingInput & { rawName: string }): Promise<VendorOffering> {
    return api.post<VendorOffering>(`/vendors/${vendorId}/offerings`, input);
  },
  updateOffering(offeringId: string, input: UpdateOfferingInput): Promise<VendorOffering> {
    return api.patch<VendorOffering>(`/vendors/offerings/${offeringId}`, input);
  },
  async deleteOffering(offeringId: string): Promise<void> {
    await api.delete(`/vendors/offerings/${offeringId}`);
  },
};

// ---------------------------------------------------------------------------------------------
// Photos and catalogues (§3.2)
// ---------------------------------------------------------------------------------------------

export interface VendorPhotoSearchHit {
  vendorId: string;
  name: string;
  city: string | null;
  leadId: string;
  conversationId: string | null;
  score: number;
  photos: Array<{ mediaId: string; thumbUrl: string | null; name: string | null; score: number; offeringId: string | null }>;
  offerings: Array<{ id: string; rawName: string; rate: string | null; rateUnit: string | null; currency: string | null; quotedAt: string | null }>;
}

export interface VendorPhotoSearchResult {
  items: VendorPhotoSearchHit[];
  queryCaption: string | null;
}

export const VendorMediaApi = {
  list(
    vendorId: string,
    q: { offeringId?: string; q?: string; cursor?: string; limit?: number } = {},
  ): Promise<{ items: VendorMediaView[]; nextCursor: string | null; total: number | null }> {
    return api.get(`/vendors/${vendorId}/media`, cleanParams(q));
  },
  /** One photo as raw bytes. */
  upload(
    vendorId: string,
    file: Blob,
    meta: { fileName: string; mimeType: string; offeringId?: string; productName?: string; caption?: string },
  ): Promise<{ media: VendorMediaView; duplicate: boolean }> {
    return api.post(`/vendors/${vendorId}/media/upload`, file, { ...RAW, params: cleanParams(meta) });
  },
  update(mediaId: string, input: { productName?: string | null; caption?: string | null; offeringId?: string | null }): Promise<VendorMediaView> {
    return api.patch<VendorMediaView>(`/vendors/media/${mediaId}`, input);
  },
  remove(mediaId: string): Promise<{ deleted: true }> {
    return api.delete(`/vendors/media/${mediaId}`);
  },
  reEmbed(mediaId: string): Promise<{ queued: boolean }> {
    return api.post(`/vendors/media/${mediaId}/re-embed`);
  },
  /** Search vendors with a photo file (raw bytes). */
  searchByFile(file: Blob, mimeType: string, limit = 20): Promise<VendorPhotoSearchResult> {
    return api.post('/vendors/photo-search', file, { ...RAW, params: { mimeType, limit } });
  },
  /** Search vendors with a stored photo: a chat message or a vendor photo. */
  searchByRef(ref: { messageId?: string; mediaId?: string }, limit = 20): Promise<VendorPhotoSearchResult> {
    return api.post('/vendors/photo-search', { ...ref, limit });
  },
  catalogues(vendorId: string): Promise<VendorCatalogueView[]> {
    return api.get<VendorCatalogueView[]>(`/vendors/${vendorId}/catalogues`);
  },
  /** A PDF or one image, raw bytes (≤ 25 MB). */
  uploadCatalogue(vendorId: string, file: Blob, meta: { fileName: string; mimeType: string }): Promise<VendorCatalogueView> {
    return api.post(`/vendors/${vendorId}/catalogues/upload`, file, { ...RAW, params: meta });
  },
  addCatalogueLink(vendorId: string, url: string): Promise<VendorCatalogueView> {
    return api.post(`/vendors/${vendorId}/catalogues/link`, { url });
  },
  retryCatalogue(catalogueId: string): Promise<VendorCatalogueView> {
    return api.post(`/vendors/catalogues/${catalogueId}/retry`);
  },
};

// ---------------------------------------------------------------------------------------------
// Outreach campaigns (§3.3)
// ---------------------------------------------------------------------------------------------

export interface VendorOutreachProgress {
  campaignId: string;
  total: number;
  done: number;
  open: number;
  outcomes: Record<VendorOutreachOutcome, number>;
  perAgent: Array<{ userId: string; name: string | null; total: number; done: number; catalogueReceived: number; pending: number }>;
}

export interface VendorOutreachCampaign {
  id: string;
  organizationId: string;
  name: string;
  goal: VendorOutreachGoal;
  messageTemplate: string | null;
  assigneeIds: string[];
  vendorIds: string[];
  dueAt: string | null;
  status: VendorOutreachCampaignStatus;
  repeatDays: number | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VendorOutreachTaskView {
  taskId: string;
  vendorId: string;
  vendorName: string | null;
  leadId: string;
  conversationId: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  status: string;
  outcome: VendorOutreachOutcome | null;
  dueAt: string | null;
  completedAt: string | null;
}

/** Filter fields the outreach picker accepts (a subset of the list filters). */
export interface VendorOutreachFilter {
  search?: string;
  product?: string;
  category?: string;
  city?: string;
  kind?: VendorKind;
  hasCatalogue?: boolean;
  hasPhotos?: boolean;
  noChat?: boolean;
  source?: VendorProfileSource;
}

export interface VendorOutreachPick {
  vendorIds?: string[];
  filter?: VendorOutreachFilter;
  assigneeIds: string[];
}

export interface CreateVendorOutreachInput extends VendorOutreachPick {
  name: string;
  goal?: VendorOutreachGoal;
  messageTemplate?: string;
  dueAt: string;
  repeatDays?: number;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
}

export const VendorOutreachApi = {
  list(status: VendorOutreachCampaignStatus | 'all' = 'active'): Promise<{ items: Array<VendorOutreachCampaign & { progress: VendorOutreachProgress }> }> {
    return api.get('/vendor-outreach/campaigns', { status });
  },
  preview(input: VendorOutreachPick): Promise<{ vendorCount: number; perAgent: Array<{ userId: string; count: number }>; skipped: Array<{ vendorId: string; reason: string }> }> {
    return api.post('/vendor-outreach/preview', input);
  },
  create(input: CreateVendorOutreachInput): Promise<{ campaign: VendorOutreachCampaign; tasksCreated: number; skipped: Array<{ vendorId: string; reason: string }> }> {
    return api.post('/vendor-outreach/campaigns', input);
  },
  get(id: string): Promise<{ campaign: VendorOutreachCampaign; progress: VendorOutreachProgress; tasks: VendorOutreachTaskView[] }> {
    return api.get(`/vendor-outreach/campaigns/${id}`);
  },
  update(
    id: string,
    input: { name?: string; messageTemplate?: string | null; dueAt?: string; repeatDays?: number | null; status?: VendorOutreachCampaignStatus },
  ): Promise<VendorOutreachCampaign> {
    return api.patch(`/vendor-outreach/campaigns/${id}`, input);
  },
  outcome(taskId: string, outcome: VendorOutreachOutcome, note?: string): Promise<{ taskId: string; outcome: VendorOutreachOutcome; status: string }> {
    return api.post(`/vendor-outreach/tasks/${taskId}/outcome`, note ? { outcome, note } : { outcome });
  },
  /** Sends the campaign message in the vendor chat as the agent (WhatsApp window rules apply). */
  sendRequest(taskId: string, text?: string): Promise<{ messageId: string; conversationId: string; text: string }> {
    return api.post(`/vendor-outreach/tasks/${taskId}/send-request`, text ? { text } : {});
  },
};

// ---------------------------------------------------------------------------------------------
// Vendor matches under a customer photo (§3.4) — team only, never shown to customers
// ---------------------------------------------------------------------------------------------

export interface PhotoMatchVendor {
  vendorId: string;
  name: string;
  city: string | null;
  offeringName: string | null;
  mediaId?: string | null;
  thumbUrl?: string | null;
  /** 0–1, higher = closer. */
  score: number;
}

export interface MessagePhotoMatch {
  at: string;
  matchMode: 'exact' | 'similar' | 'empty';
  topDistance: number | null;
  productIds: string[];
  vendorMatchCount?: number;
  vendorMatches?: PhotoMatchVendor[];
}

export interface AskVendorDraft {
  vendorId: string;
  leadId: string;
  conversationId: string | null;
  draftText: string;
  attachment: { storageKey: string; url: string; mimeType: string } | null;
}

export const VendorPhotoMatchApi = {
  get(messageId: string): Promise<MessagePhotoMatch | null> {
    return api.get<MessagePhotoMatch | null>(`/vendors/photo-match/${messageId}`);
  },
  ask(messageId: string, vendorId: string): Promise<AskVendorDraft> {
    return api.post<AskVendorDraft>(`/vendors/photo-match/${messageId}/ask/${vendorId}`);
  },
};
