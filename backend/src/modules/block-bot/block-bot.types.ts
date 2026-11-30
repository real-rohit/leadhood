export const BLOCK_BOT_REQUIRED_FIELDS = [
  'block_name',
  'product_name',
  'category_name',
  'slab_type_name',
  'slab_dimension',
  'slab_thickness',
  'total_slabs',
] as const;

export const BLOCK_BOT_OPTIONAL_FIELDS = [
  'form_type',
  'stock_status',
  'price',
  'minimum_order_quantity',
  'show_price',
  'color',
  'product_nature',
  'product_type',
  'finish',
  'product_visibility',
  'has_offer',
  'offer_text',
  'offer_price',
  'collection_id',
  'location',
  'total_sq_ft',
  'website_media',
] as const;

export type BlockBotRequiredField = (typeof BLOCK_BOT_REQUIRED_FIELDS)[number];
export type BlockBotOptionalField = (typeof BLOCK_BOT_OPTIONAL_FIELDS)[number];
export type BlockBotField =
  | BlockBotRequiredField
  | BlockBotOptionalField;

export const ALL_BLOCK_BOT_FIELDS: BlockBotField[] = [
  ...BLOCK_BOT_REQUIRED_FIELDS,
  ...BLOCK_BOT_OPTIONAL_FIELDS,
];

export type BlockBotOrgConfig = {
  enabled: boolean;
  baseUrl: string;
  sanctumToken: string;
  userId: number;
  allowAnyMember?: boolean;
};

export type BlockBotMediaItem = {
  fileName: string;
  mimeType: string;
  /** raw base64 without data-URL prefix */
  base64: string;
  sourceMessageId?: string;
};

export type BlockBotSession = {
  organizationId: string;
  groupJid: string;
  starterParticipantJid: string;
  instanceDbId: string;
  providerInstanceId: string;
  fields: Record<string, string>;
  media: BlockBotMediaItem[];
  uploading?: boolean;
  /** Set after EasyStone succeeds so retries don't create duplicate blocks */
  easystoneCommitted?: {
    id: any;
    messages: string;
    data: Record<string, any>;
    uploadedImageUrls: string[];
  };
  createdAt: string;
  updatedAt: string;
};

export type GroupBotJobPayload = {
  organizationId: string;
  instanceDbId: string;
  providerInstanceId: string;
  groupJid: string;
  participantJid: string;
  participantPhone: string;
  messageId: string;
  fromMe: boolean;
  type: 'text' | 'image' | 'video' | 'document' | 'audio' | 'other';
  content: string;
  mimeType?: string;
  fileName?: string;
  /** Full Evolution message object for getBase64FromMediaMessage */
  rawMessage: any;
  /** The message was edited in WhatsApp: the id of the original message this new text replaces. */
  editOf?: string;
  /**
   * F3: a vote on a poll we posted (type 'other', no text): the poll's message id and the chosen
   * option texts, as Evolution decrypts them. Only the support desk reads it (bot review cards).
   */
  pollVote?: { pollMessageId: string; selected: string[] };
  /** Group action configured for this group (WhatsApp Groups → Actions). */
  actionType?:
    | 'create_product'
    | 'fill_form'
    | 'create_task'
    | 'save_call_recording'
    | 'make_packing_list'
    | 'vendor_intake'
    | 'em_meeting'
    | 'provide_support'
    | 'bot_review'
    | 'item_update';
  formId?: string | null;
  /**
   * fill_form group with several forms: the job is copied once per form (formId = that form).
   * primary = the copy for the group's main form; only it handles chat (undo, edits, questions
   * about saved entries). names = every form's name, so each copy knows what the others take.
   */
  formSet?: { primary: boolean; names: string[] } | null;
  /** The sender may start new items (group member `can`); false = update only. Missing = may. */
  memberCanStart?: boolean;
  /** vendor_intake in an open market group: the poster is the vendor (their number = vendor phone). */
  senderIsVendor?: boolean;
  /** Set when the group moves open chain items forward from messages (itemUpdates). */
  itemUpdates?: {
    templateIds: string[];
    mode: 'confirm' | 'auto';
    allowOnBehalf: boolean;
    canUpdate: boolean;
  } | null;
  /** make_packing_list: packing list format id. */
  templateId?: string | null;
  /** make_packing_list: none | optional | required link to a PI. */
  packPiLink?: 'none' | 'optional' | 'required';
  /** make_packing_list: post the PDF back in the group. */
  packSendPdf?: boolean;
  /** make_packing_list: also post a CSV file of the list in the group. */
  packSendCsv?: boolean;
  /** make_packing_list: Gemini model that reads the photos (null = org default). */
  packModel?: string | null;
  actionMode?: 'confirm' | 'auto';
  /** Quiet period before reading the draft (group setting). */
  actionWaitSeconds?: number;
};

export function normalizeGroupJid(jid: string): string {
  return (jid || '').trim().toLowerCase();
}

export function parseBlockBotConfig(
  settings: Record<string, any> | null | undefined,
): BlockBotOrgConfig | null {
  const raw = settings?.externalIntegrations?.blockBot;
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.enabled) return null;
  const token = String(raw.sanctumToken || '').trim();
  const userId = Number(raw.userId);
  // Which number and which groups: per-group settings (WhatsApp Groups → group → Actions), through
  // the default notifier number — no longer configured here.
  if (!token || !Number.isFinite(userId) || userId <= 0) {
    return null;
  }
  return {
    enabled: true,
    baseUrl: String(raw.baseUrl || 'https://easystone.co.in/api').replace(/\/$/, ''),
    sanctumToken: token,
    userId,
    allowAnyMember: Boolean(raw.allowAnyMember),
  };
}
