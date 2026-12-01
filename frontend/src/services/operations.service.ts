import { api } from '../utils/api';
import type {
  OpsFieldDefinition,
  OpsFieldType,
  OpsStageDefinition,
} from '@/components/operations/ops-field-types';

export type { OpsFieldDefinition, OpsFieldType, OpsStageDefinition };

export interface OpsFlowTemplate {
  id: string;
  organizationId: string;
  name: string;
  description?: string;
  logicalTemplateId: string;
  version: number;
  status: 'draft' | 'published' | 'archived';
  stages: OpsStageDefinition[];
  settings?: Record<string, unknown>;
  publishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OpsRecord {
  id: string;
  organizationId: string;
  templateId: string;
  templateVersion: number;
  externalId: string;
  label: string;
  currentStageId?: string | null;
  status: string;
  assigneeId?: string | null;
  ownerId?: string | null;
  currentDepartment?: string | null;
  assigneeName?: string | null;
  ownerName?: string | null;
  leadId?: string;
  conversationId?: string;
  stageEnteredAt?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface OpsDepartment {
  departmentKey: string;
  displayLabel?: string;
  members: { userId: string; name: string; email: string }[];
}

export interface OpsQueueSummary {
  mine: number;
  unassigned: number;
  departments: string[];
}

export interface ControlTowerSummary {
  activeCount: number;
  completedToday: number;
  publishedTemplates: number;
  stageCounts: Record<string, number>;
  bottlenecks: { stageId: string; label: string; count: number }[];
  templates: { id: string; name: string; stageCount: number }[];
  overdue?: Array<{
    id: string;
    label: string;
    externalId: string;
    stageId: string;
    stageLabel: string;
    hoursOverdue: number;
  }>;
  overdueCount?: number;
  unassignedActive?: number;
  waitingMerge?: number;
  fanOutChildren?: number;
}

export interface OpsNotificationRule {
  id: string;
  event: string;
  channels: string[];
  audience: string[];
  customUserIds: string[];
  enabled: boolean;
}

export interface OpsOrgSettings {
  crmHandoff: {
    enabled: boolean;
    templateId: string | null;
  };
  whatsappOnComplete: boolean;
  unassignedAgingHours: number;
  maxStageVisits?: number;
}

export const OperationsService = {
  flowFlags() {
    return api.get<{
      selectOther: boolean;
      formulaFields: boolean;
      tristateBoolean: boolean;
      datetimeFields: boolean;
      crossStageShowif?: boolean;
      loopbackRouting?: boolean;
    }>('/operations/flow-flags');
  },

  uploadOpsMedia(body: {
    fileName: string;
    mimeType: string;
    fileData: string;
    contextId?: string;
  }) {
    return api.post<{
      storageKey: string;
      mimeType: string;
      fileName: string;
      size?: number;
    }>('/operations/media/upload', body);
  },
};

// ---------------------------------------------------------------------------
// Operations Forms (standalone data-collection forms)
// ---------------------------------------------------------------------------

export interface OpsFormAudience {
  mode: 'all' | 'roles' | 'users';
  roles?: ('agent' | 'manager')[];
  userIds?: string[];
}

/** What a slip does to its lead once the form's "Link to lead" phone question matches one. */
export interface OpsFormLeadLink {
  /** No lead with that number: create one (true) or ignore the slip. */
  createLead?: boolean;
  /** Question whose answer names a created lead. */
  nameKey?: string;
  actions?: {
    stageId?: string;
    tags?: string[];
    /** Lead Field key → form question key. */
    fieldMap?: Record<string, string>;
    assign?: { mode: 'submitter' | 'user'; userId?: string; onlyIfUnassigned?: boolean };
    note?: string;
  };
}

export interface OpsAiSettings {
  mcpToolMode: 'full' | 'compact';
}

export type OpsFormRule = {
  left: string;
  op: 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'required_if';
  right: string | number;
  message: string;
};

export interface OpsFormSettings {
  /** For AI: when this form is used and from what. */
  aiPurpose?: string;
  aiExamples?: Array<Record<string, unknown>>;
  rules?: OpsFormRule[];
  duplicateCheck?: { keys: string[]; windowDays?: number } | null;
  howToVideoUrl?: string;
  autoTimestamp?: boolean;
  stockReceipt?: boolean;
  /** App may save entries with no internet and send them later. Unset = allowed. */
  allowOffline?: boolean;
  priorEntryKey?: string | null;
  priorEntryShowKeys?: string[];
  leadLink?: OpsFormLeadLink;
  /** Master list: entries are list items named by this question (Operations → Masters). */
  master?: { nameKey: string } | null;
}

export interface OpsForm {
  id: string;
  organizationId: string;
  name: string;
  description?: string | null;
  fields: OpsFieldDefinition[];
  audience: OpsFormAudience;
  settings: OpsFormSettings;
  status: 'draft' | 'published' | 'archived';
  /** Owner groups (Task Engine) this form sits in. */
  groupIds?: string[];
  /** Folder on the forms list; null = no folder. */
  folder?: string | null;
  createdBy?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  submissionsCount?: number;
}

export interface OpsFormSubmission {
  id: string;
  formId: string;
  formSnapshot: OpsFieldDefinition[];
  payload: Record<string, unknown>;
  linkedSubmissionIds?: string[] | null;
  submittedBy?: string | null;
  submitterName?: string | null;
  submitterEmail?: string | null;
  createdAt: string;
  updatedAt?: string;
  updatedBy?: string | null;
  deletedAt?: string | null;
}

/** One earlier version of an entry: the answers that an edit replaced. */
export interface OpsFormSubmissionVersion {
  version: number;
  payload: Record<string, unknown>;
  savedBy?: string | null;
  savedByName?: string | null;
  savedAt?: string | null;
  replacedBy?: string | null;
  replacedByName?: string | null;
  replacedAt: string;
  fieldsChanged?: string[] | null;
}

export interface OpsFormSubmissionVersions {
  current: { payload: Record<string, unknown>; savedBy?: string | null; savedAt?: string | null };
  /** Newest first. */
  data: OpsFormSubmissionVersion[];
}

export interface OpsFormEvent {
  id: string;
  formId: string | null;
  event:
    | 'created'
    | 'updated'
    | 'published'
    | 'archived'
    | 'deleted'
    | 'submission_deleted'
    | 'submission_edited'
    | 'submission_removed'
    | 'submission_restored'
    | 'submission_created'
    | 'stock_item_created'
    | 'stock_item_updated'
    | 'stock_item_deleted'
    | 'stock_linked'
    | 'stock_unlinked'
    | 'stock_used'
    | 'stock_received'
    | 'widgets_updated';
  changes: Record<string, unknown>;
  actorId?: string | null;
  actorName?: string | null;
  createdAt: string;
}

export interface OpsWorkerLogItem {
  id: string;
  formId: string;
  formName: string;
  payload: Record<string, unknown>;
  formSnapshot: OpsFieldDefinition[];
  submittedBy?: string | null;
  submitterName?: string | null;
  createdAt: string;
}

export interface OpsUnit {
  id: string;
  code: string;
  label: string;
  family: string;
  factor: string;
  aliases?: string[];
}

/** An org's saved formula (form builder "Save as preset"). */
export interface OpsFormulaPreset {
  id: string;
  name: string;
  expression: string;
  description?: string;
}

export interface OpsStockItem {
  id: string;
  name: string;
  unit: string;
  onHand: string;
  avgRate: string;
  aliases?: string[];
  reorderLevel?: string | null;
  trackLots?: boolean;
  leadDays?: number | null;
  lastInQty?: string | null;
  lastInRate?: string | null;
  lastOutQty?: string | null;
  lastOutLabel?: string | null;
}

export interface OpsStockOverviewItem extends OpsStockItem {
  value: number;
  in30: number;
  out30: number;
  outAmount30: number;
  waste30: number;
  daysLeft: number | null;
}

export interface OpsStockOverview {
  totals: { stockValue: number; inMonth: number; outMonth: number; wasteMonth: number; items: number };
  items: OpsStockOverviewItem[];
}

export interface OpsStockLinkSuggestion {
  formId: string;
  formName: string;
  fieldKey: string;
  fieldLabel: string;
  itemId: string;
  itemName: string;
  reason: string;
  score: number;
}

export interface OpsCostReport {
  groupBy: 'item' | 'form' | 'worker' | 'month' | 'vendor' | 'kind' | 'key' | 'field';
  mode: 'used' | 'bought';
  rows: {
    key: string;
    label: string;
    amount: number;
    waste: number;
    qty: number | null;
    unit: string | null;
    moves: number;
    slips: number;
    items: number;
  }[];
  total: number;
  waste: number;
  material?: number;
  other?: number;
}

export interface OpsCostHead {
  id: string;
  name: string;
  unit: string;
  active: boolean;
  deleted: boolean;
  currentRate: number | null;
  currentFrom: string | null;
  rates: { id: string; rate: number; effectiveFrom: string; usedByLines: boolean }[];
}

export interface OpsCostMapping {
  id: string;
  formId: string;
  formName: string;
  headId: string;
  headName: string;
  headUnit: string;
  quantityMode: 'field' | 'duration';
  fieldKey: string;
  endFieldKey: string | null;
  fieldLabel: string | null;
  endFieldLabel: string | null;
  active: boolean;
}

export interface OpsStockLocation {
  id: string;
  name: string;
  isDefault: boolean;
  archivedAt: string | null;
  items: number;
  value: number;
}

export interface OpsStockPlaces {
  balances: { locationId: string; name: string; onHand: number }[];
  lots: {
    id: string;
    code: string;
    locationId: string | null;
    qtyIn: number;
    onHand: number;
    rate: number;
    vendorName: string | null;
    billNo: string | null;
    receivedAt: string;
  }[];
}

export interface OpsReorderSuggestion {
  itemId: string;
  itemName: string;
  unit: string;
  onHand: number;
  reorderLevel: number | null;
  daysLeft: number | null;
  pending: number;
  suggestedQty: number;
  vendorName: string | null;
  lastRate: number;
}

export interface OpsPurchaseOrder {
  id: string;
  number: string;
  vendorName: string;
  vendorPhone: string | null;
  status: 'draft' | 'approved' | 'partly_received' | 'received' | 'cancelled';
  locationId: string | null;
  note: string | null;
  expectedOn: string | null;
  createdAt: string;
  lines: { id: string; itemId: string; itemName: string; unit: string; qty: number; rate: number; receivedQty: number }[];
  total: number;
  message: string;
  whatsappUrl: string | null;
}

export interface OpsCostKey {
  id: string;
  formId: string;
  formName: string;
  fieldKey: string;
  label: string;
}

export interface OpsCostKeySuggestion {
  formId: string;
  formName: string;
  fieldKey: string;
  fieldLabel: string;
  label: string;
}

export interface OpsRateHistory {
  points: { createdAt: string; rate: number; qty: number; vendorName: string | null; billNo: string | null; kind: string | null }[];
  vendors: { vendor: string; rate: number; at: string; count: number }[];
  lastChangePct: number | null;
}

export interface OpsStockMove {
  id: string;
  direction: 'in' | 'out';
  qty: string;
  rate: string;
  amount: string;
  note: string | null;
  formId: string | null;
  formName: string | null;
  submissionId: string | null;
  createdAt: string;
  balanceAfter: number;
  kind: string | null;
  reason: string | null;
  vendorName: string | null;
  billNo: string | null;
  dimensions: Record<string, string>;
}

export interface OpsStockImportLine {
  submissionId: string;
  slot: string;
  itemName: string;
  qty: number;
  unit: string;
  rate: number;
  context: string;
  createdAt: string;
  suggestedItemId: string | null;
  alreadyImported: boolean;
}

export interface OpsStockLink {
  id: string;
  formId: string;
  formName: string;
  fieldKey: string;
  itemId: string;
  itemName: string;
  locationId?: string | null;
}

export interface OpsBlockCost {
  matches: { id: string; formName: string }[];
  lines: {
    itemName: string;
    unit: string;
    qty: string;
    rate: string;
    amount: string;
    formName: string | null;
    createdAt: string;
  }[];
  total: number;
}

export interface OpsWorkerLog {
  entries: OpsWorkerLogItem[];
  lastFilled: { userId: string | null; formId: string; at: string }[];
}

export interface OpsFormActivityItem extends OpsFormEvent {
  formName: string;
  formDeleted: boolean;
}

export interface OpsFormAnalytics {
  formId: string;
  formName: string;
  formDeleted: boolean;
  days: number;
  totals: { total: number; today: number; last7d: number; last30d: number };
  trend: { day: string; count: number }[];
  topSubmitters: { userId: string | null; name: string | null; count: number }[];
  numericTotals: { key: string; label: string; sum: number; avg: number; count: number }[];
  selectBreakdowns: {
    key: string;
    label: string;
    values: { value: string; count: number }[];
  }[];
  period?: {
    days: number;
    totals: { total: number; today: number; last7d: number; last30d: number };
    numericTotals: { key: string; label: string; sum: number; avg: number; count: number }[];
    selectBreakdowns: {
      key: string;
      label: string;
      values: { value: string; count: number }[];
    }[];
    topSubmitters: { userId: string | null; name: string | null; count: number }[];
  };
  health?: {
    available: boolean;
    opens: number;
    completes: number;
    avgFillSeconds: number | null;
    dropOffRate: number | null;
  };
}

export interface OpsFormsFeatureFlags {
  lookup: boolean;
  lookupAnswerPull: boolean;
  health: boolean;
  widgets: boolean;
  groupInherit?: boolean;
  creatableSelect?: boolean;
  flowTriggerEnv: boolean;
  flowTrigger: boolean;
}

export interface OpsFormsSummary {
  totalForms: number;
  publishedForms: number;
  totalSubmissions: number;
  todaySubmissions: number;
  perForm: { formId: string; formName: string; count: number; lastAt: string }[];
}

/** Form data health (backend forms.service dataHealth) — keep in step. */
export interface OpsFormDataHealth {
  formId: string;
  total: number;
  oldVersion: number;
  textNumbers: {
    convertible: number;
    notNumbers: { submissionId: string; label: string; key: string; value: string }[];
    notNumbersCount: number;
  };
  missingUnits: number;
  orphanAnswers: { key: string; entries: number }[];
  outliers: {
    submissionId: string;
    key: string;
    question: string;
    label: string;
    value: number;
    unit: string | null;
    usual: number;
    factor: number;
  }[];
  outliersCount: number;
  fixable: number;
  healthy: boolean;
}

export interface OpsFormDataFixResult {
  dryRun: boolean;
  total: number;
  fixed: number;
  unchanged: number;
  skipped: { submissionId: string; why: string }[];
  failed: { submissionId: string; why: string }[];
}

export const OpsFormsService = {
  listForms(groupId?: string | null) {
    return api.get<OpsForm[]>('/operations/forms', groupId ? { groupId } : undefined);
  },

  getSummary() {
    return api.get<OpsFormsSummary>('/operations/forms/summary');
  },

  /** Work progress of the org's FMS chain (columns/labels come from the chain setup). */
  blockProgress(templateId?: string | null) {
    return api.get<{
      templateId: string | null;
      templateName: string | null;
      chains: { id: string; name: string }[];
      /** What the chain calls one item; null = not set. */
      subjectLabel: string | null;
      subjectKeyField: string | null;
      subjectKeyLabel: string | null;
      infoFields: { key: string; label: string }[];
      steps: { key: string; label: string }[];
      blocks: {
        id: string;
        subjectKey: string;
        /** Same as subjectKey (older name). */
        blockNumber: string;
        info: Record<string, string>;
        createdAt: string;
        work: Record<string, boolean>;
      }[];
    }>('/operations/forms/block-progress', templateId ? { templateId } : undefined);
  },

  getForm(id: string, includeDeleted = false) {
    return api.get<OpsForm>(
      `/operations/forms/${id}${includeDeleted ? '?includeDeleted=true' : ''}`,
    );
  },

  createForm(body: {
    name: string;
    description?: string;
    fields?: OpsFieldDefinition[];
    audience?: OpsFormAudience;
    settings?: OpsFormSettings;
    groupIds?: string[];
  }) {
    return api.post<OpsForm>('/operations/forms', body);
  },

  updateForm(id: string, body: Partial<{
    name: string;
    description: string;
    fields: OpsFieldDefinition[];
    audience: OpsFormAudience;
    settings: OpsFormSettings;
    groupIds: string[];
    folder: string | null;
  }>) {
    return api.patch<OpsForm & { oldVersionEntries?: number }>(`/operations/forms/${id}`, body);
  },

  publishForm(id: string) {
    return api.post<OpsForm>(`/operations/forms/${id}/publish`, {});
  },

  dataHealth(id: string) {
    return api.get<OpsFormDataHealth>(`/operations/forms/${id}/data-health`);
  },

  fixDataHealth(
    id: string,
    body: {
      dryRun?: boolean;
      dropRemoved?: boolean;
      outliers?: { submissionId: string; key: string; factor: number }[];
    },
  ) {
    return api.post<OpsFormDataFixResult>(`/operations/forms/${id}/data-health/fix`, body);
  },

  archiveForm(id: string) {
    return api.post<OpsForm>(`/operations/forms/${id}/archive`, {});
  },

  submitForm(id: string, payload: Record<string, unknown>, sessionId?: string) {
    return api.post<OpsFormSubmission>(`/operations/forms/${id}/submit`, {
      payload,
      ...(sessionId ? { sessionId } : {}),
    });
  },

  getSubmission(formId: string, submissionId: string) {
    return api.get<OpsFormSubmission>(
      `/operations/forms/${formId}/submissions/${submissionId}`,
    );
  },

  updateSubmission(formId: string, submissionId: string, payload: Record<string, unknown>) {
    return api.patch<OpsFormSubmission>(
      `/operations/forms/${formId}/submissions/${submissionId}`,
      { payload },
    );
  },

  /** Earlier versions of one entry (newest first) + its current answers. */
  listSubmissionVersions(formId: string, submissionId: string) {
    return api.get<OpsFormSubmissionVersions>(
      `/operations/forms/${formId}/submissions/${submissionId}/versions`,
    );
  },

  searchPriorEntries(id: string, q: string) {
    return api.get<{ id: string; createdAt: string; line: string }[]>(
      `/operations/forms/${id}/prior-entries`,
      { q },
    );
  },

  listSubmissions(
    id: string,
    page = 1,
    limit = 50,
    opts?: {
      q?: string;
      from?: string;
      to?: string;
      sortBy?: string;
      sortDir?: 'asc' | 'desc';
      filters?: Record<string, string>;
    },
  ) {
    const filtersJson =
      opts?.filters && Object.keys(opts.filters).length
        ? JSON.stringify(opts.filters)
        : undefined;
    return api.get<{ data: OpsFormSubmission[]; page: number; limit: number; total: number }>(
      `/operations/forms/${id}/submissions`,
      {
        page: String(page),
        limit: String(limit),
        ...(opts?.q ? { q: opts.q } : {}),
        ...(opts?.from ? { from: opts.from } : {}),
        ...(opts?.to ? { to: opts.to } : {}),
        ...(opts?.sortBy ? { sortBy: opts.sortBy } : {}),
        ...(opts?.sortDir ? { sortDir: opts.sortDir } : {}),
        ...(filtersJson ? { filters: filtersJson } : {}),
      },
    );
  },

  exportSubmissions(id: string) {
    return api.get<{ filename: string; csv: string }>(
      `/operations/forms/${id}/export`,
    );
  },

  listEvents(id: string) {
    return api.get<OpsFormEvent[]>(`/operations/forms/${id}/events`);
  },

  deleteForm(id: string) {
    return api.delete<{ ok: boolean }>(`/operations/forms/${id}`);
  },

  restoreForm(id: string) {
    return api.post<{ ok: boolean }>(`/operations/forms/${id}/restore`);
  },

  listDeletedForms() {
    return api.get<OpsForm[]>('/operations/forms/deleted');
  },

  deleteSubmission(formId: string, submissionId: string) {
    return api.delete<{ ok: boolean }>(
      `/operations/forms/${formId}/submissions/${submissionId}`,
    );
  },

  restoreSubmission(formId: string, submissionId: string) {
    return api.post<{ ok: boolean }>(
      `/operations/forms/${formId}/submissions/${submissionId}/restore`,
    );
  },

  listActivity() {
    return api.get<OpsFormActivityItem[]>('/operations/forms/activity');
  },

  listWorkerLog() {
    return api.get<OpsWorkerLog>('/operations/forms/worker-log');
  },

  listUnits() {
    return api.get<OpsUnit[]>('/operations/forms/stock/units');
  },

  /** Operations AI setting: how many MCP tools your own AI sees. */
  getAiSettings() {
    return api.get<OpsAiSettings>('/operations/forms/ai-settings');
  },

  /** Owner/admin only. */
  saveAiSettings(patch: Partial<OpsAiSettings>) {
    return api.put<OpsAiSettings>('/operations/forms/ai-settings', patch);
  },

  /** Rule-based check of one form: what to add so people and AI fill it right (no AI cost). */
  getSetupCheck(formId: string) {
    return api.get<{ score: number; issues: Array<{ key?: string; level: 'fix' | 'tip'; what: string }> }>(
      `/operations/forms/${formId}/setup-check`,
    );
  },

  /** 404 while the endpoint is not deployed — callers hide org presets then. */
  getFormulaPresets() {
    return api.get<{ presets: OpsFormulaPreset[] }>('/operations/forms/formula-presets');
  },

  /** Owner/admin: replaces the org's whole preset list. */
  saveFormulaPresets(presets: OpsFormulaPreset[]) {
    return api.put<{ presets: OpsFormulaPreset[] }>('/operations/forms/formula-presets', { presets });
  },

  createUnit(body: { code: string; label?: string; family?: string }) {
    return api.post<OpsUnit>('/operations/forms/stock/units', body);
  },

  deleteUnit(id: string) {
    return api.delete<{ ok: boolean }>(`/operations/forms/stock/units/${id}`);
  },

  listStockItems() {
    return api.get<OpsStockItem[]>('/operations/forms/stock/items');
  },

  createStockItem(name: string, unit: string) {
    return api.post<OpsStockItem>('/operations/forms/stock/items', { name, unit });
  },

  purchaseStock(body: { itemId: string; qty: number; rate: number; note?: string }) {
    return api.post<OpsStockItem>('/operations/forms/stock/purchase', body);
  },

  previewStockImport(formId: string) {
    return api.get<{ lines: OpsStockImportLine[] }>('/operations/forms/stock/import-preview', {
      formId,
    });
  },

  importStockLines(body: {
    formId: string;
    lines: {
      submissionId: string;
      slot: string;
      itemId: string;
      qty: number;
      unit?: string;
      rate: number;
      itemName?: string;
    }[];
  }) {
    return api.post<{ filled: number }>('/operations/forms/stock/import', body);
  },

  undoStockImport(body: { submissionId: string; slot: string }) {
    return api.post<{ ok: boolean }>('/operations/forms/stock/import/undo', body);
  },

  stockCostReport(params: {
    from?: string;
    to?: string;
    groupBy: string;
    groupField?: string;
    mode?: string;
    path?: { by: string; key: string }[];
  }) {
    const { path, ...rest } = params;
    return api.get<OpsCostReport>('/operations/forms/stock/cost-report', {
      ...rest,
      ...(path?.length ? { path: JSON.stringify(path) } : {}),
    });
  },

  stockLocations() {
    return api.get<OpsStockLocation[]>('/operations/forms/stock/locations');
  },

  saveStockLocation(body: { id?: string; name?: string; isDefault?: boolean; archived?: boolean }) {
    return api.post<OpsStockLocation>('/operations/forms/stock/locations', body);
  },

  stockPlaces(itemId: string) {
    return api.get<OpsStockPlaces>(`/operations/forms/stock/items/${itemId}/places`);
  },

  transferStock(
    itemId: string,
    body: { fromLocationId: string; toLocationId: string; qty: number; reason?: string; lotId?: string | null },
  ) {
    return api.post<{ ok: boolean }>(`/operations/forms/stock/items/${itemId}/transfer`, body);
  },

  setTrackLots(itemId: string, on: boolean) {
    return api.post<OpsStockItem>(`/operations/forms/stock/items/${itemId}/lots`, { on });
  },

  reorderSuggestions() {
    return api.get<OpsReorderSuggestion[]>('/operations/forms/stock/reorder-suggestions');
  },

  purchaseOrders(status?: string) {
    return api.get<OpsPurchaseOrder[]>('/operations/forms/stock/purchase-orders', status ? { status } : undefined);
  },

  createPurchaseOrder(body: {
    vendorName: string;
    vendorPhone?: string;
    locationId?: string | null;
    note?: string;
    expectedOn?: string | null;
    lines: { itemId: string; qty: number; rate?: number }[];
  }) {
    return api.post<OpsPurchaseOrder>('/operations/forms/stock/purchase-orders', body);
  },

  approvePurchaseOrder(id: string) {
    return api.post<OpsPurchaseOrder>(`/operations/forms/stock/purchase-orders/${id}/approve`, {});
  },

  cancelPurchaseOrder(id: string) {
    return api.post<OpsPurchaseOrder>(`/operations/forms/stock/purchase-orders/${id}/cancel`, {});
  },

  receivePurchaseOrder(id: string, body: { billNo?: string; lines: { lineId: string; qty: number; rate?: number; lotCode?: string }[] }) {
    return api.post<OpsPurchaseOrder>(`/operations/forms/stock/purchase-orders/${id}/receive`, body);
  },

  costingStatus() {
    return api.get<{ enabled: boolean; startedOn: string | null }>('/operations/costing/status');
  },

  listCostHeads() {
    return api.get<OpsCostHead[]>('/operations/costing/heads');
  },

  createCostHead(body: { name: string; unit: string; rate?: number; effectiveFrom?: string }) {
    return api.post<OpsCostHead>('/operations/costing/heads', body);
  },

  setCostRate(headId: string, body: { rate: number; effectiveFrom?: string }) {
    return api.post<OpsCostHead>(`/operations/costing/heads/${headId}/rates`, body);
  },

  deleteCostHead(headId: string) {
    return api.delete<{ ok: boolean }>(`/operations/costing/heads/${headId}`);
  },

  listCostMappings() {
    return api.get<OpsCostMapping[]>('/operations/costing/mappings');
  },

  saveCostMapping(body: {
    formId: string;
    headId: string;
    quantityMode: 'field' | 'duration';
    fieldKey: string;
    endFieldKey?: string;
  }) {
    return api.post<OpsCostMapping>('/operations/costing/mappings', body);
  },

  deleteCostMapping(id: string) {
    return api.delete<{ ok: boolean }>(`/operations/costing/mappings/${id}`);
  },

  stockRateHistory(itemId: string) {
    return api.get<OpsRateHistory>(`/operations/forms/stock/items/${itemId}/rates`);
  },

  listCostKeys() {
    return api.get<OpsCostKey[]>('/operations/forms/stock/cost-keys');
  },

  costKeySuggestions() {
    return api.get<OpsCostKeySuggestion[]>('/operations/forms/stock/cost-key-suggestions');
  },

  addCostKey(body: { formId: string; fieldKey: string; label: string }) {
    return api.post<{ ok: boolean; rebuilt: number }>('/operations/forms/stock/cost-keys', body);
  },

  removeCostKey(id: string) {
    return api.delete<{ ok: boolean; rebuilt: number }>(`/operations/forms/stock/cost-keys/${id}`);
  },

  stockCostFields() {
    return api.get<{ key: string; label: string }[]>('/operations/forms/stock/cost-fields');
  },

  stockLinkSuggestions() {
    return api.get<OpsStockLinkSuggestion[]>('/operations/forms/stock/link-suggestions');
  },

  stockOverview() {
    return api.get<OpsStockOverview>('/operations/forms/stock/overview');
  },

  stockLedger(itemId: string) {
    return api.get<{ item: OpsStockItem; moves: OpsStockMove[] }>(
      `/operations/forms/stock/items/${itemId}/ledger`,
    );
  },

  manualStockMove(
    itemId: string,
    body: {
      kind: 'in' | 'out' | 'count' | 'waste';
      qty: number;
      rate?: number;
      reason: string;
      vendorName?: string;
      billNo?: string;
      locationId?: string | null;
      lotId?: string | null;
      lotCode?: string | null;
    },
  ) {
    return api.post<OpsStockItem>(`/operations/forms/stock/items/${itemId}/move`, body);
  },

  listStockLinks() {
    return api.get<OpsStockLink[]>('/operations/forms/stock/links');
  },

  linkStockField(body: { formId: string; fieldKey: string; itemId: string; locationId?: string | null }) {
    return api.post<{ ok: boolean }>('/operations/forms/stock/links', body);
  },

  updateStockItem(
    id: string,
    body: {
      name: string;
      unit: string;
      onHand?: number;
      avgRate: number;
      reorderLevel?: number | null;
      leadDays?: number | null;
    },
  ) {
    return api.patch<OpsStockItem>(`/operations/forms/stock/items/${id}`, body);
  },

  deleteStockItem(id: string) {
    return api.delete<{ ok: boolean }>(`/operations/forms/stock/items/${id}`);
  },

  unlinkStock(id: string) {
    return api.delete<{ ok: boolean }>(`/operations/forms/stock/links/${id}`);
  },

  blockCost(q: string) {
    return api.get<OpsBlockCost>('/operations/forms/stock/block-cost', { q });
  },

  getAnalytics(id: string, days = 30) {
    return api.get<OpsFormAnalytics>(`/operations/forms/${id}/analytics?days=${days}`);
  },

  getFlags() {
    return api.get<OpsFormsFeatureFlags>('/operations/forms/flags');
  },

  /** On hand, held for records and free per stock item. */
  freeStock(itemIds?: string[]) {
    return api.get<{ id: string; name: string; unit: string; onHand: number; held: number; free: number }[]>(
      '/operations/forms/stock/free',
      itemIds?.length ? { itemIds: itemIds.join(',') } : undefined,
    );
  },
  holdStock(body: { itemId: string; recordSubmissionId: string; qty: number; note?: string }) {
    return api.post<{ id: string; qty: number; free: number }>('/operations/forms/stock/holds', body);
  },
  releaseStockHold(id: string, reason: 'dispatched' | 'cancelled' | 'manual') {
    return api.post<{ id: string }>(`/operations/forms/stock/holds/${id}/release`, { reason });
  },

  /** Lookup to built-in records: vendors, customers (leads) or stock items. */
  listRecordLookupOptions(kind: 'vendor' | 'lead' | 'stock_item', q = '') {
    return api.get<{
      data: { id: string; label: string; kind: string; href: string }[];
      total: number;
    }>(`/operations/forms/record-lookup/${kind}`, q ? { q } : undefined);
  },

  listLookupOptions(
    formId: string,
    q = '',
    extra?: {
      limit?: number;
      labelKey?: string;
      extraLabelKeys?: string[];
      usedOnFormId?: string;
      usedFieldKey?: string;
      exceptSubmissionId?: string;
      filterKey?: string;
      filterValue?: string;
      sizeMins?: { key: string; min: number }[];
    },
  ) {
    const params: Record<string, string> = {};
    if (q) params.q = q;
    if (extra?.limit != null && Number.isFinite(extra.limit) && extra.limit > 0) {
      params.limit = String(Math.floor(extra.limit));
    }
    if (extra?.labelKey) params.labelKey = extra.labelKey;
    const extras = (extra?.extraLabelKeys ?? []).map((k) => k.trim()).filter(Boolean);
    if (extras.length) params.extraLabelKeys = extras.join(',');
    if (extra?.usedOnFormId) params.usedOnFormId = extra.usedOnFormId;
    if (extra?.usedFieldKey) params.usedFieldKey = extra.usedFieldKey;
    if (extra?.exceptSubmissionId) params.exceptSubmissionId = extra.exceptSubmissionId;
    if (extra?.filterKey) params.filterKey = extra.filterKey;
    if (extra?.filterValue) params.filterValue = extra.filterValue;
    if (extra?.sizeMins?.length) {
      params.sizeMins = extra.sizeMins
        .filter((item) => item.key && Number.isFinite(item.min))
        .map((item) => `${item.key}:${item.min}`)
        .join(',');
    }
    return api.get<{
      data: {
        id: string;
        label: string;
        createdAt: string;
        shownAnswers?: { key: string; label: string; value: string }[];
      }[];
      total?: number;
    }>(
      `/operations/forms/${formId}/lookup-options`,
      Object.keys(params).length ? params : undefined,
    );
  },

  listLookupFilterValues(formId: string, key: string) {
    return api.get<{ values: { value: string; count: number }[] }>(
      `/operations/forms/${formId}/lookup-filter-values`,
      { key },
    );
  },

  checkUniqueTaken(
    formId: string,
    key: string,
    value: string,
    exceptSubmissionId?: string,
  ) {
    return api.post<{ taken: boolean }>(`/operations/forms/${formId}/unique-taken`, {
      fieldKey: key,
      value,
      ...(exceptSubmissionId ? { exceptSubmissionId } : {}),
    });
  },

  listLinked(formIdA: string, formIdB: string) {
    return api.get<{ data: unknown[] }>(`/operations/forms/${formIdA}/linked/${formIdB}`);
  },

  openFillSession(formId: string) {
    return api.post<{ sessionId: string }>(`/operations/forms/${formId}/session/open`, {});
  },

  getDashboardWidgets(formId: string) {
    return api.get<{
      widgets: { widgetKey: string; enabled: boolean }[];
      customizationEnabled: boolean;
    }>(`/operations/forms/${formId}/dashboard-widgets`);
  },

  updateDashboardWidgets(
    formId: string,
    widgets: { widgetKey: string; enabled: boolean }[],
  ) {
    return api.patch<{
      widgets: { widgetKey: string; enabled: boolean }[];
      customizationEnabled: boolean;
    }>(`/operations/forms/${formId}/dashboard-widgets`, { widgets });
  },
};

/** Operations → Masters: forms whose entries are list items (quality, factory…). */
export interface OpsMasterSummary {
  id: string;
  name: string;
  description?: string | null;
  status: 'draft' | 'published' | 'archived';
  nameKey: string;
  questions: number;
  activeItems: number;
  inactiveItems: number;
  usedBy: { formId: string; formName: string; question: string }[];
  updatedAt: string;
}

export interface OpsMasterNewName {
  name: string;
  count: number;
  lastSeenAt: string;
  source?: string;
}

export interface OpsMasterConversionRow {
  value: string;
  count: number;
  kind: 'exact' | 'alias' | 'spelling' | 'none';
  itemId: string | null;
  itemName: string | null;
  suggestions: { id: string; name: string }[];
}

export interface OpsMasterConversionPreview {
  form: { id: string; name: string };
  question: { key: string; label: string; type: string };
  master: { id: string; name: string; nameKey: string; fields: OpsFieldDefinition[] };
  slips: number;
  answers: number;
  tally: { exact: number; alias: number; spelling: number; none: number };
  rows: OpsMasterConversionRow[];
}

export interface OpsMasterItem {
  id: string;
  name: string;
  /** Other spellings ("Also called"). */
  aliases: string[];
  payload: Record<string, unknown>;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface OpsMasterDetail {
  form: {
    id: string;
    name: string;
    description?: string | null;
    status: 'draft' | 'published' | 'archived';
    fields: OpsFieldDefinition[];
  };
  nameKey: string;
  /** Key of the "Also called" question. */
  aliasKey: string;
  /** Names seen that matched no item, for the owner to check. */
  newNames: OpsMasterNewName[];
  items: OpsMasterItem[];
}

export const OpsMastersService = {
  list() {
    return api.get<{ data: OpsMasterSummary[] }>('/operations/masters');
  },
  get(formId: string, opts: { q?: string; inactive?: boolean } = {}) {
    return api.get<OpsMasterDetail>(`/operations/masters/${formId}`, {
      ...(opts.q ? { q: opts.q } : {}),
      ...(opts.inactive ? { inactive: '1' } : {}),
    });
  },
  setup(formId: string, nameKey: string | null) {
    return api.put<OpsForm>(`/operations/masters/${formId}/setup`, { nameKey });
  },
  addItem(formId: string, payload: Record<string, unknown>) {
    return api.post<{ id: string }>(`/operations/masters/${formId}/items`, { payload });
  },
  editItem(formId: string, itemId: string, payload: Record<string, unknown>) {
    return api.patch<{ id: string }>(`/operations/masters/${formId}/items/${itemId}`, { payload });
  },
  previewConversion(body: { formId: string; fieldKey: string; masterId: string }) {
    return api.post<OpsMasterConversionPreview>('/operations/masters/convert/preview', body);
  },
  applyConversion(body: {
    formId: string;
    fieldKey: string;
    masterId: string;
    mappings?: Record<string, string>;
    acceptSpelling?: boolean;
    fillMap?: Record<string, string>;
  }) {
    return api.post<{ slipsChanged: number; itemsCreated: string[]; undoId: string | null }>(
      '/operations/masters/convert/apply',
      body,
    );
  },
  undoConversion(undoId: string) {
    return api.post<{ restored: number }>('/operations/masters/convert/undo', { undoId });
  },
  mergeItems(formId: string, fromItemId: string, intoItemId: string, confirm: boolean) {
    return api.post<{
      from: string;
      into: string;
      slips: number;
      forms: { formName: string; slips: number }[];
      merged: boolean;
    }>(`/operations/masters/${formId}/merge`, { fromItemId, intoItemId, confirm });
  },
  addAlias(formId: string, itemId: string, alias: string) {
    return api.post<{ id: string; name: string; aliases: string[] }>(
      `/operations/masters/${formId}/items/${itemId}/aliases`,
      { alias },
    );
  },
  dismissNewName(formId: string, name: string) {
    return api.post<{ newNames: OpsMasterNewName[] }>(
      `/operations/masters/${formId}/new-names/dismiss`,
      { name },
    );
  },
  setActive(formId: string, itemId: string, active: boolean) {
    return api.post<{ id: string; name: string; active: boolean }>(
      `/operations/masters/${formId}/items/${itemId}/active`,
      { active },
    );
  },
};
