'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { ActionButtonsBar } from '@/components/action-buttons/ActionButtonsBar';
import React, { useState, useEffect, useRef, Fragment, useCallback, useMemo } from 'react';
import {
  Box,
  Stack,
  Group,
  Text,
  Badge,
  TextInput,
  Textarea,
  Button,
  Select,
  ScrollArea,
  Loader,
  Avatar,
  ActionIcon,
  Tooltip,
  Paper,
  Menu,
  Alert,
  Modal,
  SimpleGrid,
  Indicator,
  ThemeIcon,
  Skeleton,
  SegmentedControl,
  Accordion,
} from '@mantine/core';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  IconSearch,
  IconSend,
  IconUserCheck,
  IconLock,
  IconAlertCircle,
  IconDotsVertical,
  IconPlus,
  IconTrash,
  IconRobot,
  IconBrandWhatsapp,
  IconPhone,
  IconCopy,
  IconPaperclip,
  IconFileInvoice,
  IconPackage,
  IconX,
  IconArrowLeft,
  IconBox,
  IconPhotoVideo,
  IconBooks,
  IconTemplate,
  IconShoppingCart,
  IconFilter,
  IconClipboardList,
  IconClockHour4,
  IconMessage,
  IconRefresh,
  IconLayoutSidebarRight,
  IconSparkles,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import { QuickNoteMenu } from '@/components/inbox/QuickNoteMenu';
import { useElementSize } from '@mantine/hooks';
import { InboxProductPickerModal } from '@/components/inbox/InboxProductPickerModal';
import { InboxMarketingPickerModal } from '@/components/inbox/InboxMarketingPickerModal';
import { InboxCatalogSendModal } from '@/components/inbox/InboxCatalogSendModal';
import { LeadCartsPanel } from '@/components/commerce/LeadCartsPanel';
import { InboxTemplatePickerModal } from '@/components/inbox/InboxTemplatePickerModal';
import { InboxCatalogShareModal } from '@/components/inbox/InboxCatalogShareModal';
import { InboxProformaModal } from '@/components/proformas/InboxProformaModal';
import { InboxProductInterestModal } from '@/components/inbox/InboxProductInterestModal';
import {
  DEFAULT_INBOX_FILTERS,
  InboxFilterChips,
  InboxFiltersModal,
  countActiveInboxFilters,
  getInboxFilterChips,
  clearInboxFilterChip,
  inboxLeadFilterParams,
  type InboxFacets,
  type InboxFilterValues,
} from '@/components/inbox/InboxFiltersModal';
import {
  InboxEnquiriesPanel,
  prefillFromInboxMessage,
  type EnquiryCreatePrefill,
} from '@/components/inbox/InboxEnquiriesPanel';
import { ScheduleFollowupModal } from '@/components/followups/ScheduleFollowupModal';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useSwitchOrganization } from '@/components/layout/OrgSwitcher';
import { AskAgentButton } from '@/components/assistant/AskAgentButton';
import { AgentPanel, useLeadPanel } from '@/components/assistant/panel/AgentPanel';
import { RightPane, initialPaneTab, rememberedTab, type PaneTab } from '@/components/assistant/panel/RightPane';
import { claimAgentPanel, openAgentPanel, useAgentFlags, useAgentPanel } from '@/components/assistant/panel/useAgentPanel';
import { ComposerAssist, CHIP_INTENT, REWRITE_INSTRUCTION, type ComposerChip } from '@/components/assistant/composer/ComposerAssist';
import { GhostSuggestion, type GhostHandle } from '@/components/assistant/composer/GhostSuggestion';
import { useDial } from '@/components/assistant/call/useDial';
import { usePermissions } from '@/hooks/usePermissions';
import { VendorPhotoMatchPanel } from '@/components/vendors/VendorPhotoMatchPanel';
import { VendorSourcePanel } from '@/components/vendors/VendorSourcePanel';
import { useChatScroll } from '@/hooks/useChatScroll';
import { useLeadSources } from '@/hooks/useLeadSources';
import { getSocket, onSocketReconnect, setFocusedConversation } from '@/utils/socket';
import { ChatMessageBubble } from '@/components/chat/ChatMessageBubble';
import { ChatDateDivider } from '@/components/chat/ChatDateDivider';
import {
  formatMessageTime,
  formatMessageDateTime,
  isSameCalendarDay,
} from '@/utils/chat-datetime';
import { formatInternalNoteForDisplay } from '@/utils/internal-note-display';
import { buildChatTimeline, messageEventTime } from '@/utils/call-timeline';
import { CallsService, type CallLogItem } from '@/services/calls.service';
import { ChatCallLogCard } from '@/components/chat/ChatCallLogCard';
import { InboxLeadEditor, InboxLeadPrioritySelect, type LeadPatch } from '@/components/inbox/InboxLeadEditor';
import { InboxChatLabels } from '@/components/inbox/InboxChatLabels';
import { ExpandableCallNote } from '@/components/chat/ExpandableCallNote';
import {
  clearInboxDraft,
  draftPreview,
  getPendingFiles,
  listInboxDrafts,
  loadInboxDraft,
  saveInboxDraft,
  setPendingFiles,
} from '@/utils/inbox-chat-draft';
import {
  CallRecordingPlayer,
  getCallRecordingMeta,
} from '@/components/calls/CallRecordingPlayer';
import { fileToBase64 } from '@/utils/file';
import { whatsappProviderLabel } from '@/utils/whatsapp-provider-label';
import { CanonicalStateViewer } from '@/components/inbox/RuntimeDiagnostics';
import { BuyingSignalBadge, LeadAiPanel } from '@/components/leads/LeadAiPanel';
import { CustomerFilePanel } from '@/components/leads/CustomerFilePanel';
import { leadRoleChipItems } from '@/components/leads/LeadFieldRoleChips';
import {
  InboxCardChips,
  inboxCardWorkChips,
  InboxPriorityDot,
  type InboxCardChip,
  type InboxCardFollowup,
  type InboxCardTask,
} from '@/components/inbox/InboxCardWork';
import { LeadFieldsList } from '@/components/leads/LeadFieldsList';
import type { LeadFieldRoleValues, LeadFieldValue } from '@/services/lead-fields.service';
import {
  ESCALATION_CATEGORY_COLORS,
  ESCALATION_CATEGORY_LABELS,
  EscalationCategory,
  HumanDiagnosis,
} from '@/types/escalation';
import {
  resolveInboxDisplayPhone,
  toCallablePhoneDigits,
} from '@/utils/phone-display';
import { messagePreviewText } from '@/utils/inbox-preview';
import { seriesColorNames } from '@/theme/tokens.generated';
import { useT, type AppT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { MarkCustomerValueModal } from '@/components/sales/MarkCustomerValueModal';
import { useSalesSettings } from '@/components/sales/sales-format';
import { SearchFeedbackBar } from '@/components/search-feedback/SearchFeedbackBar';
import { useSearchFeedback } from '@/components/search-feedback/useSearchFeedback';

interface LeadInfo {
  id: string;
  name: string;
  email: string | null;
  phone?: string | null;
  company: string | null;
  stage?: string;
  stageId?: string;
  stageKind?: 'open' | 'won' | 'lost' | 'future' | null;
  customerId?: string | null;
  dealSequence?: number;
  priority: string;
  tags: string[];
  segment?: { id: string; slug: string; label: string; description: string } | null;
  engagementStatus?: { id: string; slug: string; label: string; description: string; isTerminal: boolean } | null;
  intents?: Array<{ id: string; slug: string; label: string; description: string }>;
  nurtureSummary?: {
    who?: string;
    wants?: string;
    stuck?: string;
    last_topic?: string;
    updated_at?: string;
  } | null;
  nfdDueAt?: string | null;
  nurtureDeliveryState?: string;
  /** Role fields (city, quantity, timeline, …) through the org's Lead Fields — list chips. */
  fieldRoles?: LeadFieldRoleValues;
  /** Every Lead Fields value the lead has (single-conversation fetch only) — side panel. */
  leadFields?: LeadFieldValue[];
  aiMemory?: {
    summary?: string;
    suggestedReplies?: string[];
    confidence?: number;
  };
  leadState?: {
    extractedData: Record<string, any>;
    objections: string[];
    commitments: string[];
    runtimeContext?: Record<string, any>;
  };
}

interface Message {
  id: string;
  senderType: 'user' | 'customer' | 'system' | 'ai';
  content: string;
  isInternal: boolean;
  metadata: Record<string, any>;
  createdAt: string;
  instanceName?: string | null;
  instanceChannel?: string | null;
}

function channelPrefix(channel?: string | null): string {
  if (channel === 'instagram') return 'IG';
  if (channel === 'messenger') return 'FB';
  if (channel === 'email') return 'Email';
  return 'WA';
}

const AVATAR_COLORS = seriesColorNames;

function avatarColorFromName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function sourceChannelColor(channel?: string | null): string {
  const ch = (channel || '').toLowerCase();
  if (ch === 'instagram' || ch === 'ig') return 'highlight';
  if (ch === 'messenger' || ch === 'facebook' || ch === 'fb') return 'primary';
  return 'primary';
}

function senderLabel(senderType: Message['senderType'], t: AppT): string {
  switch (senderType) {
    case 'customer':
      return t('webWork.inbox.senderCustomer');
    case 'ai':
      return 'AI';
    case 'system':
      return t('webWork.inbox.senderSystem');
    default:
      return t('webWork.inbox.senderAgent');
  }
}

/** Prefer readable text when content is outbound JSON `{ message, images, … }`. */
function messageDisplayText(content: string): string {
  try {
    const repaired = content.replace(/\\'/g, "'");
    const parsed = JSON.parse(repaired);
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      ('message' in parsed || 'images' in parsed || 'documents' in parsed)
    ) {
      const bits: string[] = [];
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        // Drop leaked nested JSON reply glued into message
        const clean = parsed.message
          .replace(/\n?\s*\{\s*"message"\s*:[\s\S]*$/i, '')
          .trim();
        if (clean) bits.push(clean);
      }
      const mediaItems = Array.isArray(parsed.images) ? parsed.images : [];
      const videoExt = /\.(mp4|mov|webm|m4v)(?:\?|#|$)/i;
      let photoCount = 0;
      let videoCount = 0;
      for (const item of mediaItems) {
        const url = typeof item === 'string' ? item : item?.url;
        if (!url || typeof url !== 'string') continue;
        if (videoExt.test(url)) videoCount += 1;
        else photoCount += 1;
      }
      const docCount = Array.isArray(parsed.documents) ? parsed.documents.length : 0;
      if (photoCount > 0) bits.push(`[${photoCount} image(s)]`);
      if (videoCount > 0) bits.push(`[${videoCount} video(s)]`);
      if (docCount > 0) bits.push(`[${docCount} document(s)]`);
      if (bits.length > 0) return bits.join(' ');
    }
  } catch {
    // plain text
  }
  return content;
}

function isWhatsAppConversation(
  conv: { channel?: string; lastInstanceId?: string | null } | null | undefined,
  waInstanceIds?: string[],
): boolean {
  const ch = (conv?.channel || '').toLowerCase();
  if (!ch || ch === 'whatsapp' || ch === 'wa') return true;
  const lastId = conv?.lastInstanceId;
  return Boolean(lastId && waInstanceIds?.includes(lastId));
}

const THREAD_SEND_VIA = '__thread__';

function formatEvoPhoneForBanner(phone?: string | null): string {
  if (!phone) return '';
  const d = phone.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) return `+91 ${d.slice(2)}`;
  return `+${d}`;
}

/** Connected on paper, but WhatsApp acks none of its sends (deaf-number watchdog). */
function isDeadNumber(inst: { status?: string; ackHealth?: string | null }) {
  return (
    inst.status === 'CONNECTED' &&
    (inst.ackHealth === 'deaf' || inst.ackHealth === 'needs_relink')
  );
}

function canSendViaWhatsApp(
  conv:
    | {
        channel?: string;
        lastInstanceId?: string | null;
        whatsappReachablePhone?: string | null;
      }
    | null
    | undefined,
  waInstanceIds?: string[],
): boolean {
  if (conv?.whatsappReachablePhone) return true;
  return isWhatsAppConversation(conv, waInstanceIds);
}

function shouldPassWhatsAppInstanceId(
  conv: Conversation | null | undefined,
  waInstanceIds: string[] | undefined,
  _overridden: boolean,
  instanceId: string | null,
): instanceId is string {
  if (!instanceId || instanceId === THREAD_SEND_VIA) return false;
  // Merged Meta threads with a reachable phone show Evolution in the picker —
  // always send via that instance, even if the agent didn't tap the dropdown.
  return canSendViaWhatsApp(conv, waInstanceIds);
}

function metaChannelLabel(conv: { channel?: string } | null | undefined): string {
  const ch = (conv?.channel || '').toLowerCase();
  if (ch === 'instagram') return 'Instagram';
  if (ch === 'messenger') return 'Messenger';
  return 'Instagram/Messenger';
}

function copySenderLabel(msg: Message): string {
  if (msg.senderType === 'customer') return 'Customer';
  if (msg.senderType === 'ai' || msg.senderType === 'system') {
    return msg.senderType === 'ai' ? 'AI Agent' : 'System';
  }
  const sentBy = msg.metadata?.sentBy;
  if (sentBy === 'system_agent') return 'AI Agent';
  if (sentBy === 'system') return 'System';
  if (msg.metadata?.decisionTrace) return 'AI Agent';
  return 'Agent';
}

/** New-engine per-reply diagnostics (decisionTrace.pipeline, §10aw) as plain text for the debug export. */
function formatPipelineLines(p: Record<string, any>, trace: Record<string, any>): string[] {
  const lines: string[] = [];
  const u = p.understand || {};
  const c = p.context || {};
  const r = p.reply || {};
  const v = p.validate || {};
  const pct = typeof u.intentConfidence === 'number' ? ` (${Math.round(u.intentConfidence <= 1 ? u.intentConfidence * 100 : u.intentConfidence)}%)` : '';
  lines.push(`  intent: ${u.intent || '—'}${pct} · language: ${u.language || '—'}${u.matchedObjectionPlaybook ? ` · objection: ${u.matchedObjectionPlaybook}` : ''}`);
  lines.push(`  stage: ${c.stage || '—'} · customer type: ${c.customerType || 'not decided'}${c.customerType && !c.customerTypeHasScript ? ' (no script)' : ''}`);
  if (c.activeOffer) lines.push(`  offer: ${c.activeOffer.title} (template ${c.activeOffer.templateName}, ${c.activeOffer.productCount} product(s))`);
  lines.push(`  rules: ${c.alwaysOnRuleCount ?? 0} always-on${c.turnRules?.length ? ` + ${c.turnRules.join(', ')}` : ''}`);
  if (c.fieldsToCollect?.length) lines.push(`  to collect: ${c.fieldsToCollect.join(', ')}`);
  lines.push(`  rounds: ${r.llmRounds ?? '—'} · tools: ${r.toolsCalled?.length ? r.toolsCalled.join(', ') : 'none'}${r.searchMatchMode ? ` · search: ${r.searchMatchMode}` : ''}`);
  if (r.savedInfo?.length) lines.push(`  saved: ${r.savedInfo.join(', ')}`);
  lines.push(`  validate: ${v.outcome || '—'}${v.reason ? ` — ${v.reason}` : ''}`);
  if (v.moneyFlagged?.length) lines.push(`  unverified ₹: ${v.moneyFlagged.join(', ')}`);
  if (v.correctionRejected) lines.push(`  correction rejected: ${v.correctionRejected}`);
  if (trace.validateBlockedDraft) lines.push(`  blocked draft: ${String(trace.validateBlockedDraft).slice(0, 500)}`);
  if (typeof p.durationMs === 'number') lines.push(`  took: ${(p.durationMs / 1000).toFixed(1)}s`);
  return lines;
}

function formatDecisionTraceBlock(trace: Record<string, any> | null | undefined): string {
  if (!trace || typeof trace !== 'object') return '';
  if (trace.pipeline && typeof trace.pipeline === 'object') {
    return `\n  --- AI Trace ---\n${formatPipelineLines(trace.pipeline, trace).join('\n')}`;
  }
  const lines: string[] = [];
  if (trace.intent != null) {
    const conf =
      trace.intentConfidence != null && trace.intentConfidence !== ''
        ? ` (${trace.intentConfidence}%)`
        : '';
    lines.push(`  intent: ${trace.intent}${conf}`);
  }
  if (Array.isArray(trace.rulesUsed) && trace.rulesUsed.length > 0) {
    lines.push(`  rules: ${trace.rulesUsed.join(', ')}`);
  }
  if (Array.isArray(trace.toolsCalled) && trace.toolsCalled.length > 0) {
    lines.push(`  tools: ${trace.toolsCalled.join(', ')}`);
  }
  if (trace.source) lines.push(`  source: ${trace.source}`);
  if (trace.mode) lines.push(`  mode: ${trace.mode}`);
  if (trace.lastTopic) lines.push(`  lastTopic: ${trace.lastTopic}`);
  if (trace.bridgeInstanceId) lines.push(`  bridgeInstanceId: ${trace.bridgeInstanceId}`);
  if (lines.length === 0) return '';
  return `\n  --- AI Trace ---\n${lines.join('\n')}`;
}

function formatLeadDiagnosticsBlock(lead: LeadInfo | null | undefined): string {
  if (!lead) return '';
  const ls = lead.leadState;
  const lines = [
    '',
    '=== Lead Diagnostics (current snapshot) ===',
    `Lead: ${lead.name || '—'} (${lead.id})`,
    `Stage: ${lead.stage || '—'}`,
    `Priority: ${lead.priority || '—'}`,
  ];
  if (lead.leadFields?.length) {
    lines.push('Lead details:', ...lead.leadFields.map((f) => `  ${f.label}: ${f.display} (${f.source})`));
  }
  if (ls) {
    lines.push(
      'Known info (saved by the AI):',
      JSON.stringify((ls as any).facts || {}, null, 2),
      `Objections: ${(ls.objections || []).join(', ') || 'none'}`,
      `Commitments: ${(ls.commitments || []).join(', ') || 'none'}`,
      'Extracted data (pre-extractor):',
      JSON.stringify(ls.extractedData || {}, null, 2),
      'Runtime context:',
      JSON.stringify(ls.runtimeContext || {}, null, 2),
    );
  } else {
    lines.push('(no lead state loaded)');
  }
  if (lead.aiMemory?.summary) {
    lines.push('', 'AI summary:', String(lead.aiMemory.summary));
  }
  return lines.join('\n');
}

function resolveInstanceLabel(
  msg: Message,
  instances: { providerInstanceId: string; name?: string; phoneNumber?: string }[],
): string | null {
  if (msg.instanceName) return msg.instanceName;
  const id = msg.metadata?.providerInstanceId;
  if (!id) return null;
  const inst = instances.find((i) => i.providerInstanceId === id);
  return inst?.name || inst?.phoneNumber || `${id.slice(0, 10)}…`;
}

interface Conversation {
  id: string;
  customerPhone: string;
  customerId?: string | null;
  activeLeadId?: string | null;
  customer?: { id: string; name: string; phone: string } | null;
  assignedUserId: string | null;
  assigneeName: string | null;
  assigneeEmail: string | null;
  status: 'open' | 'snoozed' | 'closed';
  unreadCount: number;
  labels: string[];
  lastMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
  aiStatus?: 'active' | 'paused_by_system' | 'paused_by_human';
  aiPauseReason?: string | null;
  aiAutoResumeAt?: string | null;
  escalationCategory?: EscalationCategory | null;
  humanDiagnosis?: HumanDiagnosis | null;
  lead: LeadInfo | null;
  lastMessage: {
    id: string;
    content: string;
    senderType: string;
    isInternal: boolean;
    createdAt: string;
    mediaType?: string | null;
  } | null;
  channel?: string;
  channelName?: string;
  lastInstanceId?: string | null;
  whatsappReachablePhone?: string | null;
  metaWindowClosed?: boolean;
  callCounts?: {
    incoming: number;
    outgoing: number;
    crmIn: number;
    crmOut: number;
    nonCrmIn: number;
    nonCrmOut: number;
  };
  callBucket?: string | null;
  visitCount?: number;
  hasCallRecording?: boolean;
  latestTask?: InboxCardTask | null;
  nextFollowup?: InboxCardFollowup | null;
}

interface ConversationsListResponse {
  items: Conversation[];
  total: number;
}

interface MessagesPageResponse {
  items: Message[];
  hasMore: boolean;
}

function isMessagesPage(data: unknown): data is MessagesPageResponse {
  return (
    typeof data === 'object' &&
    data !== null &&
    'items' in data &&
    Array.isArray((data as MessagesPageResponse).items)
  );
}

function conversationContactName(conv: Conversation): string {
  const fromCustomer = conv.customer?.name?.trim();
  const fromLead = conv.lead?.id ? conv.lead.name?.trim() : '';
  return fromCustomer || fromLead || conv.customerPhone || 'Conversation';
}

function conversationInitials(conv: Conversation): string {
  const name = conversationContactName(conv);
  const initials = name.replace(/[^\w]/g, '').substring(0, 2).toUpperCase();
  return initials || 'C';
}

const SOURCE_LABEL: Record<string, string> = {
  whatsapp: 'WhatsApp',
  messenger: 'Messenger',
  instagram: 'Instagram',
  indiamart: 'IndiaMART',
  imported: 'Imported',
};

function sourceFamily(raw: string): string {
  const p = raw.trim().toLowerCase();
  if (p.includes('whatsapp') || p === 'wa') return 'whatsapp';
  if (p.includes('messenger') || p === 'facebook' || p === 'fb') return 'messenger';
  if (p.includes('instagram') || p === 'ig') return 'instagram';
  return p;
}

/**
 * Where the lead came from, when it says more than the chat's own channel
 * (IndiaMART, imported, another app) — same rule as the app's card.
 */
function cardLeadSource(conv: Conversation): string | null {
  const lead = conv.lead as (LeadInfo & { source?: string | null }) | null;
  if (!lead) return null;
  const tags = [lead.source ?? '', ...(lead.tags ?? [])].map((x) => x.trim().toLowerCase());
  let source = tags.includes('indiamart') ? 'indiamart' : tags.includes('imported') ? 'imported' : '';
  if (!source) {
    const origin = (lead.aiMemory as { origin_channel?: string } | undefined)?.origin_channel;
    source = origin ? sourceFamily(origin) : '';
  }
  if (!source || source === sourceFamily(conv.channel || 'whatsapp')) return null;
  return SOURCE_LABEL[source] ?? source;
}

function getConversationDisplayPhone(conv: Conversation): string | null {
  return resolveInboxDisplayPhone({
    leadPhone: conv.lead?.phone,
    customerPhone: conv.customer?.phone,
    conversationCustomerPhone: conv.customerPhone,
    leadFields: conv.lead?.leadFields,
  });
}

const MESSAGES_PAGE_SIZE = 50;

function unwrapConversationsResponse(
  data: Conversation[] | ConversationsListResponse,
): ConversationsListResponse {
  if (Array.isArray(data)) {
    return { items: data, total: data.length };
  }
  return data;
}

interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: string;
}

export default function InboxPage() {
  const { t, locale } = useT();
  const searchParams = useSearchParams();
  const router = useRouter();

  const [isMobile, setIsMobile] = useState(false);
  const [isCompact, setIsCompact] = useState(false);
  // Chat pane width — the header folds its selects into the ⋯ menu when space is short.
  const { ref: chatPaneRef, width: chatPaneWidth } = useElementSize();
  // Whole inbox width — too narrow for list + chat + details, the details panel becomes a drawer.
  const { ref: inboxShellRef, width: inboxShellWidth } = useElementSize();
  // List (320) + details (330-380) + a chat that still reads well (~600) needs ~1300 px.
  const detailsAsDrawer = isMobile || isCompact || (inboxShellWidth > 0 && inboxShellWidth < 1300);
  // Narrow chat: composer tools get their own row so the reply box uses the full width.
  const composerStacked = isMobile || (chatPaneWidth > 0 && chatPaneWidth < 640);
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);
  const [desktopProfileVisible, setDesktopProfileVisible] = useState(true);
  // AI Agent companion: the right pane has AI | Details tabs (spec §4.3).
  const agentFlags = useAgentFlags();
  const { ctx: agentCtx } = useAgentPanel();
  const { telProps } = useDial();
  const ghostRef = useRef<GhostHandle>(null);
  const [paneTab, setPaneTab] = useState<PaneTab>('details');
  const paneTabSet = useRef(false);
  useEffect(() => {
    if (!agentFlags.on) return;
    return claimAgentPanel();
  }, [agentFlags.on]);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
      setIsCompact(window.innerWidth < 1100);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const [conversationsList, setConversationsList] = useState<Conversation[]>([]);
  const [totalConversations, setTotalConversations] = useState(0);
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messagesList, setMessagesList] = useState<Message[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [messagesHasMore, setMessagesHasMore] = useState(false);
  const [loadingOlderMsgs, setLoadingOlderMsgs] = useState(false);

  const {
    viewportRef,
    messagesStackRef,
    messagesTopRef,
    messagesEndRef,
    stickToBottomRef,
    isNearBottom,
    scrollToBottom,
    handleMediaLoad,
    stickToBottom,
  } = useChatScroll({
    enabled: !!activeConv,
    messageCount: messagesList.length,
    loading: loadingMsgs,
  });

  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [onlineAgents, setOnlineAgents] = useState<Record<string, any>>({});
  const [leadStages, setLeadStages] = useState<any[]>([]);
  const { items: leadSources } = useLeadSources();

  // Fetch lead stages
  useEffect(() => {
    api.get('/lead-stages').then((res: any) => setLeadStages(res)).catch(console.error);
  }, []);
  
  // Filters and search
  const [statusFilter, setStatusFilter] = useState<string>('open');
  useMcpHintsTab(statusFilter);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [assignedFilter, setAssignedFilter] = useState<string[]>([]);
  const [aiStatusFilter, setAiStatusFilter] = useState<string[]>([]);
  const [escalationCategoryFilter, setEscalationCategoryFilter] = useState<string[]>([]);
  const [whatsappInstancesList, setWhatsappInstancesList] = useState<any[]>([]);
  const [instagramInstancesList, setInstagramInstancesList] = useState<any[]>([]);
  const [messengerInstancesList, setMessengerInstancesList] = useState<any[]>([]);
  /**
   * Lead origin ids from GET /leads/sources (WA number / IG / FB / IndiaMART …),
   * independent of where the chat is now. Empty = all; sent as CSV.
   */
  const [leadSourceFilter, setLeadSourceFilter] = useState<string[]>([]);
  /**
   * Where the conversation is happening now.
   * Values: all | whatsapp | instagram | messenger | <providerInstanceId|ig/fb uuid>
   */
  const [currentChannelFilter, setCurrentChannelFilter] = useState<string>('all');
  /** Nurture segment id, or `all` */
  const [segmentFilter, setSegmentFilter] = useState<string>('all');
  const [nurtureSegments, setNurtureSegments] = useState<
    Array<{ id: string; label: string; slug?: string }>
  >([]);
  const [phoneCountryFilter, setPhoneCountryFilter] = useState<string[]>([]);
  const [cityFilter, setCityFilter] = useState<string[]>([]);
  const [callBucketFilter, setCallBucketFilter] = useState<string[]>([]);
  /** Tags, lead stages and Lead Fields (city, state, …). */
  const [leadExtraFilter, setLeadExtraFilter] = useState<
    Pick<InboxFilterValues, 'tags' | 'stages' | 'leadFields'>
  >({ tags: [], stages: [], leadFields: [] });
  const [filledFormFilter, setFilledFormFilter] = useState<string[]>([]);
  const [inboxFacets, setInboxFacets] = useState<InboxFacets | null>(null);
  const [messagesAfterFilter, setMessagesAfterFilter] = useState<string>('');
  /** Lead's next follow-up: today | overdue | due | later | none; '' = any. */
  const [followupDueFilter, setFollowupDueFilter] = useState<string>('');
  const [sortFilter, setSortFilter] = useState<string>('human');
  const [filtersModalOpen, setFiltersModalOpen] = useState(false);
  const campaignIdFilter = searchParams.get('campaignId') || '';
  const followupOutcomeFilter = searchParams.get('followupOutcome') || '';
  const campaignNameFilter = searchParams.get('campaignName') || '';

  // Keep latest filters in refs so socket/message refreshes don't use a stale
  // empty searchQuery and wipe a successful search result.
  const listQueryRef = useRef({
    statusFilter,
    searchQuery,
    assignedFilter,
    aiStatusFilter,
    leadSourceFilter,
    currentChannelFilter,
    segmentFilter,
    escalationCategoryFilter,
    phoneCountryFilter,
    cityFilter,
    callBucketFilter,
    leadExtraFilter,
    filledFormFilter,
    messagesAfterFilter,
    followupDueFilter,
    sortFilter,
    campaignIdFilter,
    followupOutcomeFilter,
  });
  useEffect(() => {
    listQueryRef.current = {
      statusFilter,
      searchQuery,
      assignedFilter,
      aiStatusFilter,
      leadSourceFilter,
      currentChannelFilter,
      segmentFilter,
      escalationCategoryFilter,
      phoneCountryFilter,
      cityFilter,
      callBucketFilter,
      leadExtraFilter,
      filledFormFilter,
      messagesAfterFilter,
      followupDueFilter,
      sortFilter,
      campaignIdFilter,
      followupOutcomeFilter,
    };
  }, [
    statusFilter,
    searchQuery,
    assignedFilter,
    aiStatusFilter,
    leadSourceFilter,
    currentChannelFilter,
    segmentFilter,
    escalationCategoryFilter,
    phoneCountryFilter,
    cityFilter,
    callBucketFilter,
    leadExtraFilter,
    filledFormFilter,
    messagesAfterFilter,
    followupDueFilter,
    sortFilter,
    campaignIdFilter,
    followupOutcomeFilter,
  ]);
  const fetchSeqRef = useRef(0);
  const activeConvRef = useRef(activeConv);
  useEffect(() => {
    activeConvRef.current = activeConv;
  }, [activeConv]);
  // Pagination states
  const [offset, setOffset] = useState<number>(0);
  const [hasMore, setHasMore] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const LIMIT = 20;
  const whatsappInstancesListRef = useRef(whatsappInstancesList);
  useEffect(() => {
    whatsappInstancesListRef.current = whatsappInstancesList;
  }, [whatsappInstancesList]);
  const skipSearchEffectOnceRef = useRef(true);
  const offsetRef = useRef(offset);
  useEffect(() => {
    offsetRef.current = offset;
  }, [offset]);

  const [alertMinimizedConvs, setAlertMinimizedConvs] = useState<Record<string, boolean>>({});
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [guideHint, setGuideHint] = useState('');
  const [resumeLoading, setResumeLoading] = useState(false);
  const [retryingMessageId, setRetryingMessageId] = useState<string | null>(null);

  const { userProfile } = useAuthStore();
  const { switchTo: switchOrgTo } = useSwitchOrganization();
  // A chat link with `&org=<id>` (bot review cards): a member of several orgs whose tab sits in
  // another org got "Conversation not found". Switch to the chat's org first, then open it.
  const linkOrgSwitchRef = useRef<string | null>(null);
  useEffect(() => {
    const org = (searchParams.get('org') || '').trim();
    const conv = searchParams.get('conversationId') || searchParams.get('conversation');
    if (!org || !conv || !userProfile?.organizationId) return;
    if (userProfile.organizationId === org || linkOrgSwitchRef.current === org) return;
    linkOrgSwitchRef.current = org;
    void switchOrgTo(org, { target: `/dashboard/inbox?conversation=${encodeURIComponent(conv)}` });
  }, [searchParams, userProfile?.organizationId, switchOrgTo]);
  const { canReassign, canNav } = usePermissions();
  // Agents only see their own conversations, so assignee controls are hidden.
  const isAgent = userProfile?.role === 'agent';
  // Card parts the owner lets this member see (Team → member → Inbox card).
  const cardParts = userProfile?.appConfig?.inboxCard;
  const cardShows = useCallback(
    (part: string) => (cardParts ? cardParts.includes(part) : part !== 'phone'),
    [cardParts],
  );
  const cardRoles = (['quantity', 'timeline', 'city'] as const).filter((r) => cardShows(r));
  const inboxFilterValues: InboxFilterValues = {
    assigned: assignedFilter,
    aiStatus: aiStatusFilter,
    escalationCategory: escalationCategoryFilter,
    leadSource: leadSourceFilter,
    currentChannel: currentChannelFilter,
    segment: segmentFilter,
    phoneCountryCode: phoneCountryFilter,
    city: cityFilter,
    callBucket: callBucketFilter,
    filledForms: filledFormFilter,
    messagesAfter: messagesAfterFilter,
    followupDue: followupDueFilter,
    sort: sortFilter,
    ...leadExtraFilter,
  };
  const activeInboxFilterCount = countActiveInboxFilters(
    inboxFilterValues,
    !isAgent,
  );
  const applyInboxFilters = (next: InboxFilterValues) => {
    setAssignedFilter(next.assigned);
    setAiStatusFilter(next.aiStatus);
    setEscalationCategoryFilter(next.escalationCategory);
    setLeadSourceFilter(next.leadSource);
    setCurrentChannelFilter(next.currentChannel);
    setSegmentFilter(next.segment);
    setPhoneCountryFilter(next.phoneCountryCode);
    setCityFilter(next.city);
    setCallBucketFilter(next.callBucket);
    setFilledFormFilter(next.filledForms ?? []);
    setMessagesAfterFilter(next.messagesAfter);
    setFollowupDueFilter(next.followupDue ?? '');
    setSortFilter(next.sort || 'human');
    setLeadExtraFilter({ tags: next.tags, stages: next.stages, leadFields: next.leadFields });
  };
  const clearOneInboxFilter = (
    key: keyof InboxFilterValues,
    value?: string,
  ) => {
    applyInboxFilters(clearInboxFilterChip(inboxFilterValues, key, value));
  };
  const observerRef = useRef<HTMLDivElement | null>(null);

  // Fetch active channel instances (WA / IG / Messenger)
  useEffect(() => {
    if (!userProfile?.organizationId) return;
    const orgId = userProfile.organizationId;

    api.get<any[]>(`/organizations/${orgId}/whatsapp-instances`)
      .then((res) =>
        setWhatsappInstancesList(
          (res || []).filter(
            (i: any) =>
              // Status-only numbers have no chats in the CRM.
              i.purpose !== 'status_only' &&
              !String(i.providerInstanceId || '').startsWith('playground_instance_') &&
              i.name !== 'Playground Dummy Instance',
          ),
        ),
      )
      .catch((err) => console.error('Failed to fetch whatsapp instances:', err));

    api.get<any>(`/organizations/${orgId}/instagram-instances`)
      .then((res) => {
        const list = Array.isArray(res) ? res : res ? [res] : [];
        setInstagramInstancesList(list);
      })
      .catch((err) => console.error('Failed to fetch instagram instances:', err));

    api.get<any[]>(`/organizations/${orgId}/messenger-instances`)
      .then((res) => setMessengerInstancesList(Array.isArray(res) ? res : res ? [res] : []))
      .catch((err) => console.error('Failed to fetch messenger instances:', err));
  }, [userProfile?.organizationId]);

  // Nurture segments vocab (same endpoint as leads / photo-gallery)
  useEffect(() => {
    api
      .get<Array<{ id: string; label: string; slug?: string }>>(
        '/v1/nurture/vocab/segments',
      )
      .then((res) => setNurtureSegments(Array.isArray(res) ? res : []))
      .catch((err) => console.error('Failed to fetch nurture segments:', err));
  }, []);
  
  // Chat input
  const [inputText, setInputText] = useState('');
  // The composer text as of the last change: send reads this, never a stale render's copy.
  const inputTextRef = useRef('');
  const setComposerText = useCallback((value: string) => {
    inputTextRef.current = value;
    setInputText(value);
  }, []);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [pendingFiles, setPendingFilesState] = useState<File[]>([]);
  const pendingFilesRef = useRef<File[]>([]);
  const prevConvIdRef = useRef<string | null>(null);
  const [inboxDrafts, setInboxDrafts] = useState(() =>
    typeof window === 'undefined' ? {} : listInboxDrafts(),
  );
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendingMsg, setSendingMsg] = useState(false);
  /** WhatsApp instance used for outbound replies (DoubleTick ↔ Evolution switch). */
  const [sendViaInstanceId, setSendViaInstanceId] = useState<string | null>(null);
  /** Only pass providerInstanceId to the API after the agent explicitly changes Send via. */
  const [sendViaOverridden, setSendViaOverridden] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [marketingPickerOpen, setMarketingPickerOpen] = useState(false);
  const [catalogSendOpen, setCatalogSendOpen] = useState(false);
  const [catalogShareOpen, setCatalogShareOpen] = useState(false);
  // PI or packing list picker for this chat (null = closed).
  const [docKind, setDocKind] = useState<'proforma' | 'packing_list' | null>(null);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [productInterestOpen, setProductInterestOpen] = useState(false);
  const [nextFollowUpOpen, setNextFollowUpOpen] = useState(false);
  const [nurtureSegmentModalOpen, setNurtureSegmentModalOpen] = useState(false);
  const [nurtureSegmentDraft, setNurtureSegmentDraft] = useState<string | null>(null);
  const [nurtureSegmentSaving, setNurtureSegmentSaving] = useState(false);
  const [enquiryCreatePrefill, setEnquiryCreatePrefill] =
    useState<EnquiryCreatePrefill | null>(null);
  const [deletingRecordingId, setDeletingRecordingId] = useState<string | null>(null);

  const activeLeadId = activeConv?.lead?.id ?? null;

  // This chat's phone calls from the call log: each shows as soon as it ends,
  // recording or not, until its recording note lands in the thread.
  const [chatCalls, setChatCalls] = useState<CallLogItem[]>([]);
  const activeConvId = activeConv?.id ?? null;
  // Chat brain v3 D5: one-tap feedback under AI replies that suggested products (engine v2).
  const searchFeedback = useSearchFeedback(activeConvId, messagesList.length);
  useEffect(() => {
    setChatCalls([]);
    if (!activeConvId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const now = new Date();
        const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
        const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        const res = await CallsService.getCalls({
          from: from.toISOString(),
          to: to.toISOString(),
          limit: 50,
          conversationId: activeConvId,
          leadId: activeLeadId,
        });
        if (!cancelled) setChatCalls(res.items || []);
      } catch {
        /* Calls are an overlay; the thread still renders without them. */
      }
    };
    void load();
    // No polling: the server pushes `call:updated` when a call or recording
    // for this chat lands; a reconnect catches up on anything missed.
    const socket = getSocket();
    const onCalls = (e: { conversationIds?: string[] }) => {
      const ids = e?.conversationIds || [];
      if (ids.length === 0 || ids.includes(activeConvId)) void load();
    };
    socket.on('call:updated', onCalls);
    const offReconnect = onSocketReconnect(() => void load());
    return () => {
      cancelled = true;
      socket.off('call:updated', onCalls);
      offReconnect();
    };
  }, [activeConvId, activeLeadId]);

  const chatTimeline = useMemo(
    () => buildChatTimeline(messagesList, chatCalls, { hasOlder: messagesHasMore }),
    [messagesList, chatCalls, messagesHasMore],
  );
  // The open lead's detail: interested products + its Lead Fields values (side panel).
  const { data: leadProductsDetail, refetch: refetchLeadProducts } = useQuery({
    queryKey: ['inbox-lead-products', activeLeadId],
    queryFn: () =>
      api.get<{
        leadFields?: LeadFieldValue[];
        interestedProducts: Array<{
          productId: string;
          productName: string;
          basePrice: string;
          currency: string;
          unit: string;
          quantity: number;
        }>;
      }>(`/leads/${activeLeadId}`),
    enabled: !!activeLeadId,
  });
  const interestedProducts = leadProductsDetail?.interestedProducts ?? [];

  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadPhase, setUploadPhase] = useState<'idle' | 'uploading' | 'sending'>('idle');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [creatingLead, setCreatingLead] = useState(false);
  const [deletingConv, setDeletingConv] = useState(false);
  
  // Typing state
  const [typingUser, setTypingUser] = useState<{ userName: string; isTyping: boolean } | null>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isTypingRef = useRef(false);
  const lastReadUrlIdRef = useRef<string | null>(null);

  // Fetch messages (initial page or older history when scrolling up)
  const fetchMessages = useCallback(async (
    convId: string,
    opts?: { loadOlder?: boolean },
  ) => {
    if (opts?.loadOlder) {
      if (loadingOlderMsgs || !messagesHasMore || messagesList.length === 0) {
        return;
      }
      setLoadingOlderMsgs(true);
      const viewport = viewportRef.current;
      const prevHeight = viewport?.scrollHeight ?? 0;
      const prevTop = viewport?.scrollTop ?? 0;
      try {
        const oldest = messagesList[0];
        const data = await api.get<Message[] | MessagesPageResponse>(
          `/inbox/conversations/${convId}/messages`,
          { limit: MESSAGES_PAGE_SIZE, before: oldest.createdAt },
        );
        if (!isMessagesPage(data)) return;
        setMessagesHasMore(data.hasMore);
        setMessagesList((prev) => {
          const existing = new Set(prev.map((m) => m.id));
          const older = data.items.filter((m) => !existing.has(m.id));
          return [...older, ...prev];
        });
        requestAnimationFrame(() => {
          if (!viewport) return;
          viewport.scrollTop = prevTop + (viewport.scrollHeight - prevHeight);
        });
      } catch (err) {
        console.error('Failed to load older messages:', err);
      } finally {
        setLoadingOlderMsgs(false);
      }
      return;
    }

    setLoadingMsgs(true);
    stickToBottomRef.current = true;
    setMessagesHasMore(false);
    try {
      const data = await api.get<Message[] | MessagesPageResponse>(
        `/inbox/conversations/${convId}/messages`,
        { limit: MESSAGES_PAGE_SIZE },
      );
      if (isMessagesPage(data)) {
        setMessagesList(data.items);
        setMessagesHasMore(data.hasMore);
      } else if (Array.isArray(data)) {
        setMessagesList(data);
        setMessagesHasMore(false);
      }

      setConversationsList((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c)),
      );
      void api.post(`/inbox/conversations/${convId}/read`, {}).catch(console.error);
    } catch (err) {
      console.error('Failed to fetch messages:', err);
    } finally {
      setLoadingMsgs(false);
    }
  }, [loadingOlderMsgs, messagesHasMore, messagesList, stickToBottomRef, viewportRef]);

  const resolveDefaultSendInstance = useCallback((conv: Conversation | null): string | null => {
    if (!conv || whatsappInstancesList.length === 0) return null;
    const last = conv.lastInstanceId
      ? whatsappInstancesList.find((i) => i.providerInstanceId === conv.lastInstanceId)
      : undefined;
    if (last?.status === 'CONNECTED') return last.providerInstanceId;
    const connected = whatsappInstancesList.find((i) => i.status === 'CONNECTED');
    if (connected) return connected.providerInstanceId;
    // Display-only fallback when nothing is connected (not sent as override).
    return last?.providerInstanceId ?? whatsappInstancesList[0]?.providerInstanceId ?? null;
  }, [whatsappInstancesList]);
  const waInstanceIds = useMemo(
    () =>
      whatsappInstancesList
        .map((i) => String(i.providerInstanceId || ''))
        .filter(Boolean),
    [whatsappInstancesList],
  );
  // Official WhatsApp (DoubleTick, WhatsApp Cloud API): after 24h without a customer message only templates go out.
  const doubletickInstanceIds = useMemo(
    () =>
      new Set(
        whatsappInstancesList
          .filter((i) => i.provider === 'doubletick' || i.provider === 'meta_cloud')
          .map((i) => String(i.providerInstanceId || '')),
      ),
    [whatsappInstancesList],
  );
  const activeOnDoubletick =
    !!activeConv?.lastInstanceId && doubletickInstanceIds.has(activeConv.lastInstanceId);
  // Minute clock for the 24h check (render stays pure).
  const [windowClockMs, setWindowClockMs] = useState(0);
  useEffect(() => {
    if (!activeOnDoubletick) return;
    const tick = () => setWindowClockMs(Date.now());
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [activeOnDoubletick]);
  const doubletickWindowClosed = useMemo(() => {
    if (!activeOnDoubletick || !windowClockMs) return false;
    const lastCustomer = [...messagesList].reverse().find((m) => m.senderType === 'customer');
    if (!lastCustomer) return true;
    return windowClockMs - new Date(lastCustomer.createdAt).getTime() >= 24 * 60 * 60 * 1000;
  }, [activeOnDoubletick, messagesList, windowClockMs]);

  // ---- AI companion (right pane AI tab, composer chips, ghost reply) ----
  const companionLeadId = agentFlags.on ? activeConv?.lead?.id ?? null : null;
  const companionPanel = useLeadPanel(companionLeadId, Boolean(companionLeadId));
  const lastVisibleMsg = useMemo(() => [...messagesList].reverse().find((m) => !m.isInternal && m.senderType !== 'system'), [messagesList]);
  const customerWroteLast = lastVisibleMsg?.senderType === 'customer';
  const companionAiActive = activeConv?.aiStatus === 'active' || !activeConv?.aiStatus;
  const companionBotAt =
    activeConv?.aiStatus === 'paused_by_human' && activeConv?.aiAutoResumeAt ? activeConv.aiAutoResumeAt : null;
  useEffect(() => {
    if (paneTabSet.current || !inboxShellWidth) return;
    paneTabSet.current = true;
    setPaneTab(
      initialPaneTab({ aiOn: agentFlags.on, panelSetting: agentFlags.panel, shellWidth: inboxShellWidth, remembered: rememberedTab() }),
    );
  }, [inboxShellWidth, agentFlags.on, agentFlags.panel]);
  /** Show the AI tab (opening the pane / drawer when hidden). */
  const showAiTab = useCallback(() => {
    setPaneTab('ai');
    if (detailsAsDrawer) setProfileDrawerOpen(true);
    else setDesktopProfileVisible(true);
  }, [detailsAsDrawer]);
  // Opened from a bubble action / chip / toast for the open chat → the AI tab.
  const showAiTabRef = useRef(showAiTab);
  useEffect(() => {
    showAiTabRef.current = showAiTab;
  }, [showAiTab]);
  const agentCtxMatches = Boolean(agentCtx && agentCtx.leadId === companionLeadId);
  useEffect(() => {
    if (agentCtxMatches) showAiTabRef.current();
    // Once per open (nonce), not on every resize.
  }, [agentCtx?.nonce, agentCtxMatches]);
  const openCompanion = (extra: Partial<Parameters<typeof openAgentPanel>[0]> = {}) => {
    if (!companionLeadId || !activeConv) return;
    openAgentPanel({
      leadId: companionLeadId,
      conversationId: activeConv.id,
      providerInstanceId: sendViaInstanceId,
      surface: 'inbox',
      leadName: activeConv.lead?.name || null,
      ...extra,
    });
  };
  const onComposerChip = (chip: ComposerChip) => {
    if (chip === 'photos') {
      setProductPickerOpen(true);
      return;
    }
    const intent = CHIP_INTENT[chip];
    if (!intent) return;
    const rewrite = REWRITE_INSTRUCTION[chip];
    openCompanion({
      intent,
      currentDraft: inputText.trim() || null,
      instruction: rewrite ?? null,
      selection: chip === 'objection' && lastVisibleMsg?.senderType === 'customer' ? lastVisibleMsg.content || null : null,
    });
  };
  const scrollToMessage = (messageId: string) => {
    const el = document.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
    el?.scrollIntoView({ block: 'center' });
  };
  const companionCtx =
    agentCtx && agentCtx.leadId === companionLeadId
      ? agentCtx
      : companionLeadId && activeConv
        ? {
            leadId: companionLeadId,
            conversationId: activeConv.id,
            providerInstanceId: sendViaInstanceId,
            surface: 'inbox' as const,
            leadName: activeConv.lead?.name || null,
          }
        : null;

  const refreshInboxDrafts = () => setInboxDrafts(listInboxDrafts());

  const persistComposerDraft = (conversationId: string | null, text: string, files: File[]) => {
    if (!conversationId) return;
    setPendingFiles(conversationId, files);
    saveInboxDraft(conversationId, text, files.length);
    refreshInboxDrafts();
  };

  // AI Agent rule 2: the server knows which chat is on screen (coach precompute only while open).
  useEffect(() => {
    setFocusedConversation(activeConv?.id ?? null);
    return () => setFocusedConversation(null);
  }, [activeConv?.id]);

  useEffect(() => {
    const nextId = activeConv?.id ?? null;
    const prevId = prevConvIdRef.current;
    if (prevId && prevId !== nextId) {
      persistComposerDraft(prevId, inputText, pendingFilesRef.current);
    }
    if (nextId !== prevId) {
      if (nextId) {
        const stored = loadInboxDraft(nextId);
        const files = getPendingFiles(nextId);
        pendingFilesRef.current = files;
        setPendingFilesState(files);
        setComposerText(stored?.text || '');
      } else {
        pendingFilesRef.current = [];
        setPendingFilesState([]);
        setComposerText('');
      }
    }
    prevConvIdRef.current = nextId;
    refreshInboxDrafts();
    // Intentionally only when the open conversation changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConv?.id]);
  const selectConversation = useCallback(async (conv: Conversation) => {
    if (isAgent && conv.assignedUserId !== userProfile?.id) {
      notifications.show({
        color: 'warning',
        message: conv.assigneeName
          ? t('webWork.inbox.assignedToName', { name: conv.assigneeName })
          : t('webWork.inbox.assignedToOther'),
      });
      return;
    }
    setActiveConv(conv);
    setEnquiryCreatePrefill(null);
    if (isWhatsAppConversation(conv, waInstanceIds)) {
      setSendViaOverridden(false);
      setSendViaInstanceId(resolveDefaultSendInstance(conv));
    } else if (conv.whatsappReachablePhone) {
      setSendViaOverridden(false);
      setSendViaInstanceId(resolveDefaultSendInstance(conv));
    } else {
      setSendViaOverridden(false);
      setSendViaInstanceId(null);
    }
    setMessagesList([]);
    setMessagesHasMore(false);
    void fetchMessages(conv.id);

    // Update query parameters in URL to keep in sync and prevent override lock
    const params = new URLSearchParams(window.location.search);
    params.set('conversationId', conv.id);
    params.delete('conversation');
    router.replace(`/dashboard/inbox?${params.toString()}`, { scroll: false });
  }, [fetchMessages, isAgent, resolveDefaultSendInstance, router, userProfile?.id, waInstanceIds, setEnquiryCreatePrefill, setSendViaOverridden, setSendViaInstanceId, t]);

  const selectConversationRef = useRef(selectConversation);
  useEffect(() => {
    selectConversationRef.current = selectConversation;
  }, [selectConversation]);

  // Fill send-via once WA instances arrive after a conversation was already opened.
  useEffect(() => {
    if (!activeConv || whatsappInstancesList.length === 0) {
      return;
    }
    if (sendViaOverridden) return;
    if (isWhatsAppConversation(activeConv, waInstanceIds)) {
      setSendViaInstanceId(resolveDefaultSendInstance(activeConv));
      return;
    }
    if (activeConv.whatsappReachablePhone) {
      setSendViaInstanceId(resolveDefaultSendInstance(activeConv));
    }
  }, [activeConv, resolveDefaultSendInstance, sendViaOverridden, waInstanceIds, whatsappInstancesList.length]);

  // Fetch initial data
  const fetchConversations = useCallback(async (silent = false, loadMore = false) => {
    if (!silent && !loadMore) setLoadingConvs(true);
    
    const currentLimit = LIMIT;
    const currentOffset = loadMore ? offsetRef.current : 0;
    const q = listQueryRef.current;
    let seq = fetchSeqRef.current;
    if (!silent && !loadMore) {
      seq = ++fetchSeqRef.current;
    }

    try {
      const queryParams: Record<string, any> = {
        limit: currentLimit,
        offset: currentOffset,
      };
      if (!q.campaignIdFilter) {
        queryParams.status = q.statusFilter;
      }
      if (q.campaignIdFilter) {
        queryParams.campaignId = q.campaignIdFilter;
        if (q.followupOutcomeFilter) {
          queryParams.followupOutcome = q.followupOutcomeFilter;
        }
      }
      if (q.searchQuery) queryParams.search = q.searchQuery;
      if (q.assignedFilter.length > 0) {
        queryParams.assignedUserId = q.assignedFilter.join(',');
      }
      if (q.aiStatusFilter.length > 0) {
        queryParams.aiStatus = q.aiStatusFilter.join(',');
      }
      if (q.leadSourceFilter.length > 0) {
        queryParams.originInstanceId = q.leadSourceFilter.join(',');
      }
      if (q.currentChannelFilter !== 'all') {
        if (
          q.currentChannelFilter === 'whatsapp' ||
          q.currentChannelFilter === 'instagram' ||
          q.currentChannelFilter === 'messenger'
        ) {
          queryParams.channel = q.currentChannelFilter;
        } else {
          const isWa = whatsappInstancesListRef.current.some(
            (inst) => inst.providerInstanceId === q.currentChannelFilter,
          );
          if (isWa) {
            queryParams.whatsappInstanceId = q.currentChannelFilter;
          } else {
            queryParams.providerInstanceId = q.currentChannelFilter;
          }
        }
      }
      if (q.escalationCategoryFilter.length > 0) {
        queryParams.escalationCategory = q.escalationCategoryFilter.join(',');
      }
      if (q.segmentFilter !== 'all') {
        queryParams.segmentId = q.segmentFilter;
      }
      if (q.phoneCountryFilter.length > 0) {
        queryParams.phoneCountryCode = q.phoneCountryFilter.join(',');
      }
      if (q.cityFilter.length > 0) {
        queryParams.city = q.cityFilter.join(',');
      }
      if (q.callBucketFilter.length > 0) {
        queryParams.callBucket = q.callBucketFilter.join(',');
      }
      Object.assign(queryParams, inboxLeadFilterParams(q.leadExtraFilter));
      if (q.filledFormFilter.length > 0) {
        queryParams.filledFormId = q.filledFormFilter.join(',');
      }
      if (q.messagesAfterFilter) {
        queryParams.messagesAfter = q.messagesAfterFilter;
      }
      if (q.followupDueFilter) queryParams.followupDue = q.followupDueFilter;
      queryParams.sort = q.sortFilter || 'human';
      
      const raw = await api.get<Conversation[] | ConversationsListResponse>(
        '/inbox/conversations',
        queryParams,
      );
      // Ignore outdated responses (slow unfiltered request finishing after search).
      if (!loadMore && seq !== fetchSeqRef.current) return;
      const { items: data, total } = unwrapConversationsResponse(raw);
      
      if (loadMore) {
        setConversationsList(prev => {
          const existingIds = new Set(prev.map(c => c.id));
          const filteredNew = data.filter(c => !existingIds.has(c.id));
          return [...prev, ...filteredNew];
        });
        setOffset(prev => prev + data.length);
        setHasMore(data.length >= currentLimit);
      } else {
        setConversationsList(data);
        setTotalConversations(total);
        setOffset(data.length);
        setHasMore(data.length >= currentLimit);
        
        const currentActive = activeConvRef.current;
        if (currentActive) {
          const updated = data.find((c) => c.id === currentActive.id);
          if (updated) setActiveConv(updated);
        }
      }
    } catch (err) {
      console.error('Failed to fetch conversations:', err);
    } finally {
      if (!silent && !loadMore && seq === fetchSeqRef.current) {
        setLoadingConvs(false);
      }
    }
  }, []);

  const fetchTeamMembers = useCallback(async () => {
    try {
      const data = await api.get<TeamMember[]>('/team');
      setTeamMembers(data);
    } catch (err) {
      console.error('Failed to fetch team members:', err);
    }
  }, []);

  // Handle URL query parameter changes (deep linking / notification clicks)
  useEffect(() => {
    const initConvId = searchParams.get('conversationId') || searchParams.get('conversation');
    if (initConvId) {
      // If the URL search parameter has not changed, do not trigger URL observer overrides.
      // This prevents React re-render cycles (e.g. from activeConv update) with stale searchParams
      // from locking or reverting the conversation selection.
      if (lastReadUrlIdRef.current === initConvId) {
        return;
      }
      lastReadUrlIdRef.current = initConvId;

      if (activeConv?.id === initConvId) return;

      const targetConv = conversationsList.find((c) => c.id === initConvId);
      if (targetConv) {
        void selectConversationRef.current(targetConv);
      } else {
        api.get<Conversation[] | ConversationsListResponse>(`/inbox/conversations`, { search: initConvId })
          .then((raw) => {
            const { items: singleConvData } = unwrapConversationsResponse(raw);
            if (singleConvData && singleConvData.length > 0) {
              const found = singleConvData[0];
              setAssignedFilter([]);
              setAiStatusFilter([]);
              setLeadSourceFilter([]);
              setCurrentChannelFilter('all');
              setPhoneCountryFilter([]);
              setCityFilter([]);
              setCallBucketFilter([]);
              setFilledFormFilter([]);
              if (found.status !== statusFilter) {
                setStatusFilter(found.status);
              } else {
                setConversationsList((prev) => {
                  if (prev.some(c => c.id === found.id)) return prev;
                  return [found, ...prev];
                });
              }
              void selectConversationRef.current(found);
            }
          })
          .catch(console.error);
      }
    } else {
      lastReadUrlIdRef.current = null;
    }
  }, [searchParams, conversationsList, activeConv, statusFilter]);

  // Wide screens open on the chat you had open last (not an empty "Pick a conversation" pane).
  // Only a chat you already opened yourself, so no unread chat is marked read behind your back.
  const lastChatKey = userProfile?.id ? `vq.inbox.lastChat.${userProfile.id}` : null;
  useEffect(() => {
    if (!lastChatKey || !activeConv?.id) return;
    try {
      localStorage.setItem(lastChatKey, activeConv.id);
    } catch {
      /* storage blocked: nothing to remember */
    }
  }, [lastChatKey, activeConv?.id]);
  const reopenedRef = useRef(false);
  useEffect(() => {
    if (reopenedRef.current || isMobile || activeConv || !lastChatKey || conversationsList.length === 0) return;
    if (searchParams.get('conversationId') || searchParams.get('conversation')) return;
    reopenedRef.current = true;
    let lastId: string | null = null;
    try {
      lastId = localStorage.getItem(lastChatKey);
    } catch {
      return;
    }
    const last = lastId ? conversationsList.find((c) => c.id === lastId) : undefined;
    if (last) void selectConversationRef.current(last);
  }, [isMobile, activeConv, lastChatKey, conversationsList, searchParams]);

  useEffect(() => {
    void fetchConversations();
  }, [statusFilter, assignedFilter, aiStatusFilter, leadSourceFilter, currentChannelFilter, segmentFilter, escalationCategoryFilter, phoneCountryFilter, cityFilter, callBucketFilter, leadExtraFilter, filledFormFilter, messagesAfterFilter, followupDueFilter, sortFilter, campaignIdFilter, followupOutcomeFilter, fetchConversations]);

  // Facets for filter counts (best-effort; UI works without them)
  useEffect(() => {
    const q = listQueryRef.current;
    const params: Record<string, any> = {};
    if (!q.campaignIdFilter) params.status = q.statusFilter;
    if (q.campaignIdFilter) {
      params.campaignId = q.campaignIdFilter;
      if (q.followupOutcomeFilter) params.followupOutcome = q.followupOutcomeFilter;
    }
    if (q.searchQuery) params.search = q.searchQuery;
    if (q.assignedFilter.length > 0) {
      params.assignedUserId = q.assignedFilter.join(',');
    }
    if (q.aiStatusFilter.length > 0) params.aiStatus = q.aiStatusFilter.join(',');
    if (q.leadSourceFilter.length > 0) {
      params.originInstanceId = q.leadSourceFilter.join(',');
    }
    if (q.currentChannelFilter !== 'all') {
      if (
        q.currentChannelFilter === 'whatsapp' ||
        q.currentChannelFilter === 'instagram' ||
        q.currentChannelFilter === 'messenger'
      ) {
        params.channel = q.currentChannelFilter;
      } else {
        const isWa = whatsappInstancesListRef.current.some(
          (inst) => inst.providerInstanceId === q.currentChannelFilter,
        );
        if (isWa) params.whatsappInstanceId = q.currentChannelFilter;
        else params.providerInstanceId = q.currentChannelFilter;
      }
    }
    if (q.escalationCategoryFilter.length > 0) {
      params.escalationCategory = q.escalationCategoryFilter.join(',');
    }
    if (q.segmentFilter !== 'all') params.segmentId = q.segmentFilter;
    if (q.phoneCountryFilter.length > 0) {
      params.phoneCountryCode = q.phoneCountryFilter.join(',');
    }
    if (q.cityFilter.length > 0) params.city = q.cityFilter.join(',');
    if (q.callBucketFilter.length > 0) {
      params.callBucket = q.callBucketFilter.join(',');
    }
    Object.assign(params, inboxLeadFilterParams(q.leadExtraFilter));
    if (q.filledFormFilter.length > 0) params.filledFormId = q.filledFormFilter.join(',');
    if (q.messagesAfterFilter) params.messagesAfter = q.messagesAfterFilter;
    if (q.followupDueFilter) params.followupDue = q.followupDueFilter;

    let cancelled = false;
    // Same 300 ms wait as the list: typing a search must not start a full
    // facet count per keystroke (each one is a cold 3–10 s query).
    const timer = setTimeout(() => {
      api
        .get<InboxFacets>('/inbox/conversations/facets', params)
        .then((res) => {
          if (!cancelled) setInboxFacets(res || null);
        })
        .catch(() => {
          if (!cancelled) setInboxFacets(null);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    statusFilter,
    searchQuery,
    assignedFilter,
    aiStatusFilter,
    leadSourceFilter,
    currentChannelFilter,
    segmentFilter,
    escalationCategoryFilter,
    phoneCountryFilter,
    cityFilter,
    callBucketFilter,
    leadExtraFilter,
    filledFormFilter,
    messagesAfterFilter,
    followupDueFilter,
    campaignIdFilter,
    followupOutcomeFilter,
  ]);

  // Handle search with small debounce/delay
  useEffect(() => {
    if (skipSearchEffectOnceRef.current) {
      skipSearchEffectOnceRef.current = false;
      return;
    }
    fetchSeqRef.current += 1;
    setLoadingConvs(true);
    const delayDebounceFn = setTimeout(() => {
      void fetchConversations();
    }, 300);
    return () => clearTimeout(delayDebounceFn);
  }, [searchQuery, fetchConversations]);

  // Intersection Observer for scroll pagination
  useEffect(() => {
    const el = observerRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loadingConvs && !loadingMore) {
          setLoadingMore(true);
          void fetchConversations(true, true).finally(() => setLoadingMore(false));
        }
      },
      { threshold: 0.1 }
    );

    if (el) {
      observer.observe(el);
    }

    return () => {
      if (el) {
        observer.unobserve(el);
      }
    };
  }, [hasMore, loadingConvs, loadingMore, offset, statusFilter, assignedFilter, aiStatusFilter, leadSourceFilter, currentChannelFilter, segmentFilter, escalationCategoryFilter, phoneCountryFilter, cityFilter, callBucketFilter, leadExtraFilter, filledFormFilter, searchQuery, fetchConversations]);

  // Load older messages when user scrolls to the top
  useEffect(() => {
    const root = viewportRef.current;
    const target = messagesTopRef.current;
    if (!root || !target || !activeConv) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries[0].isIntersecting &&
          messagesHasMore &&
          !loadingOlderMsgs &&
          !loadingMsgs
        ) {
          fetchMessages(activeConv.id, { loadOlder: true });
        }
      },
      { root, threshold: 0.1 },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [
    activeConv,
    fetchMessages,
    messagesHasMore,
    loadingOlderMsgs,
    loadingMsgs,
    messagesList.length,
    messagesTopRef,
    viewportRef,
  ]);

  useEffect(() => {
    void fetchTeamMembers();
  }, [fetchTeamMembers]);

  // Socket.IO Setup
  useEffect(() => {
    const socket = getSocket();
    
    // Connect listener updates presence list
    const handlePresenceUpdate = (data: { onlineUsers: TeamMember[] }) => {
      const onlineMap: Record<string, boolean> = {};
      data.onlineUsers.forEach((u) => {
        onlineMap[u.id] = true;
      });
      setOnlineAgents(onlineMap);
    };

    const handleMessageCreated = (data: { conversationId: string; message: Message }) => {
      // Append if it's the active conversation
      if (activeConv && data.conversationId === activeConv.id) {
        setMessagesList((prev) => {
          if (prev.some((m) => m.id === data.message.id)) return prev;
          return [...prev, data.message];
        });
        stickToBottom();
        
        // Auto-mark as read since chat is open
        api.post(`/inbox/conversations/${activeConv.id}/read`, {}).catch(console.error);
      }
      
      // Refresh conversation list to get latest previews/unread counts
      fetchConversations(true);
    };

    const handleMessageUpdated = (data: {
      conversationId: string;
      message?: Message;
      deleted?: boolean;
      noteId?: string;
    }) => {
      if (activeConv && data.conversationId === activeConv.id) {
        if (data.deleted) {
          const removedId = data.noteId || data.message?.id;
          if (removedId) {
            setMessagesList((prev) => prev.filter((m) => m.id !== removedId));
          }
          return;
        }
        if (!data.message) return;
        setMessagesList((prev) =>
          prev.map((m) => (m.id === data.message!.id ? { ...m, ...data.message } : m)),
        );
        if (stickToBottomRef.current || isNearBottom()) {
          stickToBottom();
        }
      }
    };

    const handleConversationUpdated = (data: { conversation: Conversation }) => {
      setConversationsList((prev) =>
        prev.map((c) => (c.id === data.conversation.id ? { ...c, ...data.conversation } : c))
      );
      if (activeConv && activeConv.id === data.conversation.id) {
        setActiveConv((prev) => (prev ? { ...prev, ...data.conversation } : null));
      }
    };

    const handleConversationDeleted = (data: {
      conversationId: string;
      successorConversationId?: string;
    }) => {
      setConversationsList((prev) => prev.filter((c) => c.id !== data.conversationId));
      fetchConversations(true);
      if (activeConv && activeConv.id === data.conversationId) {
        const successorId = data.successorConversationId?.trim();
        if (successorId) {
          void (async () => {
            try {
              const successor = await api.get<Conversation>(
                `/inbox/conversations/${successorId}`,
              );
              await selectConversationRef.current(successor);
            } catch {
              setActiveConv(null);
              setMessagesList([]);
            }
          })();
          return;
        }
        setActiveConv(null);
        setMessagesList([]);
      }
    };

    const handleTypingStatus = (data: {
      conversationId: string;
      userId: string;
      userName: string;
      isTyping: boolean;
    }) => {
      if (activeConv && data.conversationId === activeConv.id) {
        if (data.isTyping) {
          setTypingUser({ userName: data.userName, isTyping: true });
        } else {
          setTypingUser(null);
        }
      }
    };

    // New deal spawn (Deal #N) changes conversation.activeLeadId — refresh the
    // list/active conversation so the new active deal shows without a manual reload.
    const handleLeadSpawned = () => {
      fetchConversations(true);
    };

    socket.on('presence_update', handlePresenceUpdate);
    socket.on('message_created', handleMessageCreated);
    socket.on('message_updated', handleMessageUpdated);
    socket.on('conversation_updated', handleConversationUpdated);
    socket.on('conversation_deleted', handleConversationDeleted);
    socket.on('typing_status', handleTypingStatus);
    socket.on('lead:lead:created', handleLeadSpawned);
    socket.on('lead:lead:updated', handleLeadSpawned);

    // Initial trigger to report presence
    socket.emit('get_presence');

    return () => {
      socket.off('presence_update', handlePresenceUpdate);
      socket.off('message_created', handleMessageCreated);
      socket.off('message_updated', handleMessageUpdated);
      socket.off('conversation_updated', handleConversationUpdated);
      socket.off('conversation_deleted', handleConversationDeleted);
      socket.off('typing_status', handleTypingStatus);
      socket.off('lead:lead:created', handleLeadSpawned);
      socket.off('lead:lead:updated', handleLeadSpawned);
    };
  }, [activeConv, scrollToBottom, isNearBottom, fetchConversations, stickToBottom, stickToBottomRef]);


  // Outgoing Message/Note Sends
  const handleSend = async () => {
    if (!activeConv) return;
    // Send what the person sees: a value set on the box without an input event (autofill, a
    // script) is taken over first, so state and the box never disagree at send time.
    const domText = composerRef.current?.value;
    if (domText !== undefined && domText !== inputTextRef.current) setComposerText(domText);
    const text = domText ?? inputTextRef.current;
    const files = pendingFilesRef.current;
    if (!text.trim() && files.length === 0) return;
    if (
      !isInternalNote &&
      text &&
      /[\u{1F300}-\u{1FAFF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{FE0F}\u{200D}]/u.test(
        text,
      )
    ) {
      setSendError(t('webWork.inbox.noEmojis'));
      return;
    }

    if (!isInternalNote && files.length > 0) {
      const caption = text.trim();
      for (let i = 0; i < files.length; i++) {
        await handleImageUpload(files[i], i === 0 ? caption : '');
      }
      pendingFilesRef.current = [];
      setPendingFilesState([]);
      clearInboxDraft(activeConv.id);
      refreshInboxDrafts();
      setComposerText('');
      return;
    }

    setSendingMsg(true);
    setSendError(null);
    
    // Stop typing indicators
    stopTyping();

    try {
      const endpoint = isInternalNote
        ? `/inbox/conversations/${activeConv.id}/notes`
        : `/inbox/conversations/${activeConv.id}/messages`;
      
      const payload: { content: string; providerInstanceId?: string } = {
        content: text,
      };
      // Only override channel when the agent explicitly changed Send via on a WA thread.
      if (
        !isInternalNote &&
        shouldPassWhatsAppInstanceId(
          activeConv,
          waInstanceIds,
          sendViaOverridden,
          sendViaInstanceId,
        )
      ) {
        payload.providerInstanceId = sendViaInstanceId;
      }
      const response = await api.post<Message>(endpoint, payload);
      
      setMessagesList((prev) => {
        if (prev.some((m) => m.id === response.id)) return prev;
        return [...prev, response];
      });
      setComposerText('');
      clearInboxDraft(activeConv.id);
      refreshInboxDrafts();
      stickToBottom();
      fetchConversations(true);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('webWork.inbox.sendFailed');
      setSendError(message);
      console.error('Failed to send message:', err);
    } finally {
      setSendingMsg(false);
    }
  };

  const handleRetryFailedMessage = async (messageId: string) => {
    if (!activeConv) return;
    setRetryingMessageId(messageId);
    setSendError(null);
    try {
      const response = await api.post<Message>(
        `/inbox/conversations/${activeConv.id}/messages/${messageId}/retry`,
        {},
      );
      setMessagesList((prev) =>
        prev.map((m) => (m.id === response.id ? { ...m, ...response } : m)),
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('webWork.inbox.retryFailed');
      setSendError(message);
      console.error('Failed to retry message:', err);
    } finally {
      setRetryingMessageId(null);
    }
  };

  const handleImageUpload = async (file: File, captionOverride?: string) => {
    if (!activeConv || isInternalNote) return;
    if (file.size > 100 * 1024 * 1024) {
      setSendError(t('webWork.inbox.fileTooBig'));
      return;
    }

    setUploadingImage(true);
    setUploadPhase('uploading');
    setSendError(null);

    try {
      const fileData = await fileToBase64(file);
      const uploadRes = await api.post<{ url: string; storageKey?: string; key?: string }>(
        `/inbox/conversations/${activeConv.id}/upload-media`,
        {
          fileName: file.name,
          mimeType: file.type,
          fileData,
        },
      );

      setUploadPhase('sending');
      const imageRef = uploadRes.storageKey || uploadRes.key
        ? { key: uploadRes.storageKey || uploadRes.key }
        : { url: uploadRes.url };
      const isImage = (file.type || '').startsWith('image/');
      const isVideo =
        (file.type || '').startsWith('video/') ||
        /\.(mp4|mov|webm|m4v)(?:\?|#|$)/i.test((file.name || '').toLowerCase());
      const caption = captionOverride !== undefined ? captionOverride : inputText.trim();
      const content = JSON.stringify({
        message: caption,
        images: isImage || isVideo ? [imageRef] : [],
        documents: isImage || isVideo ? [] : [{ ...imageRef, fileName: file.name }],
      });

      const response = await api.post<Message>(
        `/inbox/conversations/${activeConv.id}/messages`,
        {
          content,
          ...(shouldPassWhatsAppInstanceId(
            activeConv,
            waInstanceIds,
            sendViaOverridden,
            sendViaInstanceId,
          )
            ? { providerInstanceId: sendViaInstanceId }
            : {}),
        },
      );

      setMessagesList((prev) => {
        if (prev.some((m) => m.id === response.id)) return prev;
        return [...prev, response];
      });
      stickToBottom();
      fetchConversations(true);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('webWork.inbox.uploadFailed');
      setSendError(message);
      console.error('Failed to upload image:', err);
    } finally {
      setUploadingImage(false);
      setUploadPhase('idle');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeConv) return;
    const next = [...pendingFilesRef.current, file];
    pendingFilesRef.current = next;
    setPendingFilesState(next);
    persistComposerDraft(activeConv.id, inputText, next);
    e.target.value = '';
  };

  // Typing event emission
  const handleInputChange = (val: string) => {
    setComposerText(val);
    if (activeConv) persistComposerDraft(activeConv.id, val, pendingFilesRef.current);
    
    if (!activeConv) return;
    const socket = getSocket();

    if (!isTypingRef.current) {
      isTypingRef.current = true;
      socket.emit('typing', { conversationId: activeConv.id, isTyping: true });
    }

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    
    typingTimeoutRef.current = setTimeout(() => {
      stopTyping();
    }, 2000);
  };

  const stopTyping = () => {
    if (isTypingRef.current && activeConv) {
      isTypingRef.current = false;
      getSocket().emit('typing', { conversationId: activeConv.id, isTyping: false });
    }
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
  };

  // Assignment updates
  // Sales ledger on (S3): moving a chat's lead to Won asks for the sale amount (or an explicit skip) first.
  const salesSettingsQ = useSalesSettings();
  const [wonPrompt, setWonPrompt] = useState<{ leadId: string; stageId: string } | null>(null);
  const handleStageChange = async (stageId: string | null) => {
    if (!activeConv?.lead?.id || !stageId || stageId === activeConv.lead.stageId) {
      return;
    }
    const stage = leadStages.find((s: { id: string; name?: string; kind?: string }) => s.id === stageId);
    if (stage?.kind === 'won' && salesSettingsQ.data?.moduleOn) {
      setWonPrompt({ leadId: activeConv.lead.id, stageId });
      return;
    }
    await applyStageChange(stageId);
  };
  const applyStageChange = async (stageId: string) => {
    if (!activeConv?.lead?.id) return;
    const stage = leadStages.find((s: { id: string; name?: string; kind?: string }) => s.id === stageId);
    try {
      const updated = await api.put<any>(`/leads/${activeConv.lead.id}`, { stageId });
      const nextStage =
        updated?.stage ||
        updated?.stageName ||
        stage?.name ||
        activeConv.lead.stage;
      const nextKind = updated?.stageKind || stage?.kind || activeConv.lead.stageKind;
      const patchLead = {
        ...activeConv.lead,
        stageId,
        stage: nextStage,
        stageKind: nextKind,
      };
      setActiveConv({ ...activeConv, lead: patchLead });
      setConversationsList((prev) =>
        prev.map((c) =>
          c.id === activeConv.id ? { ...c, lead: { ...(c.lead || {}), ...patchLead } } : c,
        ),
      );
      notifications.show({
        title: t('webWork.inbox.stageUpdated'),
        message: nextStage
          ? t('webWork.inbox.movedTo', { stage: nextStage })
          : t('webWork.inbox.leadStageUpdated'),
        color: 'primary',
      });
    } catch (err: any) {
      notifications.show({
        title: t('webWork.inbox.stageUpdateFailed'),
        message: err?.message || t('webWork.inbox.couldNotMoveStage'),
        color: 'danger',
      });
    }
  };

  /** Apply a saved lead edit to the open chat and the list. */
  const patchActiveLead = (patch: LeadPatch) => {
    setActiveConv((prev) =>
      prev?.lead ? { ...prev, lead: { ...prev.lead, ...patch } as typeof prev.lead } : prev,
    );
    setConversationsList((prev) =>
      prev.map((c) =>
        c.id === activeConvRef.current?.id && c.lead
          ? { ...c, lead: { ...c.lead, ...patch } as typeof c.lead }
          : c,
      ),
    );
  };

  const patchActiveLabels = (labels: string[]) => {
    setActiveConv((prev) => (prev ? { ...prev, labels } : prev));
    setConversationsList((prev) =>
      prev.map((c) => (c.id === activeConvRef.current?.id ? { ...c, labels } : c)),
    );
  };

  const handleAssign = async (userId: string | null) => {
    if (!activeConv) return;
    try {
      await api.put(`/inbox/conversations/${activeConv.id}/assign`, {
        assignedUserId: userId || undefined,
      });
      // Conversation list is updated by Socket.IO event handler
    } catch (err) {
      console.error('Failed to assign conversation:', err);
    }
  };

  // Status updates
  const handleStatusChange = async (status: 'open' | 'snoozed' | 'closed') => {
    if (!activeConv) return;
    try {
      await api.put(`/inbox/conversations/${activeConv.id}/status`, { status });
    } catch (err) {
      console.error('Failed to update status:', err);
    }
  };

  // Delete conversation quick action
  const handleDeleteConversation = async () => {
    if (!activeConv) return;
    if (!(await askConfirm(t('webWork.inbox.confirmDeleteConv'), { danger: true }))) return;
    
    setDeletingConv(true);
    try {
      await api.delete(`/inbox/conversations/${activeConv.id}`);
      
      // Locally remove from list and clear active selection
      setConversationsList((prev) => prev.filter((c) => c.id !== activeConv.id));
      setActiveConv(null);
      setMessagesList([]);
    } catch (err) {
      console.error('Failed to delete conversation:', err);
    } finally {
      setDeletingConv(false);
    }
  };

  const handleDeleteRecording = async (noteId: string) => {
    if (
      !(await askConfirm(t('webWork.inbox.confirmRemoveRecording'), { danger: true }))
    ) {
      return;
    }
    setDeletingRecordingId(noteId);
    try {
      await api.delete(`/inbox/call-recordings/${noteId}`);
      setMessagesList((prev) => prev.filter((m) => m.id !== noteId));
      notifications.show({
        color: 'primary',
        message: t('webWork.inbox.recordingRemoved'),
      });
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('webWork.inbox.recordingDeleteFailed'),
        message: err?.message || t('app.tryAgain'),
      });
    } finally {
      setDeletingRecordingId(null);
    }
  };

  const buildConversationCopyText = (includeDiagnostics: boolean): string => {
    if (!activeConv) return '';
    const displayPhone =
      getConversationDisplayPhone(activeConv) || 'No phone yet';
    const header = [
      `Conversation: ${activeConv.lead?.name || displayPhone}`,
      `Phone: ${displayPhone}`,
      `Channel: ${activeConv.channelName || activeConv.channel || 'whatsapp'}`,
      `Status: ${activeConv.status}`,
      `AI: ${activeConv.aiStatus || 'active'}`,
      `Copied: ${new Date().toLocaleString()}`,
      messagesHasMore
        ? '(Note: older messages may still be unloaded — only currently loaded messages are included.)'
        : null,
      '---',
    ]
      .filter(Boolean)
      .join('\n');

    const body = messagesList
      .filter((m) => !m.isInternal)
      .map((m) => {
        const time = formatMessageDateTime(m.createdAt);
        const sender = copySenderLabel(m);
        const text = messageDisplayText(m.content);
        let block = `[${time}] ${sender}: ${text}`;
        if (includeDiagnostics) {
          block += formatDecisionTraceBlock(m.metadata?.decisionTrace);
        }
        return block;
      })
      .join('\n\n');

    if (!body) return '';

    if (!includeDiagnostics) {
      return `${header}\n${body}`;
    }

    return `${header}\n${body}${formatLeadDiagnosticsBlock(activeConv.lead)}`;
  };

  const handleCopyConversation = async (includeDiagnostics: boolean) => {
    const text = buildConversationCopyText(includeDiagnostics);
    if (!text) {
      notifications.show({
        title: t('webWork.inbox.copyEmpty'),
        message: loadingMsgs ? t('webWork.inbox.messagesStillLoading') : t('webWork.inbox.noMessagesToCopy'),
        color: 'neutral',
      });
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      const loadedCount = messagesList.filter((m) => !m.isInternal).length;
      notifications.show({
        title: t('app.copied'),
        message: messagesHasMore
          ? includeDiagnostics
            ? t('webWork.inbox.copiedLoadedWithTraces', { n: loadedCount })
            : t('webWork.inbox.copiedLoaded', { n: loadedCount })
          : includeDiagnostics
            ? t('webWork.inbox.copiedConvWithTraces')
            : t('webWork.inbox.copiedConv'),
        color: 'primary',
      });
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        notifications.show({
          title: t('app.copied'),
          message: includeDiagnostics
            ? t('webWork.inbox.copiedConvWithTraces')
            : t('webWork.inbox.copiedConv'),
          color: 'primary',
        });
      } catch {
        notifications.show({
          title: t('webWork.inbox.copyFailed'),
          message: t('webWork.inbox.clipboardFailed'),
          color: 'danger',
        });
      }
    }
  };

  const handleToggleAi = async () => {
    if (!activeConv) return;
    try {
      if (activeConv.aiStatus === 'active' || !activeConv.aiStatus) {
        await api.post(`/inbox/conversations/${activeConv.id}/pause-ai`);
      } else if (
        activeConv.escalationCategory === 'llm' ||
        activeConv.humanDiagnosis?.category === 'llm' ||
        activeConv.aiStatus === 'paused_by_human'
      ) {
        setGuideHint('');
        setGuideModalOpen(true);
        return;
      } else {
        setResumeLoading(true);
        await api.post(`/inbox/conversations/${activeConv.id}/resume-ai`, {});
      }
      fetchConversations(true);
    } catch (err: any) {
      console.error('Failed to toggle AI:', err);
      if (err?.response?.data?.resumeBlocked) {
        fetchConversations(true);
      }
    } finally {
      setResumeLoading(false);
    }
  };

  const handleResumeWithHint = async () => {
    if (!activeConv) return;
    setResumeLoading(true);
    try {
      await api.post(`/inbox/conversations/${activeConv.id}/resume-ai`, {
        hint: guideHint || undefined,
      });
      setGuideModalOpen(false);
      setGuideHint('');
      fetchConversations(true);
    } catch (err) {
      console.error('Failed to resume with hint:', err);
    } finally {
      setResumeLoading(false);
    }
  };


  // Create Lead quick action
  const handleCreateLead = async () => {
    if (!activeConv) return;
    setCreatingLead(true);
    try {
      const displayPhone = getConversationDisplayPhone(activeConv);
      const response = await api.post<any>('/leads', {
        name: `Lead for ${displayPhone || activeConv.customerPhone}`,
        phone: displayPhone || undefined,
        stageId: leadStages.length > 0 ? leadStages[0].id : undefined,
        priority: 'medium',
        value: 0,
        conversationId: activeConv.id,
      });
      
      // Update local state by forcing a refresh
      fetchConversations(true);
      if (activeConv) {
        setActiveConv(prev => prev ? {
          ...prev,
          lead: {
            id: response.id,
            name: response.name,
            email: response.email,
            phone: response.phone,
            company: response.company,
            stageId: response.stageId,
            priority: response.priority,
            tags: response.tags || [],
            leadFields: response.leadFields,
          }
        } : null);
      }
    } catch (err) {
      console.error('Failed to create lead:', err);
    } finally {
      setCreatingLead(false);
    }
  };


  const statusTabs: { value: string; label: string; count?: number; color: string }[] = [
    { value: 'new_assigned', label: t('webWork.inbox.tabNew'), count: inboxFacets?.newAssigned, color: 'primary' },
    { value: 'open', label: t('webWork.inbox.tabOpen'), count: inboxFacets?.byStatus?.open, color: 'primary' },
    { value: 'snoozed', label: t('webWork.inbox.tabSnoozed'), count: inboxFacets?.byStatus?.snoozed, color: 'caution' },
    { value: 'closed', label: t('webWork.inbox.tabClosed'), count: inboxFacets?.byStatus?.closed, color: 'neutral' },
  ];

  return (
    <Stack gap="md" style={{ height: isMobile ? 'var(--vq-fill-h, calc(100dvh - 60px))' : 'var(--vq-fill-h, calc(100vh - 120px))', minHeight: 0, minWidth: 0 }}>
      <MarkCustomerValueModal
        leadId={wonPrompt?.leadId ?? null}
        opened={!!wonPrompt}
        onClose={() => setWonPrompt(null)}
        onDone={() => {
          const p = wonPrompt;
          setWonPrompt(null);
          if (p) void applyStageChange(p.stageId);
        }}
      />
      <div ref={inboxShellRef} className={isMobile ? undefined : 'inbox-shell'} style={{ display: 'flex', flex: 1, minHeight: 0, minWidth: 0 }}>
        {/* Pane 1: Conversations List */}
        {(!isMobile || !activeConv) && (
          <div className="inbox-pane inbox-pane-list" style={{ width: isMobile ? '100%' : 320, minWidth: isMobile ? 0 : 300 }}>
            <Stack gap={8} px="sm" pt="sm" pb={8} style={{ flexShrink: 0 }}>
              <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                <Group gap={8} align="baseline" wrap="nowrap" style={{ minWidth: 0 }}>
                  <Text fw={700} size="lg" style={{ letterSpacing: '-0.3px' }}>
                    {t('webWork.inbox.title')}
                  </Text>
                  <Text size="xs" c="dimmed" truncate>
                    {loadingConvs ? t('app.loading') : totalConversations.toLocaleString()}
                  </Text>
                </Group>
                <Button
                  variant="subtle"
                  color="primary"
                  size="compact-xs"
                  onClick={() => router.push('/dashboard/tasks')}
                >
                  {t('webWork.inbox.myWork')}
                </Button>
              </Group>

              <Group wrap="nowrap" gap={6}>
                <TextInput
                  placeholder={t('webWork.inbox.searchPlaceholder')}
                  leftSection={<IconSearch size={14} />}
                  rightSection={
                    loadingConvs && searchQuery.trim() ? <Loader color="primary" size={12} /> : undefined
                  }
                  size="xs"
                  radius="md"
                  style={{ flex: 1, minWidth: 0 }}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.currentTarget.value)}
                />
                <Tooltip label={t('app.filters')} withArrow>
                  <Indicator
                    inline
                    label={activeInboxFilterCount}
                    size={15}
                    disabled={activeInboxFilterCount === 0}
                    color="primary"
                  >
                    <ActionIcon
                      variant={activeInboxFilterCount > 0 ? 'filled' : 'default'}
                      color="primary"
                      size={30}
                      radius="md"
                      aria-label={t('webWork.inbox.openFilters')}
                      onClick={() => setFiltersModalOpen(true)}
                    >
                      <IconFilter size={15} />
                    </ActionIcon>
                  </Indicator>
                </Tooltip>
              </Group>

              {/* Status tabs */}
              <div className="inbox-status-tabs" role="tablist">
                {statusTabs.map((tab) => {
                  const active = statusFilter === tab.value;
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={active ? 'is-active' : undefined}
                      onClick={() => setStatusFilter(tab.value)}
                    >
                      {tab.label}
                      {tab.count !== undefined && tab.count > 0 && (
                        <span className="inbox-status-count">{tab.count > 99 ? '99+' : tab.count}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {campaignIdFilter && (
                <Alert
                  color="primary"
                  variant="light"
                  py={6}
                  withCloseButton
                  onClose={() => router.push('/dashboard/inbox')}
                  title={
                    followupOutcomeFilter === 'failed'
                      ? t('webWork.inbox.campaignFailedTitle')
                      : followupOutcomeFilter === 'sent'
                        ? t('webWork.inbox.campaignSentTitle')
                        : t('webWork.inbox.campaignTitle')
                  }
                >
                  <Text size="xs">
                    {(() => {
                      const campaign = campaignNameFilter
                        ? `“${campaignNameFilter}”`
                        : t('webWork.inbox.thisCampaign');
                      if (followupOutcomeFilter === 'failed') {
                        return t('webWork.inbox.campaignShowingFailed', { campaign });
                      }
                      if (followupOutcomeFilter === 'sent') {
                        return t('webWork.inbox.campaignShowingSent', { campaign });
                      }
                      return t('webWork.inbox.campaignShowing', { campaign });
                    })()}
                  </Text>
                </Alert>
              )}

              <InboxFilterChips
                chips={getInboxFilterChips(inboxFilterValues, {
                  showAssignee: !isAgent,
                  teamMembers,
                  whatsappInstances: whatsappInstancesList,
                  instagramInstances: instagramInstancesList,
                  messengerInstances: messengerInstancesList,
                  nurtureSegments,
                  leadStages,
                  leadSources,
                  cities: inboxFacets?.byCity,
                  filledForms: inboxFacets?.byFilledForm,
                  t,
                  locale,
                })}
                onClearOne={clearOneInboxFilter}
                onClearAll={() => applyInboxFilters(DEFAULT_INBOX_FILTERS)}
              />
            </Stack>

            {/* Conversations list container */}
            <ScrollArea style={{ flex: 1, minHeight: 0, borderTop: '1px solid var(--color-border-default)' }} scrollbarSize={6}>
              {loadingConvs ? (
                <Stack gap={14} py="sm" px="sm">
                  {Array.from({ length: 9 }).map((_, i) => (
                    <Group key={i} gap="sm" wrap="nowrap">
                      <Skeleton height={38} width={38} radius="xl" />
                      <Stack gap={6} style={{ flex: 1 }}>
                        <Group justify="space-between">
                          <Skeleton height={10} width="50%" radius="sm" />
                          <Skeleton height={8} width={30} radius="sm" />
                        </Group>
                        <Skeleton height={8} width="85%" radius="sm" />
                      </Stack>
                    </Group>
                  ))}
                </Stack>
              ) : (() => {
                if (conversationsList.length === 0) {
                  return (
                    <Stack align="center" justify="center" py={48} gap="sm" px="md">
                      <ThemeIcon size={44} radius="xl" variant="light" color="neutral">
                        <IconMessage size={20} />
                      </ThemeIcon>
                      <Text size="sm" fw={600}>
                        {t('webWork.inbox.noConversations')}
                      </Text>
                      <Text size="xs" c="dimmed" ta="center">
                        {searchQuery.trim() || activeInboxFilterCount
                          ? t('webWork.inbox.tryDifferentSearch')
                          : statusFilter === 'new_assigned'
                            ? t('webWork.inbox.newAssignedEmpty')
                            : t('webWork.inbox.newChatsAppear')}
                      </Text>
                      {activeInboxFilterCount > 0 && (
                        <Button
                          variant="subtle"
                          size="xs"
                          color="neutral"
                          leftSection={<IconRefresh size={12} />}
                          onClick={() => applyInboxFilters(DEFAULT_INBOX_FILTERS)}
                        >
                          {t('webWork.inbox.clearFilters')}
                        </Button>
                      )}
                    </Stack>
                  );
                }

                return (
                  <div>
                    {conversationsList.map((conv) => {
                      const isSelected = activeConv?.id === conv.id;
                      const latestMsg = conv.lastMessage;
                      const displayName = conversationContactName(conv);
                      const cardPhone = cardShows('phone') ? getConversationDisplayPhone(conv) : null;
                      const initials = conversationInitials(conv);
                      const chatInaccessible =
                        isAgent && conv.assignedUserId !== userProfile?.id;
                      const unread = conv.unreadCount > 0;
                      const channelColor = sourceChannelColor(conv.channel);
                      const draft = inboxDrafts[conv.id];
                      const buyingScore = Number((conv.lead as any)?.aiMemory?.buying_signals);
                      const pauseCat =
                        conv.aiStatus && conv.aiStatus !== 'active'
                          ? conv.escalationCategory || conv.humanDiagnosis?.category || 'stall'
                          : null;
                      const fromUs =
                        latestMsg && !latestMsg.isInternal && (latestMsg.senderType === 'user' || latestMsg.senderType === 'ai');
                      const preview = latestMsg
                        ? messagePreviewText(latestMsg.content, latestMsg.mediaType)
                        : '';
                      const rowClass = [
                        'inbox-conv-row',
                        isSelected ? 'is-selected' : '',
                        unread ? 'is-unread' : '',
                        conv.aiStatus === 'paused_by_system' ? 'is-attention' : '',
                        conv.aiStatus === 'paused_by_human' ? 'is-paused' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');
                      const channelTip = [
                        conv.channelName
                          ? `${channelPrefix(conv.channel)}: ${conv.channelName}`
                          : channelPrefix(conv.channel),
                        conv.assigneeName
                          ? t('webWork.inbox.assignedShort', { name: conv.assigneeName })
                          : t('webWork.inbox.unassigned'),
                        conv.lead?.segment?.label,
                        conv.labels.length ? conv.labels.join(', ') : null,
                      ]
                        .filter(Boolean)
                        .join(' · ');

                      return (
                        <div
                          key={conv.id}
                          className={rowClass}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            // eslint-disable-next-line react-hooks/refs -- key handler; not render-time ref read
                            if (e.key === 'Enter') void selectConversation(conv);
                          }}
                          onClick={() => {
                            // Event handler only — ref-backed scroll helpers run on click.
                            void selectConversation(conv);
                          }}
                        >
                          <Tooltip label={channelTip} openDelay={600} withArrow position="right" multiline maw={260}>
                            <Indicator
                              position="bottom-end"
                              size={10}
                              offset={4}
                              color={channelColor}
                              withBorder
                            >
                              <Avatar
                                radius="xl"
                                size={38}
                                color={avatarColorFromName(displayName)}
                                variant="light"
                              >
                                {initials}
                              </Avatar>
                            </Indicator>
                          </Tooltip>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <Group justify="space-between" wrap="nowrap" gap={6}>
                              <Text size="sm" fw={unread ? 700 : 600} truncate style={{ flex: 1, minWidth: 0 }}>
                                {displayName}
                              </Text>
                              {cardShows('priority') && <InboxPriorityDot priority={conv.lead?.priority} t={t} />}
                              <Text
                                size="11px"
                                c={unread ? 'primary' : 'dimmed'}
                                fw={unread ? 600 : 400}
                                style={{ flexShrink: 0 }}
                              >
                                {conv.lastMessageAt ? formatMessageTime(conv.lastMessageAt) : ''}
                              </Text>
                            </Group>
                            {cardPhone && cardPhone !== displayName && (
                              <Text size="11px" c="dimmed" truncate>
                                {cardPhone}
                              </Text>
                            )}
                            {(() => {
                              // Same parts as the app's card (Team → member → Inbox card), on ONE line:
                              // what needs action first (late reply / task / follow-up), then stage and
                              // lead type, the rest behind "+N" with a tooltip.
                              const chips: InboxCardChip[] = chatInaccessible
                                ? []
                                : inboxCardWorkChips({
                                    t,
                                    locale,
                                    hasLead: !!conv.lead?.id,
                                    task: conv.latestTask,
                                    followup: conv.nextFollowup,
                                    lastMessage: latestMsg,
                                    callCounts: conv.callCounts,
                                    assigneeName: isAgent ? null : conv.assigneeName,
                                    show: cardShows,
                                  });
                              const stage = cardShows('stage') ? conv.lead?.stage?.trim() : '';
                              const segment = cardShows('leadType') ? conv.lead?.segment?.label?.trim() : '';
                              const channel = cardShows('channel') ? conv.channelName?.trim() : '';
                              const source = cardShows('source') ? cardLeadSource(conv) : null;
                              const visits = cardShows('visits') ? (conv.visitCount ?? 0) : 0;
                              if (stage) chips.push({ key: 'stage', label: `⚑ ${stage}`, rank: 10 });
                              if (segment) chips.push({ key: 'segment', label: segment, color: 'primary', rank: 20 });
                              if (cardRoles.length > 0) {
                                leadRoleChipItems(conv.lead?.fieldRoles, cardRoles).forEach((r, i) =>
                                  chips.push({ key: `role-${r.role}`, label: r.label, tooltip: r.title, rank: 55 + i / 10 }),
                                );
                              }
                              if (channel) chips.push({ key: 'channel', label: `${channelPrefix(conv.channel)}: ${channel}`, rank: 70 });
                              if (source) chips.push({ key: 'source', label: source, color: 'info', rank: 72 });
                              if (visits > 0) {
                                chips.push({
                                  key: 'visits',
                                  label: visits === 1 ? t('mobileInbox.oneVisit') : t('mobileInbox.visitCount', { count: visits }),
                                  rank: 74,
                                });
                              }
                              if (cardShows('tags')) {
                                conv.labels.forEach((label, i) =>
                                  chips.push({ key: `label-${label}`, label, color: 'primary', rank: 80 + i / 100 }),
                                );
                              }
                              return <InboxCardChips chips={chips} />;
                            })()}
                            <Group justify="space-between" wrap="nowrap" gap={6} mt={2}>
                              <Text
                                size="xs"
                                c={chatInaccessible ? 'warning' : draft ? 'primary' : unread ? undefined : 'dimmed'}
                                fw={unread && !chatInaccessible ? 500 : 400}
                                truncate
                                style={{ flex: 1, minWidth: 0, fontStyle: draft && !chatInaccessible ? 'italic' : undefined }}
                              >
                                {chatInaccessible ? (
                                  <>
                                    {conv.assigneeName
                                      ? t('webWork.inbox.assignedToShort', { name: conv.assigneeName })
                                      : t('webWork.inbox.assignedToOtherShort')}
                                  </>
                                ) : draft ? (
                                  <>{t('webWork.inbox.draftPrefix', { text: draftPreview(draft) })}</>
                                ) : !cardShows('lastMessage') ? null : latestMsg ? (
                                  latestMsg.isInternal ? (
                                    <Text span c="warning" inherit fw={600}>
                                      {t('webWork.inbox.notePrefix', { text: preview })}
                                    </Text>
                                  ) : (
                                    <>
                                      {fromUs && (
                                        <Text span c="dimmed" inherit>
                                          {latestMsg.senderType === 'ai' ? 'AI: ' : t('webWork.inbox.youPrefix')}
                                        </Text>
                                      )}
                                      {preview || '…'}
                                    </>
                                  )
                                ) : (
                                  t('webWork.inbox.noMessagesYet')
                                )}
                              </Text>
                              {pauseCat && (
                                <Tooltip label={conv.humanDiagnosis?.detail || conv.aiPauseReason || t('webWork.inbox.aiPaused')} withArrow>
                                  <Badge
                                    size="xs"
                                    radius="sm"
                                    variant="light"
                                    color={ESCALATION_CATEGORY_COLORS[pauseCat]}
                                    style={{ flexShrink: 0, textTransform: 'none' }}
                                  >
                                    {ESCALATION_CATEGORY_LABELS[pauseCat]}
                                  </Badge>
                                </Tooltip>
                              )}
                              {!pauseCat && buyingScore >= 30 && <BuyingSignalBadge score={buyingScore} />}
                              {unread && (
                                <Badge color="primary" variant="filled" size="sm" circle style={{ flexShrink: 0 }}>
                                  {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                                </Badge>
                              )}
                            </Group>

                          </div>
                        </div>
                      );
                    })}

                    {/* Intersection Observer Target */}
                    {hasMore && (
                      <div ref={observerRef} style={{ height: '32px', display: 'flex', justifyContent: 'center', alignItems: 'center', margin: '8px 0' }}>
                        <Loader color="primary" size="xs" />
                      </div>
                    )}
                  </div>
                );
              })()}
            </ScrollArea>
        </div>
        )}

        {/* Pane 2: Message Thread & Input (Flex: 1) */}
        {(!isMobile || activeConv) && (
          <div ref={chatPaneRef} className="inbox-pane inbox-pane-chat" style={{ flex: 1, minWidth: 0 }}>
            {activeConv ? (
              <>
                {/* Chat header — one row: who, then the actions */}
                {(() => {
                  const aiOn = activeConv.aiStatus === 'active' || !activeConv.aiStatus;
                  const narrow = detailsAsDrawer;
                  const tight = narrow || (chatPaneWidth > 0 && chatPaneWidth < 860);
                  return (
                    <Group
                      gap="sm"
                      wrap="nowrap"
                      px={narrow ? 'xs' : 'md'}
                      py={8}
                      style={{ borderBottom: '1px solid var(--color-border-default)', minHeight: 56, flexShrink: 0 }}
                    >
                      {isMobile && (
                        <ActionIcon variant="subtle" color="neutral" onClick={() => setActiveConv(null)} size="md" aria-label={t('app.back')}>
                          <IconArrowLeft size={20} />
                        </ActionIcon>
                      )}
                      <Indicator
                        position="bottom-end"
                        size={10}
                        offset={4}
                        color={sourceChannelColor(activeConv.channel)}
                        withBorder
                      >
                        <Avatar
                          radius="xl"
                          size={36}
                          color={avatarColorFromName(conversationContactName(activeConv))}
                          variant="light"
                        >
                          {conversationInitials(activeConv)}
                        </Avatar>
                      </Indicator>
                      <div
                        style={{ minWidth: 0, flex: 1, cursor: narrow ? 'pointer' : undefined }}
                        onClick={narrow ? () => setProfileDrawerOpen(true) : undefined}
                      >
                        <Group gap={6} wrap="nowrap">
                          <Text fw={700} size="sm" truncate style={{ minWidth: 0 }}>
                            {conversationContactName(activeConv)}
                          </Text>
                          {activeConv.lead?.stage && !narrow && !(tight && desktopProfileVisible) && (
                            <Badge size="xs" variant="light" color="primary" radius="sm" style={{ flexShrink: 0, textTransform: 'none' }}>
                              {activeConv.lead.stage}
                            </Badge>
                          )}
                          {(activeConv.lead?.dealSequence || 1) > 1 && !narrow && (
                            <Badge size="xs" variant="light" color="primary" radius="sm" style={{ flexShrink: 0, textTransform: 'none' }}>
                              {t('webWork.inbox.dealNumber', { n: activeConv.lead?.dealSequence })}
                            </Badge>
                          )}
                        </Group>
                        <Text size="xs" c="dimmed" truncate>
                          {getConversationDisplayPhone(activeConv) || t('webWork.inbox.noPhoneYet')}
                          {activeConv.channelName ? ` · ${channelPrefix(activeConv.channel)}: ${activeConv.channelName}` : ''}
                          {tight ? ` · ${activeConv.assigneeName || t('webWork.inbox.unassigned')}` : ''}
                        </Text>
                      </div>

                      <Tooltip
                        withArrow
                        label={
                          aiOn
                            ? t('webWork.inbox.aiOnTip')
                            : t('webWork.inbox.aiPausedTip')
                        }
                      >
                        <Button
                          size="xs"
                          radius="xl"
                          variant="light"
                          color={aiOn ? 'primary' : 'caution'}
                          onClick={handleToggleAi}
                          loading={resumeLoading}
                          leftSection={<IconRobot size={14} />}
                          px={tight ? 10 : undefined}
                          style={{ flexShrink: 0 }}
                        >
                          {tight
                            ? aiOn ? t('webWork.inbox.aiOn') : t('webWork.inbox.resume')
                            : aiOn
                              ? t('webWork.inbox.aiOn')
                              : activeConv.escalationCategory === 'llm' || activeConv.humanDiagnosis?.category === 'llm'
                                ? t('webWork.inbox.guideAndResume')
                                : t('webWork.inbox.aiPausedResume')}
                        </Button>
                      </Tooltip>

                      {companionLeadId ? (
                        <Tooltip label={t('webAgent.pane.askAi')} withArrow>
                          <ActionIcon
                            variant={paneTab === 'ai' && (narrow ? profileDrawerOpen : desktopProfileVisible) ? 'light' : 'subtle'}
                            color="primary"
                            size="md"
                            aria-label={t('webAgent.pane.askAi')}
                            onClick={showAiTab}
                            data-testid="inbox-ask-ai"
                          >
                            <IconSparkles size={18} />
                          </ActionIcon>
                        </Tooltip>
                      ) : (
                        <AskAgentButton leadId={activeConv.lead?.id} compact />
                      )}

                      <Tooltip
                        label={
                          narrow
                            ? t('webWork.inbox.customerProfile')
                            : desktopProfileVisible
                              ? t('webWork.inbox.hideDetails')
                              : t('webWork.inbox.showDetails')
                        }
                        withArrow
                      >
                        <ActionIcon
                          variant={!narrow && desktopProfileVisible ? 'light' : 'subtle'}
                          color={!narrow && desktopProfileVisible ? 'primary' : 'neutral'}
                          size="md"
                          aria-label={t('webWork.inbox.toggleDetails')}
                          onClick={() => {
                            if (agentFlags.on && paneTab === 'ai') {
                              setPaneTab('details');
                              if (narrow) setProfileDrawerOpen(true);
                              else setDesktopProfileVisible(true);
                              return;
                            }
                            if (narrow) setProfileDrawerOpen(true);
                            else setDesktopProfileVisible((v) => !v);
                          }}
                        >
                          <IconLayoutSidebarRight size={18} />
                        </ActionIcon>
                      </Tooltip>

                    </Group>
                  );
                })()}
                <ActionButtonsBar place="chat" ctx={{ conversationId: activeConv.id }} size="xs" px="md" py={6} />

                {/* AI paused — one slim strip; details on demand */}
                {(activeConv.aiStatus === 'paused_by_system' || activeConv.aiStatus === 'paused_by_human') && (() => {
                  const diagnosis = activeConv.humanDiagnosis;
                  const category = diagnosis?.category || activeConv.escalationCategory || (activeConv.aiStatus === 'paused_by_human' ? 'manual' : 'stall');
                  const color = ESCALATION_CATEGORY_COLORS[category] || 'danger';
                  const isSoftAutoPause = !!activeConv.aiAutoResumeAt && activeConv.aiStatus === 'paused_by_human';
                  const resumeAtLabel = activeConv.aiAutoResumeAt
                    ? new Date(activeConv.aiAutoResumeAt).toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : null;
                  const title = isSoftAutoPause
                    ? t('webWork.inbox.aiPausedBackAt', { time: resumeAtLabel })
                    : diagnosis?.title ||
                      (activeConv.aiStatus === 'paused_by_human'
                        ? t('webWork.inbox.aiPausedManually')
                        : t('webWork.inbox.aiPaused'));
                  const detail = isSoftAutoPause
                    ? (activeConv.aiPauseReason ||
                        t('webWork.inbox.softPauseDetail', { time: resumeAtLabel }))
                    : diagnosis?.detail || activeConv.aiPauseReason || t('webWork.inbox.reviewConv');
                  // Stored as "minimized" historically; here true = details hidden (the default).
                  const showDetail = alertMinimizedConvs[activeConv.id] === false;

                  return (
                    <div
                      style={{
                        flexShrink: 0,
                        padding: '6px 16px',
                        background: `var(--mantine-color-${color}-light)`,
                        borderBottom: '1px solid var(--color-border-default)',
                      }}
                    >
                      <Group gap={8} wrap="nowrap">
                        <IconAlertCircle size={15} color={`var(--mantine-color-${color}-filled)`} style={{ flexShrink: 0 }} />
                        <Text size="xs" fw={600} truncate style={{ flex: 1, minWidth: 0 }}>
                          {ESCALATION_CATEGORY_LABELS[category]} · {title}
                        </Text>
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          color="neutral"
                          onClick={() => setAlertMinimizedConvs((p) => ({ ...p, [activeConv.id]: showDetail }))}
                        >
                          {showDetail ? t('webWork.inbox.hide') : t('webWork.inbox.why')}
                        </Button>
                        {(category === 'stall' || category === 'max_retries') && (
                          <Button size="compact-xs" variant="light" color="warning" onClick={() => router.push('/dashboard/escalations')}>
                            {t('webWork.inbox.escalations')}
                          </Button>
                        )}
                        {(category === 'llm' || category === 'manual') && (
                          <Button size="compact-xs" variant="light" color="info" onClick={() => { setGuideHint(''); setGuideModalOpen(true); }}>
                            {t('webWork.inbox.guideAi')}
                          </Button>
                        )}
                      </Group>
                      {showDetail && (
                        <Text size="xs" c="dimmed" mt={4} pl={23}>
                          {detail}
                        </Text>
                      )}
                    </div>
                  );
                })()}

                {/* Chat Messages scroll area */}
                <ScrollArea
                  viewportRef={viewportRef}
                  style={{ flex: 1, padding: isMobile ? '10px' : '14px 20px', minHeight: 0, background: 'var(--color-bg-subtle)' }}
                  scrollbarSize={6}
                >
                  {loadingMsgs ? (
                    <Stack align="center" justify="center" gap="xs" style={{ height: '100%' }}>
                      <Loader color="primary" size="sm" />
                      <Text size="xs" c="dimmed">
                        {t('webWork.inbox.loadingMessages')}
                      </Text>
                    </Stack>
                  ) : (
                    <Stack gap={4} ref={messagesStackRef} style={{ paddingBottom: 12, maxWidth: 920, margin: '0 auto', width: '100%' }}>
                      {(messagesHasMore || loadingOlderMsgs) && (
                        <div
                          ref={messagesTopRef}
                          style={{
                            display: 'flex',
                            justifyContent: 'center',
                            padding: '8px 0',
                            minHeight: 24,
                          }}
                        >
                          {loadingOlderMsgs ? (
                            <Loader size="xs" color="primary" />
                          ) : (
                            <Text size="xs" c="dimmed">
                              {t('webWork.inbox.scrollUpOlder')}
                            </Text>
                          )}
                        </div>
                      )}
                      {messagesList.length === 0 && (
                        <Stack align="center" py="xl" gap="xs">
                          <ThemeIcon size={40} radius="xl" variant="light" color="neutral">
                            <IconMessage size={18} />
                          </ThemeIcon>
                          <Text size="sm" fw={600}>
                            {t('webWork.inbox.noMessagesYet')}
                          </Text>
                          <Text size="xs" c="dimmed" ta="center">
                            {t('webWork.inbox.sendReplyToStart')}
                          </Text>
                        </Stack>
                      )}
                      {chatTimeline.map((entry, idx) => {
                        const prevEntry = chatTimeline[idx - 1];
                        const showDateDivider =
                          !prevEntry || !isSameCalendarDay(prevEntry.at, entry.at);
                        if (entry.kind === 'call') {
                          return (
                            <Fragment key={`call:${entry.call.id}`}>
                              {showDateDivider && (
                                <ChatDateDivider date={entry.at} variant="default" />
                              )}
                              <ChatCallLogCard call={entry.call} at={entry.at} />
                            </Fragment>
                          );
                        }
                        const msg = entry.message;
                        const prev =
                          prevEntry?.kind === 'message' ? prevEntry.message : undefined;
                        const instanceLabel = resolveInstanceLabel(msg, whatsappInstancesList);
                        const instanceChannel = msg.instanceChannel || msg.metadata?.channel;

                        if (msg.isInternal) {
                          const callMeta = getCallRecordingMeta(
                            msg.metadata as Record<string, unknown> | undefined,
                          );
                          const note = formatInternalNoteForDisplay(msg.content, {
                            isCallRecording: callMeta.isCallRecording,
                          });
                          const accent = callMeta.isCallRecording ? 'primary' : 'amber';
                          return (
                            <Fragment key={msg.id}>
                              {showDateDivider && (
                                <ChatDateDivider date={entry.at} variant="default" />
                              )}
                              <Paper
                                p="xs"
                                radius="md"
                                style={{
                                  background: callMeta.isCallRecording
                                    ? 'color-mix(in srgb, var(--mantine-color-primary-6) 10%, transparent)'
                                    : 'color-mix(in srgb, var(--mantine-color-warning-6) 10%, transparent)',
                                  border: callMeta.isCallRecording
                                    ? '1px solid color-mix(in srgb, var(--mantine-color-primary-6) 25%, transparent)'
                                    : '1px solid color-mix(in srgb, var(--mantine-color-warning-6) 25%, transparent)',
                                  alignSelf: 'center',
                                  width: '100%',
                                  maxWidth: 560,
                                  margin: '6px 0',
                                }}
                              >
                                <Group justify="space-between" mb={callMeta.isCallRecording ? 0 : 4}>
                                  <Group gap={6}>
                                    <IconLock
                                      size={12}
                                      color={callMeta.isCallRecording ? 'var(--color-action-primary)' : 'var(--mantine-color-caution-5)'}
                                    />
                                    <Text size="xs" fw={700} c={accent}>
                                      {note.label}
                                    </Text>
                                  </Group>
                                  <Group gap={4}>
                                    {(!isAgent &&
                                      (callMeta.isCallRecording ||
                                        callMeta.mediaUrl ||
                                        callMeta.storageKey)) ? (
                                      <ActionIcon
                                        size="sm"
                                        variant="subtle"
                                        color="danger"
                                        aria-label={t('webWork.inbox.deleteRecording')}
                                        onClick={() => handleDeleteRecording(msg.id)}
                                      >
                                        <IconTrash size={14} />
                                      </ActionIcon>
                                    ) : null}
                                    <Text size="xxs" c="dimmed">
                                      {formatMessageDateTime(messageEventTime(msg).toISOString())}
                                    </Text>
                                  </Group>
                                </Group>
                                {note.body ? (
                                  callMeta.isCallRecording ? (
                                    <ExpandableCallNote
                                      body={note.body}
                                      color="primary.7"
                                    />
                                  ) : (
                                    <Text
                                      size="sm"
                                      c={accent}
                                      style={{ whiteSpace: 'pre-wrap' }}
                                    >
                                      {note.body}
                                    </Text>
                                  )
                                ) : null}
                                {callMeta.isCallRecording &&
                                (callMeta.mediaUrl || callMeta.storageKey) ? (
                                  <CallRecordingPlayer
                                    mediaUrl={callMeta.mediaUrl}
                                    storageKey={callMeta.storageKey}
                                    fileName={callMeta.fileName}
                                    compact
                                    deleting={deletingRecordingId === msg.id}
                                    onDelete={
                                      isAgent
                                        ? undefined
                                        : () => handleDeleteRecording(msg.id)
                                    }
                                  />
                                ) : null}
                              </Paper>
                            </Fragment>
                          );
                        }

                        const isCustomer = msg.senderType === 'customer';
                        // Name the sender only when it changes (or a new day / note breaks the run).
                        const prevVisible = prev && !prev.isInternal ? prev : null;
                        const prevInstance = prevVisible ? resolveInstanceLabel(prevVisible, whatsappInstancesList) : null;
                        const senderChanged =
                          showDateDivider ||
                          !prevVisible ||
                          prevVisible.senderType !== msg.senderType ||
                          (!isCustomer && prevInstance !== instanceLabel);
                        const showSender = senderChanged && !isCustomer;
                        return (
                          <Fragment key={msg.id}>
                            {showDateDivider && (
                              <ChatDateDivider date={msg.createdAt} variant="default" />
                            )}
                            <div
                              data-message-id={msg.id}
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: isCustomer ? 'flex-start' : 'flex-end',
                                alignSelf: isCustomer ? 'flex-start' : 'flex-end',
                                maxWidth: isMobile ? '88%' : '72%',
                                marginTop: senderChanged && !showDateDivider ? 8 : 0,
                              }}
                            >
                              {showSender && (
                                <Text size="10px" c="dimmed" mb={2} px={4} fw={500}>
                                  {msg.senderType === 'ai' ? t('webWork.inbox.aiAssistant') : senderLabel(msg.senderType, t)}
                                  {instanceLabel && !instanceLabel.endsWith('…')
                                    ? ` · ${channelPrefix(instanceChannel)}: ${instanceLabel}`
                                    : ''}
                                </Text>
                              )}
                              <ChatMessageBubble
                                msg={msg}
                                variant="dashboard"
                                onMediaLoad={handleMediaLoad}
                                onRetry={handleRetryFailedMessage}
                                retrying={retryingMessageId === msg.id}
                                actions={
                                  isCustomer && activeConv?.lead?.id ? (
                                    <Menu shadow="md" width={220} position="bottom-end" withinPortal>
                                      <Menu.Target>
                                        <ActionIcon
                                          size={22}
                                          variant="transparent"
                                          color="neutral"
                                          aria-label={t('webWork.inbox.messageActions')}
                                          style={{ color: 'var(--color-text-secondary)' }}
                                        >
                                          <IconDotsVertical size={14} />
                                        </ActionIcon>
                                      </Menu.Target>
                                      <Menu.Dropdown>
                                        <Menu.Item
                                          leftSection={<IconClipboardList size={14} />}
                                          onClick={() => {
                                            setEnquiryCreatePrefill(
                                              prefillFromInboxMessage(msg),
                                            );
                                            setProfileDrawerOpen(true);
                                          }}
                                        >
                                          {t('webWork.inbox.createEnquiryFromMessage')}
                                        </Menu.Item>
                                        {companionLeadId ? (
                                          <>
                                            <Menu.Divider />
                                            <Menu.Item
                                              leftSection={<IconSparkles size={14} />}
                                              onClick={() => openCompanion({ intent: 'reply', messageId: msg.id, selection: msg.content })}
                                            >
                                              {t('webCompanion.bubble.reply')}
                                            </Menu.Item>
                                            <Menu.Item onClick={() => openCompanion({ intent: 'objection', messageId: msg.id, selection: msg.content })}>
                                              {t('webCompanion.bubble.objection')}
                                            </Menu.Item>
                                            <Menu.Item onClick={() => openCompanion({ intent: 'price', messageId: msg.id, selection: msg.content })}>
                                              {t('webCompanion.bubble.quote')}
                                            </Menu.Item>
                                            <Menu.Item onClick={() => setProductPickerOpen(true)}>
                                              {t('webCompanion.bubble.products')}
                                            </Menu.Item>
                                            <Menu.Item onClick={() => openCompanion({ messageId: msg.id, selection: msg.content })}>
                                              {t('webCompanion.bubble.ask')}
                                            </Menu.Item>
                                          </>
                                        ) : null}
                                      </Menu.Dropdown>
                                    </Menu>
                                  ) : undefined
                                }
                              />
                              {!isCustomer && searchFeedback.byMessage.get(msg.id) ? (
                                <SearchFeedbackBar item={searchFeedback.byMessage.get(msg.id)!} compact={isMobile} />
                              ) : null}
                              {/* Team-only: vendors who may supply what this customer photo shows (Vendors page needed; server strips it otherwise). */}
                              {isCustomer && canNav('vendors') && msg.metadata?.photoMatch &&
                              ((msg.metadata.photoMatch.vendorMatchCount ?? 0) > 0 || msg.metadata.photoMatch.vendorMatches?.length) ? (
                                <VendorPhotoMatchPanel messageId={msg.id} photoMatch={msg.metadata.photoMatch} />
                              ) : null}
                              {/* Team-only: the vendor behind a vendor product we sent (vendor trading). */}
                              {!isCustomer && canNav('vendors') && Array.isArray(msg.metadata?.vendorSources) && msg.metadata.vendorSources.length ? (
                                <VendorSourcePanel sources={msg.metadata.vendorSources} />
                              ) : null}
                            </div>
                          </Fragment>
                        );
                      })}

                      <div ref={messagesEndRef} style={{ height: 1, flexShrink: 0 }} />

                      {/* Typing indicator */}
                      {typingUser && (
                        <div style={{ display: 'flex', alignSelf: 'flex-start', gap: 6 }}>
                          <Loader size="xs" type="dots" color="neutral" />
                          <Text size="xs" c="dimmed">
                            {t('webWork.inbox.isTyping', { name: typingUser.userName })}
                          </Text>
                        </div>
                      )}
                    </Stack>
                  )}
                </ScrollArea>


                {/* Composer */}
                <div
                  style={{
                    flexShrink: 0,
                    padding: isMobile ? '8px' : '10px 16px 12px',
                    borderTop: '1px solid var(--color-border-default)',
                    background: 'var(--color-bg-card)',
                  }}
                >
                  <Stack gap={6}>
                    {doubletickWindowClosed && (
                      <Alert color="caution" variant="light" py={4} radius="md">
                        <Group justify="space-between" gap="xs" wrap="nowrap" align="center">
                          <Text size="xs" style={{ flex: 1, minWidth: 0 }}>
                            {t('webWork.inbox.doubletickWindowClosed')}
                          </Text>
                          <Button
                            size="compact-xs"
                            variant="light"
                            style={{ flexShrink: 0 }}
                            onClick={() => setTemplatePickerOpen(true)}
                          >
                            {t('webWork.inbox.sendTemplate')}
                          </Button>
                        </Group>
                      </Alert>
                    )}
                    {activeConv?.metaWindowClosed && (
                      <Alert color="caution" variant="light" py={4} radius="md">
                        <Text size="xs">
                          {activeConv.whatsappReachablePhone
                            ? t('webWork.inbox.metaWindowClosedSendWa', {
                                channel: metaChannelLabel(activeConv),
                                phone: formatEvoPhoneForBanner(activeConv.whatsappReachablePhone),
                              })
                            : t('webWork.inbox.metaWindowClosedAddPhone', { channel: metaChannelLabel(activeConv) })}
                        </Text>
                      </Alert>
                    )}
                    {uploadingImage && (
                      <Group gap="xs" wrap="nowrap" px={4}>
                        <Loader size={12} />
                        <Text size="xs" c="dimmed">
                          {uploadPhase === 'uploading' ? t('webWork.inbox.uploadingMedia') : t('webWork.inbox.sendingToWhatsapp')}
                        </Text>
                      </Group>
                    )}
                    {sendError && (
                      <Alert color="danger" variant="light" py={4} radius="md" onClose={() => setSendError(null)} withCloseButton>
                        <Text size="xs">{sendError}</Text>
                      </Alert>
                    )}

                    {/* Mode + channel — one quiet line */}
                    <Group justify="space-between" wrap="nowrap" gap="xs">
                      <SegmentedControl
                        size="xs"
                        radius="xl"
                        value={isInternalNote ? 'note' : 'reply'}
                        onChange={(val) => setIsInternalNote(val === 'note')}
                        data={[
                          { value: 'reply', label: t('webWork.inbox.reply') },
                          { value: 'note', label: t('webWork.inbox.privateNote') },
                        ]}
                      />
                      {!isInternalNote &&
                        whatsappInstancesList.length > 0 &&
                        canSendViaWhatsApp(activeConv, waInstanceIds) && (
                          <Select
                            size="xs"
                            variant="unstyled"
                            w={isMobile ? 170 : 250}
                            leftSection={<IconBrandWhatsapp size={14} />}
                            placeholder={t('webWork.inbox.sendVia')}
                            data={[
                              ...(!isWhatsAppConversation(activeConv, waInstanceIds)
                                ? [
                                    {
                                      value: THREAD_SEND_VIA,
                                      label: t('webWork.inbox.thisThread', { channel: metaChannelLabel(activeConv) }),
                                    },
                                  ]
                                : []),
                              ...whatsappInstancesList.map((inst) => {
                                const provider = whatsappProviderLabel(inst.provider);
                                const name =
                                  inst.name || inst.phoneNumber || inst.providerInstanceId;
                                const status =
                                  inst.status !== 'CONNECTED'
                                    ? ` (${inst.status})`
                                    : isDeadNumber(inst)
                                      ? ` (${t('webWork.inbox.sendViaNotWorking')})`
                                      : '';
                                return {
                                  value: inst.providerInstanceId,
                                  label: `${provider} · ${name}${status}`,
                                  disabled: inst.status !== 'CONNECTED',
                                };
                              }),
                            ]}
                            value={
                              !isWhatsAppConversation(activeConv, waInstanceIds) &&
                              (!sendViaInstanceId || sendViaInstanceId === THREAD_SEND_VIA)
                                ? THREAD_SEND_VIA
                                : sendViaInstanceId
                            }
                            onChange={(val) => {
                              if (!val) return;
                              if (val === THREAD_SEND_VIA) {
                                setSendViaInstanceId(THREAD_SEND_VIA);
                                setSendViaOverridden(false);
                                return;
                              }
                              setSendViaInstanceId(val);
                              setSendViaOverridden(true);
                            }}
                            allowDeselect={false}
                            comboboxProps={{ width: 280, position: 'top-end' }}
                            styles={{ input: { textAlign: 'right', color: 'var(--color-text-secondary)', fontSize: 12 } }}
                            title={t('webWork.inbox.sendViaHint')}
                          />
                        )}
                      {!isInternalNote &&
                        (() => {
                          // The chosen number shows Connected but WhatsApp delivers nothing and
                          // customers' new chats do not arrive (deaf-number watchdog).
                          const chosen = whatsappInstancesList.find(
                            (i) => i.providerInstanceId === sendViaInstanceId,
                          );
                          if (!chosen || !isDeadNumber(chosen)) return null;
                          return (
                            <Tooltip label={t('webWork.inbox.sendViaDeadAlert')} multiline maw={300} withArrow>
                              <Badge
                                component="a"
                                href="/dashboard/social?tab=whatsapp"
                                color="red"
                                variant="light"
                                size="sm"
                                style={{ cursor: 'pointer' }}
                              >
                                {t('webWork.inbox.sendViaNotWorking')}
                              </Badge>
                            </Tooltip>
                          );
                        })()}
                      {!isInternalNote &&
                        activeConv &&
                        !canSendViaWhatsApp(activeConv, waInstanceIds) && (
                          <Tooltip
                            label={t('webWork.inbox.addPhoneHint')}
                            multiline
                            maw={260}
                            withArrow
                          >
                            <Text size="xs" c="dimmed">
                              {t('webWork.inbox.channelOnly', {
                                channel:
                                  activeConv.channel === 'instagram'
                                    ? 'Instagram'
                                    : activeConv.channel === 'messenger'
                                      ? 'Messenger'
                                      : activeConv.channel || t('webWork.inbox.channel'),
                              })}
                            </Text>
                          </Tooltip>
                        )}
                    </Group>

                    {pendingFiles.length > 0 && (
                      <Group gap={6} wrap="wrap">
                        {pendingFiles.map((file, idx) => (
                          <Badge
                            key={`${file.name}-${idx}`}
                            variant="light"
                            color="primary"
                            radius="sm"
                            style={{ textTransform: 'none', maxWidth: 240 }}
                            leftSection={<IconPaperclip size={11} />}
                            rightSection={
                              <ActionIcon
                                size="xs"
                                color="primary"
                                variant="transparent"
                                aria-label={t('webWork.inbox.removeFile', { name: file.name })}
                                onClick={() => {
                                  const next = pendingFiles.filter((_, i) => i !== idx);
                                  pendingFilesRef.current = next;
                                  setPendingFilesState(next);
                                  if (activeConv) {
                                    persistComposerDraft(activeConv.id, inputText, next);
                                  }
                                }}
                              >
                                <IconX size={10} />
                              </ActionIcon>
                            }
                          >
                            {file.name}
                          </Badge>
                        ))}
                      </Group>
                    )}

                    {companionLeadId && activeConv && !isInternalNote ? (
                      <Stack gap={4}>
                        {agentFlags.ghostReply ? (
                          <GhostSuggestion
                            ref={ghostRef}
                            leadId={companionLeadId}
                            conversationId={activeConv.id}
                            providerInstanceId={sendViaInstanceId}
                            customerWroteLast={customerWroteLast}
                            lastCustomerMessageId={customerWroteLast ? lastVisibleMsg?.id ?? null : null}
                            botAnswersAt={companionBotAt}
                            aiActive={companionAiActive}
                            currentText={inputText}
                            onUse={(text) => handleInputChange(text)}
                          />
                        ) : null}
                        <ComposerAssist
                          signals={companionPanel.data?.lead?.signals}
                          templateAvailable={doubletickWindowClosed}
                          aiActive={companionAiActive}
                          currentDraft={inputText}
                          onChip={onComposerChip}
                        />
                      </Stack>
                    ) : null}
                    <div
                      className={`inbox-composer${isInternalNote ? ' is-note' : ''}${
                        composerStacked ? ' is-stacked' : ''
                      }`}
                    >
                      {!isInternalNote && (
                        <div className="inbox-composer-tools">
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.mp4,.mov,.webm"
                            style={{ display: 'none' }}
                            onChange={handleFileChange}
                          />
                          <Tooltip label={t('webWork.inbox.attachTip')} withArrow>
                            <ActionIcon
                              size={32}
                              variant="subtle"
                              color="neutral"
                              onClick={() => fileInputRef.current?.click()}
                              loading={uploadingImage}
                              disabled={sendingMsg}
                              aria-label={t('webWork.inbox.attachFile')}
                            >
                              <IconPaperclip size={18} />
                            </ActionIcon>
                          </Tooltip>
                          <Tooltip label={t('webWork.inbox.sendProductTip')} withArrow>
                            <ActionIcon
                              size={32}
                              variant="subtle"
                              color="neutral"
                              onClick={() => setProductPickerOpen(true)}
                              disabled={sendingMsg || uploadingImage}
                              aria-label={t('webWork.inbox.sendProductAria')}
                            >
                              <IconBox size={18} />
                            </ActionIcon>
                          </Tooltip>
                          <Tooltip label={t('webWork.inbox.sendMarketing')} withArrow>
                            <ActionIcon
                              size={32}
                              variant="subtle"
                              color="neutral"
                              onClick={() => setMarketingPickerOpen(true)}
                              disabled={sendingMsg || uploadingImage}
                              aria-label={t('webWork.inbox.sendMarketing')}
                            >
                              <IconPhotoVideo size={18} />
                            </ActionIcon>
                          </Tooltip>
                          {(activeConv.channel || 'whatsapp') === 'whatsapp' && (
                            <Tooltip label={t('webCommerce.send.button')} withArrow>
                              <ActionIcon
                                size={32}
                                variant="subtle"
                                color="neutral"
                                onClick={() => setCatalogSendOpen(true)}
                                disabled={sendingMsg || uploadingImage}
                                aria-label={t('webCommerce.send.button')}
                              >
                                <IconShoppingCart size={18} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                          {activeOnDoubletick && (
                            <Tooltip label={t('webWork.inbox.sendWaTemplateTip')} withArrow>
                              <ActionIcon
                                size={32}
                                variant="subtle"
                                color="neutral"
                                onClick={() => setTemplatePickerOpen(true)}
                                disabled={sendingMsg || uploadingImage}
                                aria-label={t('webWork.inbox.sendWaTemplate')}
                              >
                                <IconTemplate size={18} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                          <Tooltip label={t('webWork.inbox.sendCatalogueTip')} withArrow>
                            <ActionIcon
                              size={32}
                              variant="subtle"
                              color="neutral"
                              onClick={() => setCatalogShareOpen(true)}
                              disabled={sendingMsg || uploadingImage}
                              aria-label={t('webWork.inbox.sendCatalogue')}
                            >
                              <IconBooks size={18} />
                            </ActionIcon>
                          </Tooltip>
                          <Tooltip label={t('webDocs.inboxTip')} withArrow>
                            <ActionIcon
                              size={32}
                              variant="subtle"
                              color="neutral"
                              onClick={() => setDocKind('proforma')}
                              disabled={sendingMsg || uploadingImage}
                              aria-label={t('webDocs.inboxTip')}
                            >
                              <IconFileInvoice size={18} />
                            </ActionIcon>
                          </Tooltip>
                          {canNav('packing-lists') && (
                            <Tooltip label={t('webDocs.inboxPackingTip')} withArrow>
                              <ActionIcon
                                size={32}
                                variant="subtle"
                                color="neutral"
                                onClick={() => setDocKind('packing_list')}
                                disabled={sendingMsg || uploadingImage}
                                aria-label={t('webDocs.inboxPackingTip')}
                              >
                                <IconPackage size={18} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                        </div>
                      )}
                      {isInternalNote && (
                        <QuickNoteMenu
                          disabled={sendingMsg}
                          onPick={(note) =>
                            handleInputChange(inputText.trim() ? `${inputText.trimEnd()}, ${note}` : note)
                          }
                        />
                      )}
                      <Textarea
                        placeholder={
                          isInternalNote
                            ? t('webWork.inbox.notePlaceholder')
                            : isMobile
                              ? t('webWork.inbox.replyPlaceholder')
                              : t('webWork.inbox.replyPlaceholderDesktop')
                        }
                        variant="unstyled"
                        style={{ flex: 1, minWidth: 0 }}
                        styles={{ input: { padding: '6px 4px', fontSize: 14, lineHeight: 1.45 } }}
                        minRows={1}
                        maxRows={6}
                        autosize
                        value={inputText}
                        ref={composerRef}
                        onChange={(e) => handleInputChange(e.currentTarget.value)}
                        onBlur={(e) => {
                          // A value set without an input event: take it into state.
                          if (e.currentTarget.value !== inputTextRef.current) handleInputChange(e.currentTarget.value);
                        }}
                        onKeyDown={(e) => {
                          // Ghost reply keys first (Ctrl/Cmd+Enter, → at the end, Esc); Tab is never taken.
                          if (!isInternalNote && ghostRef.current?.onKeyDown(e)) return;
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            handleSend();
                          }
                        }}
                      />
                      <ActionIcon
                        size={34}
                        radius="xl"
                        color={isInternalNote ? 'warning' : 'primary'}
                        variant="filled"
                        onClick={handleSend}
                        loading={sendingMsg || uploadingImage}
                        disabled={(!inputText.trim() && pendingFiles.length === 0) || uploadingImage}
                        aria-label={isInternalNote ? t('webWork.inbox.saveNote') : t('app.send')}
                      >
                        <IconSend size={17} />
                      </ActionIcon>
                    </div>
                  </Stack>
                </div>
              </>
            ) : (
              <div className="inbox-empty-pane">
                <ThemeIcon size={56} radius="xl" variant="light" color="neutral" mb="sm">
                  <IconMessage size={26} />
                </ThemeIcon>
                <Text fw={600}>{t('webWork.inbox.pickConversation')}</Text>
                <Text size="sm" c="dimmed" maw={320} mt={4}>
                  {t('webWork.inbox.pickConversationHint')}
                </Text>
              </div>
            )}
        </div>
        )}

        {/* Pane 3: Customer & lead details */}
        <RightPane
          mode={isMobile ? 'bottom' : detailsAsDrawer ? 'drawer' : 'aside'}
          open={detailsAsDrawer ? profileDrawerOpen : desktopProfileVisible}
          onClose={() => (detailsAsDrawer ? setProfileDrawerOpen(false) : setDesktopProfileVisible(false))}
          tab={paneTab}
          onTab={setPaneTab}
          aiEnabled={Boolean(companionCtx)}
          detailsTitle={t('webWork.inbox.customerDetails')}
          width={paneTab === 'ai' && companionCtx ? 380 : 330}
          ai={
            companionCtx ? (
              <AgentPanel
                key={companionCtx.leadId}
                ctx={companionCtx}
                insert={(text) => handleInputChange(text)}
                openProducts={() => setProductPickerOpen(true)}
                openTemplate={() => setTemplatePickerOpen(true)}
                openMessage={scrollToMessage}
              />
            ) : null
          }
          details={
            <>
            <ScrollArea style={{ flex: 1, minHeight: 0 }} scrollbarSize={6}>
              {activeConv ? (() => {
                const lead = activeConv.lead?.id ? activeConv.lead : null;
                const customerId = activeConv.customerId || activeConv.customer?.id || null;
                const displayPhone = getConversationDisplayPhone(activeConv);
                const digits = displayPhone ? toCallablePhoneDigits(displayPhone) : null;
                const copyValue = digits ? (digits.startsWith('91') ? `+${digits}` : digits) : null;
                const aiOn = activeConv.aiStatus === 'active' || !activeConv.aiStatus;
                const priority = lead?.priority || 'medium';
                const nurture = lead?.nurtureSummary;
                const hasNurtureSummary = !!(nurture && (nurture.who || nurture.wants || nurture.stuck));
                const tags = lead?.tags || [];
                const sectionOpen = ['details', 'ai', 'enquiries', 'products', 'nurture'];

                return (
                  <Stack gap={0}>
                    {/* Summary */}
                    <Stack gap={10} p="md" style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                      <Group gap="sm" wrap="nowrap" align="center">
                        <Avatar
                          radius="xl"
                          size={44}
                          color={avatarColorFromName(conversationContactName(activeConv))}
                          variant="light"
                        >
                          {conversationInitials(activeConv)}
                        </Avatar>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <Text fw={700} size="sm" truncate>
                            {activeConv.customer?.name || lead?.name || conversationContactName(activeConv)}
                          </Text>
                          <Text size="xs" c="dimmed" truncate>
                            {displayPhone || t('webWork.inbox.noPhoneYet')}
                          </Text>
                        </div>
                        {!detailsAsDrawer && (
                          <ActionIcon
                            variant="subtle"
                            color="neutral"
                            size="sm"
                            aria-label={t('webWork.inbox.hideDetails')}
                            onClick={() => setDesktopProfileVisible(false)}
                          >
                            <IconX size={15} />
                          </ActionIcon>
                        )}
                      </Group>

                      {digits && (
                        <Group gap={6} grow>
                          <Button
                            {...telProps({
                              phone: `+${digits}`,
                              leadId: lead?.id ?? null,
                              name: activeConv.customer?.name || lead?.name || conversationContactName(activeConv),
                              conversationId: activeConv.id,
                              source: 'inbox_profile',
                              surface: 'inbox',
                            })}
                            variant="default"
                            size="compact-sm"
                            leftSection={<IconPhone size={14} />}
                          >
                            {t('app.call')}
                          </Button>
                          <Button
                            variant="default"
                            size="compact-sm"
                            leftSection={<IconCopy size={14} />}
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(copyValue || '');
                                notifications.show({
                                  title: t('app.copied'),
                                  message: t('webWork.inbox.phoneCopied', { phone: copyValue }),
                                  color: 'primary',
                                });
                              } catch {
                                notifications.show({
                                  title: t('webWork.inbox.copyFailed'),
                                  message: t('webWork.inbox.phoneCopyFailed'),
                                  color: 'danger',
                                });
                              }
                            }}
                          >
                            {t('app.copy')}
                          </Button>
                        </Group>
                      )}

                      {/* All chat / lead actions live here (no header ⋮ menu). */}
                      <SegmentedControl
                        size="xs"
                        fullWidth
                        value={activeConv.status}
                        onChange={(val) => void handleStatusChange(val as any)}
                        data={[
                          { value: 'open', label: t('webWork.inbox.tabOpen') },
                          { value: 'snoozed', label: t('webWork.inbox.tabSnoozed') },
                          { value: 'closed', label: t('webWork.inbox.tabClosed') },
                        ]}
                      />

                      <SimpleGrid cols={2} spacing={8} verticalSpacing={8}>
                        {lead && (
                          <div>
                            <Text className="inbox-side-label">{t('webWork.inbox.stage')}</Text>
                            <Select
                              size="xs"
                              value={lead.stageId || null}
                              data={leadStages.map((s: { id: string; name: string }) => ({ value: s.id, label: s.name }))}
                              onChange={handleStageChange}
                              allowDeselect={false}
                              comboboxProps={{ withinPortal: true }}
                            />
                          </div>
                        )}
                        {lead && (
                          <div>
                            <Text className="inbox-side-label">{t('webWork.inbox.priority')}</Text>
                            <InboxLeadPrioritySelect
                              leadId={lead.id}
                              priority={priority}
                              onPatched={patchActiveLead}
                            />
                          </div>
                        )}
                        <div>
                          <Text className="inbox-side-label">{t('webWork.inbox.assigned')}</Text>
                          {canReassign ? (
                            <Select
                              size="xs"
                              value={activeConv.assignedUserId || 'unassigned'}
                              data={[
                                { value: 'unassigned', label: t('webWork.inbox.unassigned') },
                                ...teamMembers
                                  .filter((m) => (isAgent ? m.role === 'agent' : true))
                                  .map((m) => ({
                                    value: m.id,
                                    label: `${onlineAgents[m.id] ? '🟢' : '⚪'} ${m.name}`,
                                  })),
                              ]}
                              onChange={(v) => void handleAssign(v === 'unassigned' ? null : v)}
                              allowDeselect={false}
                              searchable
                              comboboxProps={{ withinPortal: true }}
                            />
                          ) : (
                            <Text size="xs" fw={500} truncate>
                              {activeConv.assigneeName || t('webWork.inbox.unassigned')}
                            </Text>
                          )}
                        </div>
                        <div>
                          <Text className="inbox-side-label">AI</Text>
                          <Button
                            size="compact-xs"
                            variant="light"
                            color={aiOn ? 'primary' : 'caution'}
                            onClick={() => void handleToggleAi()}
                            loading={resumeLoading}
                          >
                            {aiOn ? t('webWork.inbox.replyingPause') : t('webWork.inbox.pausedResume')}
                          </Button>
                        </div>
                      </SimpleGrid>

                      <InboxChatLabels
                        conversationId={activeConv.id}
                        labels={activeConv.labels || []}
                        onChange={patchActiveLabels}
                      />

                      {!lead &&
                        (activeConv.customer?.id ? (
                          <Badge color="neutral" variant="light" size="sm" radius="sm" style={{ width: 'fit-content', textTransform: 'none' }}>
                            {t('webWork.inbox.customerNoDeal')}
                          </Badge>
                        ) : (
                          <Text size="xs" c="dimmed">
                            {t('webWork.inbox.noLeadYet')}
                          </Text>
                        ))}

                      <SimpleGrid cols={2} spacing={6} verticalSpacing={6}>
                        {lead && (
                          <Button
                            variant="default"
                            size="compact-sm"
                            leftSection={<IconShoppingCart size={14} />}
                            onClick={() => setProductInterestOpen(true)}
                          >
                            {t('webWork.inbox.products')}
                          </Button>
                        )}
                        {lead && (
                          <Button
                            variant="default"
                            size="compact-sm"
                            leftSection={<IconClockHour4 size={14} />}
                            onClick={() => setNextFollowUpOpen(true)}
                          >
                            {t('webWork.inbox.followUp')}
                          </Button>
                        )}
                        {lead && (
                          <Button
                            variant="default"
                            size="compact-sm"
                            leftSection={<IconFilter size={14} />}
                            onClick={() => {
                              setNurtureSegmentDraft(lead.segment?.id || null);
                              setNurtureSegmentModalOpen(true);
                            }}
                          >
                            {t('webWork.inbox.leadType')}
                          </Button>
                        )}
                        {lead && (
                          <Button
                            variant="default"
                            size="compact-sm"
                            onClick={() => router.push(`/dashboard/leads/${lead.id}`)}
                          >
                            {t('webWork.inbox.openLead')}
                          </Button>
                        )}
                        {customerId && (
                          <Button
                            variant="default"
                            size="compact-sm"
                            leftSection={<IconUserCheck size={14} />}
                            onClick={() => router.push(`/dashboard/customers/${customerId}`)}
                          >
                            {t('webWork.inbox.senderCustomer')}
                          </Button>
                        )}
                        {!lead && (
                          <Button
                            variant="filled"
                            color="primary"
                            size="compact-sm"
                            leftSection={<IconPlus size={14} />}
                            onClick={handleCreateLead}
                            loading={creatingLead}
                          >
                            {t('webWork.inbox.createLead')}
                          </Button>
                        )}
                        <Button
                          variant="default"
                          size="compact-sm"
                          leftSection={<IconCopy size={14} />}
                          onClick={() => handleCopyConversation(false)}
                        >
                          {t('webWork.inbox.copyChat')}
                        </Button>
                        <Button
                          variant="default"
                          size="compact-sm"
                          leftSection={<IconRobot size={14} />}
                          onClick={() => handleCopyConversation(true)}
                        >
                          {t('webWork.inbox.copyWithAi')}
                        </Button>
                      </SimpleGrid>

                      {lead && (
                        <InboxLeadEditor
                          lead={lead}
                          conversationId={activeConv.id}
                          onPatched={(patch) => {
                            patchActiveLead(patch);
                            void refetchLeadProducts();
                          }}
                          onBlocked={() => fetchConversations(true)}
                        />
                      )}

                      <Button
                        variant="subtle"
                        color="danger"
                        size="compact-sm"
                        leftSection={deletingConv ? <Loader size={14} color="danger" /> : <IconTrash size={14} />}
                        onClick={handleDeleteConversation}
                        disabled={deletingConv}
                      >
                        {t('webWork.inbox.deleteChat')}
                      </Button>
                    </Stack>

                    {lead && (
                      <Accordion
                        multiple
                        defaultValue={sectionOpen}
                        chevronPosition="right"
                        className="inbox-side-sections"
                      >
                        <Accordion.Item value="details">
                          <Accordion.Control>{t('webWork.inbox.leadDetails')}</Accordion.Control>
                          <Accordion.Panel>
                            <LeadFieldsList
                              fields={leadProductsDetail?.leadFields ?? lead.leadFields ?? []}
                              size="xs"
                              hideKeys={['name', 'phone']}
                              empty={
                                <Text size="xs" c="dimmed">
                                  {t('webWork.inbox.leadDetailsEmpty')}
                                </Text>
                              }
                            />
                          </Accordion.Panel>
                        </Accordion.Item>

                        <Accordion.Item value="customer-file">
                          <Accordion.Control>{t('webCustomerFile.title')}</Accordion.Control>
                          <Accordion.Panel>
                            <CustomerFilePanel leadId={lead.id} refreshKey={activeConv.lastMessageAt} />
                          </Accordion.Panel>
                        </Accordion.Item>

                        <Accordion.Item value="ai">
                          <Accordion.Control>AI</Accordion.Control>
                          <Accordion.Panel>
                            <Stack gap="xs">
                              {lead.aiMemory?.summary && (
                                <Text size="xs" style={{ lineHeight: 1.5 }}>
                                  {lead.aiMemory.summary}
                                </Text>
                              )}
                              <LeadAiPanel leadId={lead.id} refreshKey={activeConv.lastMessageAt} />
                              {lead.leadState && (
                                <Accordion variant="contained" radius="sm">
                                  <Accordion.Item value="raw">
                                    <Accordion.Control>
                                      <Text size="xs" c="dimmed">{t('webWork.inbox.rawAiData')}</Text>
                                    </Accordion.Control>
                                    <Accordion.Panel>
                                      <CanonicalStateViewer leadState={lead.leadState as any} />
                                    </Accordion.Panel>
                                  </Accordion.Item>
                                </Accordion>
                              )}
                            </Stack>
                          </Accordion.Panel>
                        </Accordion.Item>

                        <Accordion.Item value="enquiries">
                          <Accordion.Control>{t('webWork.inbox.enquiries')}</Accordion.Control>
                          <Accordion.Panel>
                            <InboxEnquiriesPanel
                              leadId={lead.id}
                              createPrefill={enquiryCreatePrefill}
                              onPrefillConsumed={() => setEnquiryCreatePrefill(null)}
                            />
                          </Accordion.Panel>
                        </Accordion.Item>

                        <Accordion.Item value="carts">
                          <Accordion.Control>{t('webCommerce.cart.title')}</Accordion.Control>
                          <Accordion.Panel>
                            <LeadCartsPanel leadId={lead.id} />
                          </Accordion.Panel>
                        </Accordion.Item>

                        <Accordion.Item value="products">
                          <Accordion.Control>
                            {t('webWork.inbox.interestedProducts')}
                            {interestedProducts.length ? ` · ${interestedProducts.length}` : ''}
                          </Accordion.Control>
                          <Accordion.Panel>
                            <Stack gap={6}>
                              {interestedProducts.map((p) => {
                                const price = parseFloat(p.basePrice);
                                return (
                                  <Group key={p.productId} justify="space-between" gap="xs" wrap="nowrap">
                                    <Box style={{ minWidth: 0 }}>
                                      <Text size="xs" fw={600} lineClamp={1}>
                                        {p.productName}
                                      </Text>
                                      <Text size="10px" c="dimmed">
                                        {p.currency} {(Number.isFinite(price) ? price : 0).toLocaleString()} / {p.unit}
                                      </Text>
                                    </Box>
                                    <Badge size="xs" variant="light" color="primary">
                                      ×{p.quantity}
                                    </Badge>
                                  </Group>
                                );
                              })}
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                color="primary"
                                leftSection={<IconShoppingCart size={12} />}
                                onClick={() => setProductInterestOpen(true)}
                                style={{ alignSelf: 'flex-start' }}
                              >
                                {interestedProducts.length ? t('webWork.inbox.editProducts') : t('webWork.inbox.addProducts')}
                              </Button>
                            </Stack>
                          </Accordion.Panel>
                        </Accordion.Item>

                        <Accordion.Item value="nurture">
                          <Accordion.Control>{t('webWork.inbox.followupNurture')}</Accordion.Control>
                          <Accordion.Panel>
                            <Stack gap={8}>
                              <SimpleGrid cols={2} spacing={8}>
                                <div>
                                  <Text className="inbox-side-label">{t('webWork.inbox.leadType')}</Text>
                                  <Button
                                    size="compact-xs"
                                    variant="subtle"
                                    px={0}
                                    onClick={() => {
                                      setNurtureSegmentDraft(lead.segment?.id || null);
                                      setNurtureSegmentModalOpen(true);
                                    }}
                                  >
                                    {lead.segment?.label || t('webWork.inbox.unclassified')} · {t('webWork.inbox.change')}
                                  </Button>
                                </div>
                                <div>
                                  <Text className="inbox-side-label">{t('app.status')}</Text>
                                  <Text size="xs" fw={500}>{lead.engagementStatus?.label || t('webWork.inbox.newInbound')}</Text>
                                </div>
                                <div>
                                  <Text className="inbox-side-label">{t('webWork.inbox.nurture')}</Text>
                                  <Text
                                    size="xs"
                                    fw={500}
                                    c={
                                      lead.nurtureDeliveryState === 'window_blocked'
                                        ? 'warning'
                                        : lead.nurtureDeliveryState === 'human_required'
                                          ? 'danger'
                                          : 'primary'
                                    }
                                  >
                                    {lead.nurtureDeliveryState === 'window_blocked'
                                      ? t('webWork.inbox.windowExpired')
                                      : lead.nurtureDeliveryState === 'human_required'
                                        ? t('webWork.inbox.needsHuman')
                                        : t('webWork.inbox.automatic')}
                                  </Text>
                                </div>
                                <div>
                                  <Text className="inbox-side-label">{t('webWork.inbox.nextFollowup')}</Text>
                                  <Button
                                    size="compact-xs"
                                    variant="subtle"
                                    px={0}
                                    onClick={() => setNextFollowUpOpen(true)}
                                  >
                                    {lead.nfdDueAt
                                      ? new Date(lead.nfdDueAt).toLocaleString('en-IN', {
                                          day: 'numeric',
                                          month: 'short',
                                          hour: '2-digit',
                                          minute: '2-digit',
                                        })
                                        + ` · ${t('webWork.inbox.change')}`
                                      : t('webWork.inbox.set')}
                                  </Button>
                                </div>
                              </SimpleGrid>
                              {hasNurtureSummary && (
                                <Stack gap={2}>
                                  {nurture?.who && (
                                    <Text size="xs" style={{ lineHeight: 1.45 }}>
                                      <Text span fw={600} c="dimmed">{t('webWork.inbox.who')} </Text>{nurture.who}
                                    </Text>
                                  )}
                                  {nurture?.wants && (
                                    <Text size="xs" style={{ lineHeight: 1.45 }}>
                                      <Text span fw={600} c="dimmed">{t('webWork.inbox.wants')} </Text>{nurture.wants}
                                    </Text>
                                  )}
                                  {nurture?.stuck && (
                                    <Text size="xs" style={{ lineHeight: 1.45 }}>
                                      <Text span fw={600} c="dimmed">{t('webWork.inbox.stuck')} </Text>{nurture.stuck}
                                    </Text>
                                  )}
                                </Stack>
                              )}
                            </Stack>
                          </Accordion.Panel>
                        </Accordion.Item>

                        {tags.length > 0 && (
                          <Accordion.Item value="tags">
                            <Accordion.Control>{t('webWork.inbox.tagsCount', { n: tags.length })}</Accordion.Control>
                            <Accordion.Panel>
                              <Group gap={6}>
                                {tags.map((tg) => (
                                  <Badge key={tg} color="primary" variant="light" size="xs" style={{ textTransform: 'none' }}>
                                    {tg}
                                  </Badge>
                                ))}
                              </Group>
                            </Accordion.Panel>
                          </Accordion.Item>
                        )}
                      </Accordion>
                    )}

                  </Stack>
                );
              })() : (
                <Stack align="center" py="xl" gap="xs" px="md">
                  <ThemeIcon size={40} radius="xl" variant="light" color="neutral">
                    <IconUserCheck size={18} />
                  </ThemeIcon>
                  <Text size="sm" fw={600}>
                    {t('webWork.inbox.noConvSelected')}
                  </Text>
                  <Text size="xs" c="dimmed" ta="center">
                    {t('webWork.inbox.noConvSelectedHint')}
                  </Text>
                </Stack>
              )}
            </ScrollArea>
            </>
          }
        />
      </div>

      <InboxFiltersModal
        opened={filtersModalOpen}
        onClose={() => setFiltersModalOpen(false)}
        onApply={applyInboxFilters}
        values={inboxFilterValues}
        showAssignee={!isAgent}
        isMobile={isMobile}
        teamMembers={teamMembers}
        whatsappInstances={whatsappInstancesList}
        instagramInstances={instagramInstancesList}
        messengerInstances={messengerInstancesList}
        nurtureSegments={nurtureSegments}
        leadStages={leadStages}
        facets={inboxFacets}
      />

      <Modal
        opened={guideModalOpen}
        onClose={() => setGuideModalOpen(false)}
        title={t('webWork.inbox.guideModalTitle')}
        size="md"
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webWork.inbox.guideModalQuestion')}
          </Text>
          <Textarea
            placeholder={t('webWork.inbox.guideModalPlaceholder')}
            minRows={4}
            value={guideHint}
            onChange={(e) => setGuideHint(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setGuideModalOpen(false)}>{t('app.cancel')}</Button>
            <Button color="success" loading={resumeLoading} onClick={handleResumeWithHint}>
              {t('webWork.inbox.resumeWithHint')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {activeConv && (
        <InboxTemplatePickerModal
          opened={templatePickerOpen}
          onClose={() => setTemplatePickerOpen(false)}
          conversationId={activeConv.id}
          onSent={() => {
            void fetchMessages(activeConv.id);
            void fetchConversations(true);
          }}
        />
      )}

      {activeConv && (
        <InboxCatalogSendModal
          opened={catalogSendOpen}
          onClose={() => setCatalogSendOpen(false)}
          conversationId={activeConv.id}
          onSent={() => {
            void fetchMessages(activeConv.id);
            void fetchConversations(true);
          }}
        />
      )}

      {activeConv && (
        <InboxMarketingPickerModal
          opened={marketingPickerOpen}
          onClose={() => setMarketingPickerOpen(false)}
          conversationId={activeConv.id}
          providerInstanceId={
            shouldPassWhatsAppInstanceId(
              activeConv,
              waInstanceIds,
              sendViaOverridden,
              sendViaInstanceId,
            )
              ? sendViaInstanceId
              : null
          }
          onSent={() => {
            void fetchMessages(activeConv.id);
            void fetchConversations(true);
          }}
        />
      )}

      {activeConv && (
        <InboxProductPickerModal
          opened={productPickerOpen}
          onClose={() => setProductPickerOpen(false)}
          conversationId={activeConv.id}
          providerInstanceId={
            shouldPassWhatsAppInstanceId(
              activeConv,
              waInstanceIds,
              sendViaOverridden,
              sendViaInstanceId,
            )
              ? sendViaInstanceId
              : null
          }
          onSent={() => {
            void fetchMessages(activeConv.id);
            void fetchConversations(true);
          }}
        />
      )}

      {activeConv && (
        <InboxProformaModal
          opened={!!docKind}
          kind={docKind || 'proforma'}
          onClose={() => setDocKind(null)}
          leadId={activeLeadId || null}
          conversationId={activeConv.id}
          providerInstanceId={
            shouldPassWhatsAppInstanceId(activeConv, waInstanceIds, sendViaOverridden, sendViaInstanceId)
              ? sendViaInstanceId
              : null
          }
          onSent={() => {
            void fetchMessages(activeConv.id);
            void fetchConversations(true);
          }}
        />
      )}

      {activeConv && (
        <InboxCatalogShareModal
          opened={catalogShareOpen}
          onClose={() => setCatalogShareOpen(false)}
          conversationId={activeConv.id}
          onInsert={(text) =>
            handleInputChange(inputText.trim() ? `${inputText.trimEnd()}\n${text}` : text)
          }
        />
      )}

      {activeLeadId && (
        <InboxProductInterestModal
          opened={productInterestOpen}
          onClose={() => setProductInterestOpen(false)}
          leadId={activeLeadId}
          onSaved={() => {
            void refetchLeadProducts();
          }}
        />
      )}

      {activeLeadId && (
        <ScheduleFollowupModal
          opened={nextFollowUpOpen}
          onClose={() => setNextFollowUpOpen(false)}
          insight={{
            id: activeLeadId,
            name:
              activeConv?.lead?.name ||
              activeConv?.customer?.name ||
              t('webWork.inbox.leadFallback'),
            next_action: '',
          }}
          onSuccess={() => {
            setNextFollowUpOpen(false);
            notifications.show({
              title: t('webWork.inbox.followupScheduled'),
              message: t('webWork.inbox.followupTaskAdded'),
              color: 'success',
            });
          }}
          conversationId={activeConv?.id}
        />
      )}

      <Modal
        opened={nurtureSegmentModalOpen}
        onClose={() => setNurtureSegmentModalOpen(false)}
        title={t('webWork.inbox.leadType')}
        centered
      >
        <Stack gap="md">
          <Select
            placeholder={t('webWork.inbox.selectType')}
            searchable
            clearable
            data={nurtureSegments.map((s) => ({
              value: s.id,
              label: s.label,
            }))}
            value={nurtureSegmentDraft}
            onChange={setNurtureSegmentDraft}
          />
          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => setNurtureSegmentModalOpen(false)}
            >
              {t('app.cancel')}
            </Button>
            <Button
              loading={nurtureSegmentSaving}
              onClick={async () => {
                const leadId = activeConv?.lead?.id;
                if (!leadId) return;
                setNurtureSegmentSaving(true);
                try {
                  await api.patch(`/leads/${leadId}/nurture`, {
                    segmentId: nurtureSegmentDraft,
                  });
                  notifications.show({
                    title: t('app.saved'),
                    message: t('webWork.inbox.leadTypeSaved'),
                    color: 'success',
                  });
                  setNurtureSegmentModalOpen(false);
                  void fetchConversations(true);
                } catch (err: any) {
                  notifications.show({
                    title: t('app.failed'),
                    message:
                      err?.response?.data?.message ||
                      err?.message ||
                      t('webWork.inbox.leadTypeSaveFailed'),
                    color: 'danger',
                  });
                } finally {
                  setNurtureSegmentSaving(false);
                }
              }}
            >
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
