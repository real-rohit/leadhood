'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { ActionButtonsBar } from '@/components/action-buttons/ActionButtonsBar';
import { TagPicker } from '@/components/tags/TagPicker';
import { QuickNoteMenu } from '@/components/inbox/QuickNoteMenu';
import React, { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import {
  Anchor,
  Title,
  Text,
  Button,
  Group,
  Stack,
  TextInput,
  Select,
  MultiSelect,
  Card,
  SimpleGrid,
  Box,
  Textarea,
  NumberInput,
  Badge,
  Loader,
  Center,
  Modal,
  BadgeProps,
  Table,
  Paper,
  Alert,
  Tabs,
  RingProgress,
  Divider,
  Accordion,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
  IconFileInvoice,
  IconRobot,
  IconUsers,
  IconAlertCircle,
  IconCheck,
  IconChecklist,
  IconActivity,
  IconClock,
  IconSend,
  IconEdit,
  IconPlayerPlay,
  IconPhoneCall,
  IconSearch,
  IconMicrophone,
  IconLock,
  IconBooks,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { LeadScrapingdogCard } from '@/components/scrapingdog-apps/ScrapingdogApps';
import { nativeDateProps } from '@/utils/native-date-input';
import { notifications } from '@mantine/notifications';
import { LeadEnquiriesCard, type LeadEnquiry } from '@/components/leads/LeadEnquiriesCard';
import { LeadProformasCard } from '@/components/proformas/LeadProformasCard';
import { SalesHistoryCard } from '@/components/sales/SalesHistoryCard';
import { MetaLeadSignalsCard } from '@/components/meta-ads/MetaLeadSignalsCard';
import { LeadCartsCard } from '@/components/commerce/LeadCartsPanel';
import { StageBadge } from '@/components/leads/StageBadge';
import { formatActivityTitle } from '@/utils/activity-labels';
import { CallRecordingPlayer, getCallRecordingMeta } from '@/components/calls/CallRecordingPlayer';
import { getSocket } from '@/utils/socket';
import { useAuthStore } from '@/store/auth.store';
import { AskAgentButton } from '@/components/assistant/AskAgentButton';
import { AgentPanel } from '@/components/assistant/panel/AgentPanel';
import { useAgentFlags } from '@/components/assistant/panel/useAgentPanel';
import { useDial } from '@/components/assistant/call/useDial';
import { usePermissions } from '@/hooks/usePermissions';
import { useBackNav, hasBackNav } from '@/hooks/useBackNav';

import { CanonicalStateViewer } from '@/components/inbox/RuntimeDiagnostics';
import { LeadAiPanel } from '@/components/leads/LeadAiPanel';
import { CustomerFilePanel } from '@/components/leads/CustomerFilePanel';
import { EpisodesPanel } from '@/components/leads/EpisodesPanel';
import { LeadCatalogViewsCard } from '@/components/catalogs/CatalogInterestCards';
import { LeadFieldsCard } from '@/components/leads/LeadFieldsCard';
import { LeadOnboardingCard } from '@/components/leads/LeadOnboardingCard';
import type { LeadFieldConflict, LeadFieldValue, LeadQualification } from '@/services/lead-fields.service';
import { useT, type AppKey } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

interface LeadActivity {
  id: string;
  type: string;
  description: string;
  createdAt: string;
  metadata: any;
  performedByName: string | null;
  via?: string | null;
  viaClient?: string | null;
}

interface LeadNote {
  id: string;
  content: string;
  createdAt: string;
  createdByName: string | null;
}

interface InterestedProduct {
  productId: string;
  productName: string;
  basePrice: string;
  currency: string;
  unit: string;
  quantity: number;
}

interface LeadDetail {
  /** Where the lead came from (meta_form, indiamart, whatsapp, import, …). */
  source?: string | null;
  /** Role fields (quantity, timeline, budget, project type, material, city), resolved server-side. */
  qualification?: LeadQualification;
  /** Every Lead Fields value this lead has, in the org's field order. */
  leadFields?: LeadFieldValue[];
  fieldConflicts?: LeadFieldConflict[];
  /** When the lead was qualified / visited / won (§10bt), worked out from its history. */
  funnel?: {
    qualifiedAt: string | null;
    firstVisitAt: string | null;
    visitCount: number;
    wonAt: string | null;
    saleValue: number | null;
  } | null;
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  value: string;
  tags: string[];
  stageId: string | null;
  stage: string | null;
  stageKind?: 'open' | 'won' | 'lost' | 'future' | null;
  customerId?: string | null;
  previousLeadId?: string | null;
  dealSequence?: number;
  isOpen?: boolean;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  assignedUserId: string | null;
  assignedUserName: string | null;
  conversationId: string | null;
  customerData: Record<string, any>;
  industryData: Record<string, any>;
  aiMemory: Record<string, any>;
  createdAt: string;
  updatedAt: string;
  interestedProducts: InterestedProduct[];
  enquiries?: LeadEnquiry[];
  notes: LeadNote[];
  activities: LeadActivity[];
  segmentId?: string | null;
  segment?: {
    id: string;
    slug: string;
    label: string;
    description: string;
    source?: string | null;
    confidence?: number | null;
    evidence?: string | null;
    review?: 'provisional' | 'conflict' | null;
    aiSuggestion?: { slug: string; segmentId: string; label: string | null; confidence: number; evidence: string | null } | null;
    lastCheckFailedAt?: string | null;
    phoneMismatchAt?: string | null;
  } | null;
  engagementStatusId?: string | null;
  engagementStatus?: { id: string; slug: string; label: string; description: string; isTerminal: boolean } | null;
  intentIds?: string[];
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
  nextFollowup?: {
    id: string;
    type: string;
    status: string;
    subject: string | null;
    plannedMessage: string | null;
    aiRationale: string | null;
    dueAt: string;
    snoozedUntil: string | null;
  } | null;
  aiStatus?: 'active' | 'paused' | 'paused_by_system' | 'paused_by_human';
  aiPauseReason?: string | null;
  activeWorkflowState?: {
    runId: string;
    currentExpectedField: string | null;
    missingFields: string[];
    collectedData: Record<string, any>;
    status: string;
  } | null;
  leadState?: {
    extractedData: Record<string, any>;
    objections: string[];
    commitments: string[];
    runtimeContext?: Record<string, any>;
  };
}

interface LeadStage {
  id: string;
  name: string;
  color: string | null;
}

const LEAD_SOURCE_LABELS: Record<string, AppKey> = {
  meta_form: 'webSales.leadDetail.srcMetaForm',
  meta_ctwa: 'webSales.leadDetail.srcMetaCtwa',
  indiamart: 'webSales.leadDetail.srcIndiamart',
  whatsapp: 'webSales.leadDetail.srcWhatsapp',
  instagram: 'webSales.leadDetail.srcInstagram',
  messenger: 'webSales.leadDetail.srcMessenger',
  instagram_comment: 'webSales.leadDetail.srcInstagramComment',
  facebook_comment: 'webSales.leadDetail.srcFacebookComment',
  import: 'webSales.leadDetail.srcImport',
  manual: 'webSales.leadDetail.srcManual',
  sandbox: 'webSales.leadDetail.srcSandbox',
  website: 'webSales.leadDetail.srcWebsite',
  own_website: 'webSales.leadDetail.srcOwnWebsite',
  web_capture: 'webSales.leadDetail.srcWebCapture',
  linkedin: 'webSales.leadDetail.srcLinkedin',
};

export default function LeadDetailPage() {
  const { t } = useT();
  const params = useParams();
  const router = useRouter();
  const agentFlags = useAgentFlags();
  const { telProps } = useDial();
  const queryClient = useQueryClient();
  const { userProfile } = useAuthStore();
  const { canReassign, canNav, userRole, isSuperAdmin } = usePermissions();
  const canUnlockSegment = isSuperAdmin || ['owner', 'admin'].includes(userRole || '');
  // Back returns to where the lead was opened from (a dashboard, Tasks, Leads…).
  const goBack = useBackNav(canNav('leads') ? '/dashboard/leads' : '/dashboard/inbox');
  // Regular agents cannot reassign leads; the default escalation agent may
  // distribute to other agents. Everyone else falls back to a read-only view.
  const isAgent = userProfile?.role === 'agent';
  const leadId = params.id as string;

  const [isEditing, setIsEditing] = useState(false);
  const [activeTab, setActiveTab] = useState<string | null>('ai_insights');
  useMcpHintsTab(activeTab);
  const [productsModalOpened, { open: openProductsModal, close: closeProductsModal }] = useDisclosureState();
  
  // Note Form State
  const [newNoteContent, setNewNoteContent] = useState('');

  // Info Form States
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formValue, setFormValue] = useState<number>(0);
  const [formTags, setFormTags] = useState<string[]>([]);

  // Product Selection State (productId -> quantity)
  const [selectedProducts, setSelectedProducts] = useState<Record<string, number>>({});
  const [productSearch, setProductSearch] = useState('');
  const [debouncedProductSearch] = useDebouncedValue(productSearch, 300);
  const [productCache, setProductCache] = useState<
    Record<string, { id: string; name: string; basePrice: any; currency: string; unit: string }>
  >({});

  // Fetch Users
  const { data: usersList = [] } = useQuery<any[]>({
    queryKey: ['usersList'],
    queryFn: () => api.get('/auth/users'),
  });

  // Fetch Lead Stages (dynamic, per-organization). The pipeline is keyed by
  // stage UUID (stageId), NOT by a hardcoded stage name.
  const { data: leadStagesRaw = [] } = useQuery<LeadStage[]>({
    queryKey: ['leadStages'],
    queryFn: () => api.get('/lead-stages'),
  });
  const dynamicStages = leadStagesRaw.map((s) => ({
    value: s.id,
    label: s.name,
    color: s.color || 'info',
    kind: (s as { kind?: string }).kind,
  }));

  // Server-side catalog search for product interest modal
  const { data: allProductsData, isFetching: productsFetching } = useQuery<any>({
    queryKey: ['products-interest-search', debouncedProductSearch],
    queryFn: () => {
      const params: Record<string, any> = { limit: 40, lite: true, isActive: true };
      if (debouncedProductSearch.trim()) params.search = debouncedProductSearch.trim();
      return api.get('/products', params);
    },
    enabled: productsModalOpened,
    placeholderData: (prev: any) => prev,
  });
  const allProductsList = useMemo(() => allProductsData?.items || [], [allProductsData]);

  useEffect(() => {
    if (!allProductsList.length) return;
    setProductCache((prev) => {
      const next = { ...prev };
      for (const p of allProductsList) {
        next[p.id] = {
          id: p.id,
          name: p.name,
          basePrice: p.basePrice,
          currency: p.currency || 'INR',
          unit: p.unit || '',
        };
      }
      return next;
    });
  }, [allProductsList]);

  const displayProductsList = useMemo(() => {
    const byId = new Map<string, any>();
    for (const id of Object.keys(selectedProducts)) {
      if (productCache[id]) byId.set(id, productCache[id]);
    }
    for (const p of allProductsList) byId.set(p.id, p);
    return Array.from(byId.values());
  }, [allProductsList, selectedProducts, productCache]);

  // Fetch Lead Detail
  const { data: lead, isLoading } = useQuery<LeadDetail>({
    queryKey: ['lead', leadId],
    queryFn: async () => {
      const res = await api.get<LeadDetail>(`/leads/${leadId}`);
      // Initialize form values
      setFormName(res.name);
      setFormEmail(res.email || '');
      setFormPhone(res.phone || '');
      setFormCompany(res.company || '');
      setFormValue(parseFloat(res.value));
      setFormTags(res.tags || []);

      // Initialize selected products
      const prodMap: Record<string, number> = {};
      const cache: Record<string, { id: string; name: string; basePrice: any; currency: string; unit: string }> = {};
      res.interestedProducts.forEach((p) => {
        prodMap[p.productId] = p.quantity;
        cache[p.productId] = {
          id: p.productId,
          name: p.productName,
          basePrice: p.basePrice,
          currency: p.currency,
          unit: p.unit,
        };
      });
      setSelectedProducts(prodMap);
      setProductCache((prev) => ({ ...cache, ...prev }));

      return res;
    },
  });

  const [overrideModalOpened, setOverrideModalOpened] = useState(false);

  const { data: vocabSegments = [] } = useQuery<any[]>({
    queryKey: ['vocabSegments'],
    queryFn: () => api.get('/v1/nurture/vocab/segments'),
  });

  const { data: vocabIntents = [] } = useQuery<any[]>({
    queryKey: ['vocabIntents'],
    queryFn: () => api.get('/v1/nurture/vocab/intents'),
  });

  const { data: vocabStatuses = [] } = useQuery<any[]>({
    queryKey: ['vocabStatuses'],
    queryFn: () => api.get('/v1/nurture/vocab/engagement-statuses'),
  });

  // Manual Override Form State
  const [overrideSegmentId, setOverrideSegmentId] = useState<string | null>(null);
  const [overrideStatusId, setOverrideStatusId] = useState<string | null>(null);
  const [overrideIntentIds, setOverrideIntentIds] = useState<string[]>([]);
  const [overrideState, setOverrideState] = useState<string>('ok');

  // Follow-up edit / send-now
  const [followupModalOpened, setFollowupModalOpened] = useState(false);
  const [fuSubject, setFuSubject] = useState('');
  const [fuMessage, setFuMessage] = useState('');
  const [fuDueAt, setFuDueAt] = useState('');

  const [deletingActivityId, setDeletingActivityId] = useState<string | null>(null);

  function toLocalDatetimeValue(iso: string | null | undefined): string {
    if (!iso) {
      const d = new Date(Date.now() + 30 * 60_000);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function openFollowupEditor() {
    const fu = lead?.nextFollowup;
    setFuSubject(fu?.subject || t('webSales.leadDetail.followUp'));
    setFuMessage(fu?.plannedMessage || '');
    setFuDueAt(toLocalDatetimeValue(fu?.dueAt || lead?.nfdDueAt));
    setFollowupModalOpened(true);
  }

  useEffect(() => {
    if (lead) {
      setOverrideSegmentId(lead.segmentId || null);
      setOverrideStatusId(lead.engagementStatusId || null);
      setOverrideIntentIds(lead.intentIds || []);
      setOverrideState(lead.nurtureDeliveryState || 'ok');
    }
  }, [lead]);

  const overrideMutation = useMutation({
    mutationFn: (updated: any) => api.patch(`/leads/${leadId}/nurture`, updated),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      notifications.show({
        title: t('app.saved'),
        message: t('webSales.leadDetail.nurtureSaved'),
        color: 'success',
      });
      setOverrideModalOpened(false);
    },
    onError: () => {
      notifications.show({
        title: t('app.failed'),
        message: t('webSales.leadDetail.nurtureSaveFailed'),
        color: 'danger',
      });
    },
  });

  const saveFollowupMutation = useMutation({
    mutationFn: async () => {
      const dueAt = new Date(fuDueAt).toISOString();
      if (lead?.nextFollowup?.id) {
        return api.put(`/v1/followups/${lead.nextFollowup.id}`, {
          subject: fuSubject.trim(),
          plannedMessage: fuMessage.trim() || null,
          dueAt,
        });
      }
      return api.post('/v1/followups', {
        leadId,
        type: 'human_initiated',
        subject: fuSubject.trim() || 'Follow-up',
        plannedMessage: fuMessage.trim() || null,
        aiRationale: 'Manually scheduled from lead detail',
        dueAt,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      setFollowupModalOpened(false);
      notifications.show({
        title: t('app.saved'),
        message: t('webSales.leadDetail.followupSaved'),
        color: 'success',
      });
    },
    onError: (err: any) => {
      notifications.show({
        title: t('app.failed'),
        message: err?.response?.data?.message || t('webSales.leadDetail.followupSaveFailed'),
        color: 'danger',
      });
    },
  });

  const forceFollowupMutation = useMutation({
    mutationFn: () =>
      api.post(`/v1/followups/monitor/${leadId}/force`, {
        subject: lead?.nextFollowup?.subject || undefined,
        plannedMessage: lead?.nextFollowup?.plannedMessage || undefined,
        dueAt: new Date().toISOString(),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      notifications.show({
        title: t('webSales.leadDetail.sendingNow'),
        message: t('webSales.leadDetail.sendingNowMsg'),
        color: 'success',
      });
    },
    onError: (err: any) => {
      notifications.show({
        title: t('app.failed'),
        message: err?.response?.data?.message || t('webSales.leadDetail.forceFailed'),
        color: 'danger',
      });
    },
  });


  // Realtime Socket listener
  useEffect(() => {
    const socket = getSocket();
    const handleUpdate = (data: any) => {
      if (data?.id === leadId || data?.leadId === leadId) {
        queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      }
    };

    socket.on('lead:lead:updated', handleUpdate);
    socket.on('lead:stage:updated', handleUpdate);
    socket.on('lead:lead:assigned', handleUpdate);

    return () => {
      socket.off('lead:lead:updated', handleUpdate);
      socket.off('lead:stage:updated', handleUpdate);
      socket.off('lead:lead:assigned', handleUpdate);
    };
  }, [leadId, queryClient]);

  // Lead Update Mutation (Name, Email, etc.)
  const updateMutation = useMutation({
    mutationFn: (updated: any) => api.put(`/leads/${leadId}`, updated),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      setIsEditing(false);
    },
    onError: (err: any) => {
      alert(t('webSales.leadDetail.updateLeadErr', { reason: err.message }));
    },
  });

  // Stage Update Mutation. The backend expects the stage UUID (stageId).
  const updateStageMutation = useMutation({
    mutationFn: (stageId: string) => api.put(`/leads/${leadId}`, { stageId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
    },
    onError: (err: any) => {
      alert(t('webSales.leadDetail.updateStageErr', { reason: err.message }));
    },
  });

  // §10bs: sale amount is required when a lead is won. Visits come from the Ad ROI visit form.
  const [saleModalOpen, setSaleModalOpen] = useState(false);
  const [saleAmount, setSaleAmount] = useState<number | ''>('');

  const openSaleModal = () => {
    const current = Number(lead?.value || 0);
    setSaleAmount(current > 0 ? current : '');
    setSaleModalOpen(true);
  };

  // Mark as Customer Mutation (Won path + customer upsert)
  const markCustomerMutation = useMutation({
    // null = the person chose to skip the amount (S3: recorded as skipped, shown in Sales → To confirm).
    mutationFn: (value: number | null) =>
      api.post<{ lead: LeadDetail; customer: { id: string; name: string } | null }>(
        `/leads/${leadId}/mark-customer`,
        value === null ? { valueSkipped: true } : { value },
      ),
    onSuccess: (res) => {
      setSaleModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      notifications.show({
        title: t('webSales.leadDetail.addedToCustomers'),
        message: res.customer ? (
          <Stack gap={6}>
            <Text size="sm">{t('webSales.leadDetail.nowCustomer', { name: res.customer.name })}</Text>
            <Button size="xs" color="primary" variant="light" onClick={() => router.push(`/dashboard/customers/${res.customer!.id}`)}>
              {t('webSales.leadDetail.viewCustomer')}
            </Button>
          </Stack>
        ) : (
          t('webSales.leadDetail.markedCustomer')
        ),
        color: 'primary',
        autoClose: 8000,
      });
    },
    onError: (err: any) => {
      notifications.show({
        title: t('webSales.leadDetail.markCustomerFailed'),
        message: err?.message || t('app.tryAgain'),
        color: 'danger',
      });
    },
  });

  // Priority Update Mutation
  const updatePriorityMutation = useMutation({
    mutationFn: (priority: string) => api.put(`/leads/${leadId}`, { priority }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  // Assign Mutation
  const assignMutation = useMutation({
    mutationFn: (userId: string | null) => api.put(`/leads/${leadId}/assign`, { userId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  // AI Status Mutation
  const updateAiStatusMutation = useMutation({
    mutationFn: (aiStatus: 'active' | 'paused') => api.put(`/leads/${leadId}/ai-status`, { aiStatus }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
    },
    // e.g. "AI is off for this chat because of the label …" (AI stop labels)
    onError: (err: any) => {
      notifications.show({
        title: t('webSales.leadDetail.aiStatusFailed'),
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
        color: 'danger',
      });
    },
  });

  // Helper: treat all paused variants as paused
  const isAiPaused = lead
    ? lead.aiStatus !== 'active' && !!lead.aiStatus
    : false;

  // Add Note Mutation
  const addNoteMutation = useMutation({
    mutationFn: (content: string) => api.post(`/leads/${leadId}/notes`, { content }),
    onSuccess: () => {
      setNewNoteContent('');
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
    },
    onError: (err: any) => {
      alert(t('webSales.leadDetail.noteErr', { reason: err.message }));
    },
  });

  // Modify Products Mutation
  const updateProductsMutation = useMutation({
    mutationFn: (payload: any) => api.put(`/leads/${leadId}/products`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      closeProductsModal();
    },
  });

  // Delete Mutation
  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/leads/${leadId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      router.push(canNav('leads') ? '/dashboard/leads' : '/dashboard/inbox');
    },
    onError: (err: any) => {
      alert(t('webSales.leadDetail.deleteErr', { reason: err.message }));
    },
  });

  const handleDeleteLead = async () => {
    if (await askConfirm(t('webSales.leadDetail.deleteQ'), { danger: true })) {
      deleteMutation.mutate();
    }
  };

  // Block Mutation (deletes the lead/conversation AND ignores future messages
  // from this number). Used for spam / wrong-number / unwanted contacts.
  const blockMutation = useMutation({
    mutationFn: () => api.post(`/leads/${leadId}/block`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      router.push(canNav('leads') ? '/dashboard/leads' : '/dashboard/inbox');
    },
    onError: (err: any) => {
      alert(t('webSales.leadDetail.blockErr', { reason: err.message }));
    },
  });

  const handleBlockLead = async () => {
    if (
      await askConfirm(t('webSales.leadDetail.blockQ', { phone: lead?.phone ? ` (${lead.phone})` : '' }), { danger: true })
    ) {
      blockMutation.mutate();
    }
  };

  const handleUpdateInfo = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedTags = formTags
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);

    updateMutation.mutate({
      name: formName,
      email: formEmail || null,
      phone: formPhone || null,
      company: formCompany || null,
      value: formValue,
      tags: parsedTags,
    });
  };

  const handleNoteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoteContent.trim()) return;
    addNoteMutation.mutate(newNoteContent);
  };

  const handleToggleProduct = (productId: string) => {
    const updated = { ...selectedProducts };
    if (updated[productId] !== undefined) {
      delete updated[productId];
    } else {
      updated[productId] = 1;
      const fromList = allProductsList.find((p: any) => p.id === productId);
      if (fromList) {
        setProductCache((prev) => ({
          ...prev,
          [productId]: {
            id: fromList.id,
            name: fromList.name,
            basePrice: fromList.basePrice,
            currency: fromList.currency || 'INR',
            unit: fromList.unit || '',
          },
        }));
      }
    }
    setSelectedProducts(updated);
  };

  const handleQtyChange = (productId: string, val: number) => {
    if (selectedProducts[productId] === undefined) return;
    setSelectedProducts({
      ...selectedProducts,
      [productId]: Math.max(1, val),
    });
  };

  const handleSaveProducts = () => {
    const list = Object.entries(selectedProducts).map(([productId, quantity]) => ({
      productId,
      quantity,
    }));
    updateProductsMutation.mutate({ products: list });
  };

  const formatTag = (tag: string) => {
    if (!tag) return '';
    return tag
      .replace(/-/g, ' ')
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const getPriorityColor = (priority: string): BadgeProps['color'] => {
    switch (priority) {
      case 'urgent':
        return 'danger';
      case 'high':
        return 'warning';
      case 'medium':
        return 'caution';
      default:
        return 'neutral';
    }
  };

  if (isLoading) {
    return (
      <Center style={{ height: '300px' }}>
        <Loader color="primary" />
      </Center>
    );
  }

  if (!lead) {
    return <Text>{t('webSales.leadDetail.notFound')}</Text>;
  }

  const currentStage = dynamicStages.find((s) => s.value === lead.stageId);
  const chatInaccessible =
    isAgent &&
    Boolean(lead.assignedUserId) &&
    lead.assignedUserId !== userProfile?.id;

  const aiMemory = lead.aiMemory || {};
  const extractedData = lead.leadState?.extractedData || {};
  const qualification: LeadQualification = lead.qualification || {};

  // Conversation intelligence the AI keeps in ai_memory (not Lead Fields).
  const mergedData = {
    intent: extractedData.intent || aiMemory.intent || null,
    intent_confidence: extractedData.intent_confidence !== undefined ? extractedData.intent_confidence : (aiMemory.intent_confidence || 0),
    buying_signals: aiMemory.buying_signals || 0,
    summary: aiMemory.summary || '',
    competitors: aiMemory.competitors || [],
    objections: aiMemory.objections || { price: null, trust: null, timing: null },
    commitments: aiMemory.commitments || [],
    decision_makers: aiMemory.decision_makers || [],
    last_updated: extractedData.last_updated || aiMemory.last_updated || null,
  };

  return (
    <Stack gap="lg">
      <Modal opened={saleModalOpen} onClose={() => setSaleModalOpen(false)} title={t('webSales.leadDetail.markCustomerTitle')} centered>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webSales.leadDetail.saleAmountHint')}
          </Text>
          <NumberInput
            label={t('webSales.leadDetail.saleAmount')}
            placeholder={t('webSales.leadDetail.eg250000')}
            min={1}
            thousandSeparator=","
            value={saleAmount}
            onChange={(v) => setSaleAmount(typeof v === 'number' ? v : '')}
            required
            data-autofocus
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setSaleModalOpen(false)}>{t('app.cancel')}</Button>
            <Button variant="subtle" color="gray" disabled={markCustomerMutation.isPending} onClick={() => markCustomerMutation.mutate(null)}>
              {t('webSalesValue.markCustomer.skip')}
            </Button>
            <Button
              color="primary"
              loading={markCustomerMutation.isPending}
              disabled={!(typeof saleAmount === 'number' && saleAmount > 0)}
              onClick={() => typeof saleAmount === 'number' && markCustomerMutation.mutate(saleAmount)}
            >
              {t('webSales.leadDetail.markCustomer')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Group>
        <Button variant="subtle" color="neutral" onClick={goBack}>
          {hasBackNav()
            ? `\u2190 ${t('app.back')}`
            : canNav('leads')
              ? `\u2190 ${t('webSales.leadDetail.backToLeads')}`
              : `\u2190 ${t('webSales.leadDetail.backToInbox')}`}
        </Button>
      </Group>

      {lead.aiStatus === 'paused_by_system' && (
        <Alert color="danger" title={`🚨 ${t('webSales.leadDetail.needsAttention')}`} variant="light" style={{ border: '1px solid var(--mantine-color-danger-outline)' }}>
          <Group justify="space-between">
            <Text size="sm" fw={500}>{lead.aiPauseReason || t('webSales.leadDetail.aiEscalated')}</Text>
            <Group gap="sm">
              <Button color="danger" size="xs" onClick={() => updateAiStatusMutation.mutate('paused')}>
                {t('webSales.leadDetail.takeOver')}
              </Button>
              <Button color="danger" variant="outline" size="xs" onClick={() => {
                if (chatInaccessible) {
                  notifications.show({
                    color: 'warning',
                    message: t('webSales.leadDetail.chatInaccessible', { name: lead.assignedUserName || t('webSales.leadDetail.anotherAgent') }),
                  });
                  return;
                }
                router.push(`/dashboard/inbox?conversationId=${lead.conversationId}`);
              }}>
                {t('webSales.leadDetail.goToInbox')} →
              </Button>
            </Group>
          </Group>
        </Alert>
      )}

      {lead.aiStatus === 'paused_by_human' && (
        <Alert color="caution" title={`⏸️ ${t('webSales.leadDetail.pausedByYou')}`} variant="light" style={{ border: '1px solid var(--mantine-color-caution-outline)' }}>
          <Group justify="space-between">
            <Text size="sm" c="dimmed">{lead.aiPauseReason || t('webSales.leadDetail.manuallyPaused')}</Text>
            <Button color="caution" size="xs" onClick={() => updateAiStatusMutation.mutate('active')}>
              ▶️ {t('webSales.escalations.resumeAi')}
            </Button>
          </Group>
        </Alert>
      )}

      {/* HEADER SECTION */}
      <Group justify="space-between" align="center">
        <Stack gap={4}>
          <Group gap="sm">
            <Title order={2}>
              {lead.name}
            </Title>
            <StageBadge stageColor={currentStage?.color} stageName={currentStage?.label || lead.stage} stageKind={lead.stageKind} variant="filled">
              {currentStage?.label || lead.stage || '—'}
            </StageBadge>
            <Badge color={getPriorityColor(lead.priority)} variant="light">
              {t(`webSales.leadDetail.prio_${lead.priority}` as AppKey)}
            </Badge>
            {lead.source && (
              <Badge color="neutral" variant="outline" title={t('webSales.leadDetail.whereFrom')}>
                {LEAD_SOURCE_LABELS[lead.source] ? t(LEAD_SOURCE_LABELS[lead.source]) : lead.source}
              </Badge>
            )}
            {(lead.dealSequence || 1) > 1 && (
              <Badge color="primary" variant="light">
                {t('webSales.customers.dealN', { n: lead.dealSequence ?? 1 })}
              </Badge>
            )}
            {lead.customerId && (
              <Badge
                color="primary"
                variant="outline"
                style={{ cursor: 'pointer' }}
                onClick={() => router.push(`/dashboard/customers/${lead.customerId}`)}
              >
                👤 {t('webSales.leadDetail.viewCustomerBadge')}
              </Badge>
            )}
            {(() => {
              const ctx = lead.leadState?.runtimeContext || {};
              const mode = ctx.salesMode || 'qualifying';
              const parked = ctx.parkedForLater === true || mode === 'nurturing';
              const modeConfig: Record<string, { label: string; color: string }> = {
                qualifying: { label: t('webSales.leadDetail.modeQualifying'), color: 'info' },
                closing: { label: t('webSales.leadDetail.modeClosing'), color: 'primary' },
                nurturing: { label: t('webSales.leadDetail.modeParked'), color: 'primary' },
                human_owned: { label: t('webSales.leadDetail.modeHuman'), color: 'warning' },
              };
              const conf = modeConfig[mode] || modeConfig.qualifying;
              return (
                <>
                  <Badge color={conf.color} variant="light">
                    {parked ? t('webSales.leadDetail.modeParked') : conf.label}
                  </Badge>
                  {parked && (ctx.parkedUntilHint || ctx.parkedUntil) && (
                    <Badge color="neutral" variant="outline">
                      {t('webSales.leadDetail.followUp')}: {ctx.parkedUntilHint || String(ctx.parkedUntil).slice(0, 10)}
                    </Badge>
                  )}
                </>
              );
            })()}
          </Group>
          {lead.company && <Text size="sm" c="dimmed">🏢 {t('webSales.customers.company')}: {lead.company}</Text>}
          <Group gap="md" mt={2} wrap="wrap">
            {lead.phone && (
              <Text size="sm" c="var(--color-text-primary)" style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                📞 {lead.phone}
              </Text>
            )}
            {lead.email && (
              <Text size="sm" c="var(--color-text-secondary)" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                ✉️ {lead.email}
              </Text>
            )}
            {qualification.city?.value && (
              <Text size="sm" c="var(--color-text-secondary)" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                📍 {qualification.city.value}
              </Text>
            )}
          </Group>
        </Stack>

        {!isEditing ? (
          <Stack gap="sm">
            {lead.funnel && (
              <Group gap="xs">
                <Text size="xs" c="dimmed" fw={600} tt="uppercase">{t('webSales.leadDetail.funnel')}</Text>
                {[
                  { label: t('webSales.leadDetail.fQualified'), at: lead.funnel.qualifiedAt, extra: '' },
                  {
                    label: lead.funnel.visitCount > 1 ? `${t('webSales.leadDetail.fVisited')} ×${lead.funnel.visitCount}` : t('webSales.leadDetail.fVisited'),
                    at: lead.funnel.firstVisitAt,
                    extra: '',
                  },
                  {
                    label: t('webSales.leadDetail.fWon'),
                    at: lead.funnel.wonAt,
                    extra: lead.funnel.saleValue ? ` · ₹${lead.funnel.saleValue.toLocaleString('en-IN')}` : '',
                  },
                ].map((step) => (
                  <Badge
                    key={step.label}
                    variant={step.at ? 'light' : 'outline'}
                    color={step.at ? 'primary' : 'neutral'}
                    style={{ textTransform: 'none', opacity: step.at ? 1 : 0.7 }}
                  >
                    {step.at
                      ? `✓ ${step.label} ${new Date(step.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}${step.extra}`
                      : `○ ${step.label}`}
                  </Badge>
                ))}
              </Group>
            )}
            {chatInaccessible && (
              <Alert color="warning" variant="light" title={t('webSales.leadDetail.chatInaccessibleTitle')}>
                {t('webSales.leadDetail.chatInaccessibleBody', { name: lead.assignedUserName || t('webSales.leadDetail.anotherAgent') })}
              </Alert>
            )}
            <Group>
            <AskAgentButton leadId={leadId} />
            {lead.phone ? (
              <Button
                {...telProps({
                  phone: lead.phone,
                  leadId: lead.id,
                  name: lead.name,
                  conversationId: lead.conversationId,
                  source: 'lead_header',
                  surface: 'lead',
                })}
                color="success"
                variant="light"
                leftSection={<IconPhoneCall size={16} />}
              >
                {t('app.call')}
              </Button>
            ) : null}
            {lead.conversationId && !chatInaccessible && (
              <Button color="primary" variant="light" onClick={() => router.push(`/dashboard/inbox?conversationId=${lead.conversationId}`)}>
                {t('webSales.leads.viewConversation')}
              </Button>
            )}
            {!(lead.stageKind === 'won' && lead.customerId) && (
              <Button
                color="primary"
                variant="light"
                loading={markCustomerMutation.isPending}
                onClick={openSaleModal}
              >
                {t('webSales.leadDetail.markCustomer')}
              </Button>
            )}
            <Button color="warning" variant="subtle" onClick={handleBlockLead} loading={blockMutation.isPending}>
              {t('webSales.leadDetail.blockContact')}
            </Button>
            <Button color="danger" variant="subtle" onClick={handleDeleteLead} loading={deleteMutation.isPending}>
              {t('webSales.leadDetail.deleteLead')}
            </Button>
            <Button
              color="primary"
              onClick={() => {
                setIsEditing(true);
                setActiveTab('deal_details');
              }}
            >
              {t('webSales.leadDetail.editInfo')}
            </Button>
            </Group>
          </Stack>
        ) : (
          <Group>
            <Text size="sm" c="dimmed">
              {t('webSales.leadDetail.editingIn')}
            </Text>
            <Button variant="outline" color="neutral" onClick={() => setIsEditing(false)}>
              {t('app.cancel')}
            </Button>
          </Group>
        )}
      </Group>

      <ActionButtonsBar place="lead" ctx={{ leadId }} />

      <SimpleGrid cols={{ base: 1, md: 3 }} spacing="lg">
        {/* LEFT COLUMN: Lead Information, Products, Activity timeline */}
        <Box style={{ gridColumn: 'span 2' }}>
          <Tabs
            value={activeTab}
            onChange={setActiveTab}
            color="primary"
            styles={{
            root: { width: '100%' },
            tab: { fontWeight: 600, fontSize: '13px' },
            panel: { paddingTop: '16px' }
          }}>
            <Tabs.List mb="md">
              <Tabs.Tab value="ai_insights" leftSection={<IconRobot size={16} />}>{t('webSales.leadDetail.tabAi')}</Tabs.Tab>
              <Tabs.Tab value="deal_details" leftSection={<IconFileInvoice size={16} />}>{t('webSales.leadDetail.tabDeal')}</Tabs.Tab>
              <Tabs.Tab value="timeline" leftSection={<IconActivity size={16} />}>{t('webSales.leadDetail.tabTimeline')}</Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="ai_insights">
              <Stack gap="lg">
                <LeadScrapingdogCard leadId={leadId} />
                {agentFlags.on ? (
                  <AgentPanel
                    key={lead.id}
                    variant="lead"
                    ctx={{ leadId: lead.id, conversationId: lead.conversationId, surface: 'lead', leadName: lead.name }}
                  />
                ) : null}
                {/* 1. Quick Stats Banner: Closure Likelihood & Intent Badge */}
                <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
                    {/* Progress Ring / Gauge */}
                    <Group gap="md" align="center" wrap="nowrap">
                      <RingProgress
                        size={80}
                        roundCaps
                        thickness={8}
                        sections={[{ value: mergedData.buying_signals, color: mergedData.buying_signals >= 70 ? 'success' : mergedData.buying_signals >= 40 ? 'caution' : 'info' }]}
                        label={
                          <Center>
                            <Text size="xs" fw={700}>{mergedData.buying_signals}%</Text>
                          </Center>
                        }
                      />
                      <Stack gap={2}>
                        <Text size="xs" fw={700} c="dimmed" style={{ letterSpacing: '0.5px' }} tt="uppercase">{t('webSales.leadDetail.closureLikelihood')}</Text>
                        <Text size="md" fw={700}>{mergedData.buying_signals >= 70 ? `${t('webSales.leadDetail.hotDeal')} 🔥` : mergedData.buying_signals >= 40 ? `${t('webSales.leadDetail.warmLead')} ⚡` : `${t('webSales.leadDetail.coldLead')} ❄️`}</Text>
                        <Text size="xs" c="dimmed">{t('webSales.leadDetail.basedOnAi')}</Text>
                      </Stack>
                    </Group>

                    {/* Intent / Ingestion status */}
                    <Stack gap="xs" justify="center">
                      <Box>
                        <Text size="xs" fw={700} c="dimmed" style={{ letterSpacing: '0.5px' }} tt="uppercase">{t('webSales.leadDetail.dialogueIntent')}</Text>
                        <Group gap="xs" mt={4}>
                          <Badge
                            size="md"
                            variant="filled"
                            color={
                              mergedData.intent?.toLowerCase() === 'high' || mergedData.intent?.toLowerCase() === 'trust' ? 'success' :
                              mergedData.intent?.toLowerCase() === 'medium' || mergedData.intent?.toLowerCase() === 'qualified' ? 'info' :
                              mergedData.intent?.toLowerCase() === 'faq' ? 'caution' : 'neutral'
                            }
                          >
                            {mergedData.intent || t('app.unknown').toUpperCase()}
                          </Badge>
                          {mergedData.intent_confidence > 0 && (
                            <Text size="xs" fw={600} c="dimmed">
                              ({t('webSales.leadDetail.confidence', { n: Math.round(mergedData.intent_confidence * 100) })})
                            </Text>
                          )}
                        </Group>
                      </Box>
                      
                      {mergedData.last_updated && (
                        <Text size="10px" c="dimmed">
                          {t('webSales.leadDetail.lastUpdated', { time: new Date(mergedData.last_updated).toLocaleString() })}
                        </Text>
                      )}
                    </Stack>
                  </SimpleGrid>
                </Card>

                {/* 2. Rolling Summary Card */}
                <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                  <Stack gap="xs">
                    <Group gap="xs">
                      <IconRobot size={18} color="var(--mantine-color-primary-6)" />
                      <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.aiSummary')}</Text>
                    </Group>
                    
                    {mergedData.summary ? (
                      <Paper
                        p="md"
                        radius="sm"
                        style={{
                          background: 'color-mix(in srgb, var(--mantine-color-primary-6) 8%, transparent)',
                          borderLeft: '4px solid var(--mantine-color-primary-6)',
                          borderRadius: '4px',
                        }}
                      >
                        <Text size="sm" style={{ lineHeight: '1.6', fontStyle: 'italic' }}>
                          "{mergedData.summary}"
                        </Text>
                      </Paper>
                    ) : (
                      <Text size="xs" c="dimmed" style={{ fontStyle: 'italic' }}>
                        {t('webSales.leadDetail.noSummary')}
                      </Text>
                    )}
                  </Stack>
                </Card>

                {/* Leadhood's own sign-up leads: the new customer's setup progress */}
                {lead.customerData?.signupOrgId ? (
                  <LeadOnboardingCard leadId={leadId} onboarding={lead.customerData?.onboarding ?? null} />
                ) : null}

                {/* 3. Lead details (Lead Fields) + qualification row, editable */}
                <LeadFieldsCard
                  leadId={leadId}
                  leadFields={lead.leadFields || []}
                  fieldConflicts={lead.fieldConflicts || []}
                  qualification={qualification}
                  columns={{ name: lead.name, phone: lead.phone, email: lead.email, company: lead.company }}
                >
                  {mergedData.decision_makers.length > 0 && (
                    <Group gap="xs" wrap="wrap">
                      <IconUsers size={16} color="var(--mantine-color-primary-6)" />
                      <Text size="10px" fw={700} c="dimmed" style={{ letterSpacing: '0.5px' }} tt="uppercase">{t('webSales.leadDetail.decisionMakers')}</Text>
                      {mergedData.decision_makers.map((dm: string) => (
                        <Badge key={dm} variant="light" size="xs" color="primary">{dm}</Badge>
                      ))}
                    </Group>
                  )}
                </LeadFieldsCard>

                {/* 4. Sales Intelligence Section (Objections & Commitments) */}
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                  {/* Objections Card */}
                  <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                    <Stack gap="sm">
                      <Group gap="xs">
                        <IconAlertCircle size={18} color="var(--mantine-color-danger-6)" />
                        <Text size="sm" fw={700} c="danger" tt="uppercase">{t('webSales.leadDetail.objections')}</Text>
                      </Group>

                      {Object.values(mergedData.objections).some((v) => v !== null && v !== '') ? (
                        <Stack gap="xs">
                          {mergedData.objections.price && (
                            <Paper p="xs" radius="xs" style={{ background: 'color-mix(in srgb, var(--mantine-color-danger-6) 8%, transparent)', borderLeft: '3px solid var(--mantine-color-danger-6)' }}>
                              <Text size="xs" fw={700} c="danger">{t('webSales.leadDetail.priceObj')}</Text>
                              <Text size="xs" mt={2}>{mergedData.objections.price}</Text>
                            </Paper>
                          )}
                          {mergedData.objections.trust && (
                            <Paper p="xs" radius="xs" style={{ background: 'color-mix(in srgb, var(--mantine-color-danger-6) 8%, transparent)', borderLeft: '3px solid var(--mantine-color-danger-6)' }}>
                              <Text size="xs" fw={700} c="danger">{t('webSales.leadDetail.trustObj')}</Text>
                              <Text size="xs" mt={2}>{mergedData.objections.trust}</Text>
                            </Paper>
                          )}
                          {mergedData.objections.timing && (
                            <Paper p="xs" radius="xs" style={{ background: 'color-mix(in srgb, var(--mantine-color-danger-6) 8%, transparent)', borderLeft: '3px solid var(--mantine-color-danger-6)' }}>
                              <Text size="xs" fw={700} c="danger">{t('webSales.leadDetail.timingObj')}</Text>
                              <Text size="xs" mt={2}>{mergedData.objections.timing}</Text>
                            </Paper>
                          )}
                        </Stack>
                      ) : (
                        <Text size="xs" c="dimmed" style={{ fontStyle: 'italic' }}>
                          {t('webSales.leadDetail.noObjections')}
                        </Text>
                      )}
                    </Stack>
                  </Card>

                  {/* Commitments & Competitors Card */}
                  <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                    <Stack gap="sm">
                      {/* Commitments */}
                      <Stack gap="xs">
                        <Group gap="xs">
                          <IconCheck size={18} color="var(--mantine-color-success-6)" />
                          <Text size="sm" fw={700} c="success" tt="uppercase">{t('webSales.leadDetail.commitments')}</Text>
                        </Group>
                        
                        {mergedData.commitments.length > 0 ? (
                          <Stack gap={4}>
                            {mergedData.commitments.map((com: string, i: number) => (
                              <Group key={i} gap="xs" align="flex-start" wrap="nowrap">
                                <IconCheck size={14} color="success" style={{ marginTop: '2px', flexShrink: 0 }} />
                                <Text size="xs">{com}</Text>
                              </Group>
                            ))}
                          </Stack>
                        ) : (
                          <Text size="xs" c="dimmed" style={{ fontStyle: 'italic' }}>
                            {t('webSales.leadDetail.noCommitments')}
                          </Text>
                        )}
                      </Stack>

                      <Divider my="xs" />

                      {/* Competitors */}
                      <Stack gap="xs">
                        <Text size="xs" fw={700} c="dimmed" tt="uppercase">{t('webSales.leadDetail.competitors')}</Text>
                        {mergedData.competitors.length > 0 ? (
                          <Group gap="xs">
                            {mergedData.competitors.map((comp: string) => (
                              <Badge key={comp} color="neutral" variant="outline" size="xs">
                                {comp}
                              </Badge>
                            ))}
                          </Group>
                        ) : (
                          <Text size="xs" c="dimmed" style={{ fontStyle: 'italic' }}>
                            {t('webSales.leadDetail.noCompetitors')}
                          </Text>
                        )}
                      </Stack>
                    </Stack>
                  </Card>
                </SimpleGrid>

                {/* 4. Nurture Taxonomy Card */}
                <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                  <Stack gap="sm">
                    <Group justify="space-between">
                      <Group gap="xs">
                        <IconChecklist size={18} color="var(--mantine-color-primary-6)" />
                        <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.nurture')}</Text>
                      </Group>
                      <Button
                        size="xs"
                        variant="subtle"
                        color="primary"
                        onClick={() => setOverrideModalOpened(true)}
                      >
                        {t('webSales.leadDetail.manualOverride')}
                      </Button>
                    </Group>

                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                      <Stack gap="xs">
                        <Group justify="space-between">
                          <Text size="xs" fw={700} c="dimmed" tt="uppercase">{t('webSales.leadDetail.segment')}</Text>
                          <Group gap={6}>
                            <Badge color="info" variant="light" style={{ textTransform: 'none' }}>
                              {lead?.segment?.label || t('webSales.leadDetail.unclassified')}
                              {lead?.segment?.review === 'provisional' ? ` · ${t('webSales.leadDetail.segmentLikely')}` : ''}
                              {lead?.segment?.review === 'conflict' && lead.segment.aiSuggestion
                                ? ` · ${t('webSales.leadDetail.segmentConflict', { label: lead.segment.aiSuggestion.label ?? lead.segment.aiSuggestion.slug })}`
                                : ''}
                            </Badge>
                            {lead?.segment?.source === 'human' && (
                              <Badge variant="outline" color="neutral" leftSection={<IconLock size={10} />} style={{ textTransform: 'none' }}>
                                {t('webSales.leadDetail.segmentByStaff')}
                              </Badge>
                            )}
                          </Group>
                        </Group>
                        {lead?.segment?.evidence && (
                          <Text size="xs" c="dimmed" lineClamp={2}>
                            {t('webSales.leadDetail.segmentEvidence')}: {lead.segment.evidence}
                          </Text>
                        )}
                        {lead?.segment?.lastCheckFailedAt && (
                          <Text size="xs" c="dimmed">{t('webSales.leadDetail.segmentCheckFailed')}</Text>
                        )}
                        {lead?.segment?.phoneMismatchAt && (
                          <Text size="xs" c="warning">{t('webSales.leadDetail.segmentPhoneMismatch')}</Text>
                        )}
                        {lead?.segment?.review === 'conflict' && lead.segment.aiSuggestion && (
                          <Text size="xs" c="dimmed">
                            {t('webSales.leadDetail.segmentConflictHint', {
                              signal: lead.segment.label,
                              label: lead.segment.aiSuggestion.label ?? lead.segment.aiSuggestion.slug,
                              confidence: lead.segment.aiSuggestion.confidence.toFixed(2),
                            })}
                          </Text>
                        )}
                        {lead?.segment && (lead.segment.review || lead.segment.source === 'human') && (
                          <Group gap={6}>
                            {lead.segment.review === 'conflict' && lead.segment.aiSuggestion && (
                              <Button
                                size="compact-xs"
                                variant="light"
                                color="success"
                                loading={overrideMutation.isPending}
                                onClick={() => overrideMutation.mutate({ segmentId: lead.segment!.aiSuggestion!.segmentId })}
                              >
                                {t('webSales.leadDetail.segmentAcceptAi')}
                              </Button>
                            )}
                            {lead.segment.review === 'conflict' && (
                              <Button
                                size="compact-xs"
                                variant="light"
                                loading={overrideMutation.isPending}
                                onClick={() => overrideMutation.mutate({ dismissConflict: true })}
                              >
                                {t('webSales.leadDetail.segmentKeep')}
                              </Button>
                            )}
                            {lead.segment.review === 'provisional' && (
                              <Button
                                size="compact-xs"
                                variant="light"
                                color="success"
                                loading={overrideMutation.isPending}
                                onClick={() => overrideMutation.mutate({ segmentId: lead.segment!.id })}
                              >
                                {t('webSales.leads.confirm')}
                              </Button>
                            )}
                            {lead.segment.source !== 'human' && (
                              <Button
                                size="compact-xs"
                                variant="light"
                                color="danger"
                                loading={overrideMutation.isPending}
                                onClick={() => overrideMutation.mutate({ rejectSegment: true })}
                              >
                                {t('webSales.leadDetail.segmentNotThis')}
                              </Button>
                            )}
                            {lead.segment.source === 'human' && canUnlockSegment && (
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                loading={overrideMutation.isPending}
                                onClick={() => overrideMutation.mutate({ unlockSegment: true })}
                              >
                                {t('webSales.leadDetail.segmentUnlock')}
                              </Button>
                            )}
                          </Group>
                        )}
                        <Group justify="space-between">
                          <Text size="xs" fw={700} c="dimmed" tt="uppercase">{t('webSales.leadDetail.engagement')}</Text>
                          <Badge color="primary" variant="light">
                            {lead?.engagementStatus?.label || t('webSales.leadDetail.newInbound')}
                          </Badge>
                        </Group>
                        <Box>
                          <Text size="xs" fw={700} c="dimmed" mb={4} tt="uppercase">{t('webSales.leadDetail.intents')}</Text>
                          {lead?.intents && lead.intents.length > 0 ? (
                            <Group gap="xs">
                              {lead.intents.map((int: any) => (
                                <Badge key={int.id} color="purple" variant="outline" size="xs">
                                  {int.label}
                                </Badge>
                              ))}
                            </Group>
                          ) : (
                            <Text size="xs" c="dimmed" style={{ fontStyle: 'italic' }}>{t('webSales.leadDetail.noIntents')}</Text>
                          )}
                        </Box>
                      </Stack>

                      <Stack gap="xs">
                        <Group justify="space-between">
                          <Text size="xs" fw={700} c="dimmed" tt="uppercase">{t('webSales.leadDetail.nfd')}</Text>
                          <Text size="xs" style={{ fontWeight: 600 }}>
                            {lead?.nfdDueAt ? new Date(lead.nfdDueAt).toLocaleString() : t('webSales.leadDetail.notScheduled')}
                          </Text>
                        </Group>
                        <Group justify="space-between">
                          <Text size="xs" fw={700} c="dimmed" tt="uppercase">{t('webSales.leadDetail.deliveryState')}</Text>
                          {lead?.nurtureDeliveryState === 'window_blocked' ? (
                            <Badge color="warning" variant="filled" size="xs">
                              {t('webSales.leadDetail.windowExpired')}
                            </Badge>
                          ) : lead?.nurtureDeliveryState === 'human_required' ? (
                            <Badge color="danger" variant="filled" size="xs">
                              {t('webSales.leadDetail.needsHuman')}
                            </Badge>
                          ) : (
                            <Badge color="success" variant="light" size="xs">
                              {t('webSales.leadDetail.activeAutomation')}
                            </Badge>
                          )}
                        </Group>
                      </Stack>
                    </SimpleGrid>

                    {lead?.nurtureSummary && (lead.nurtureSummary.who || lead.nurtureSummary.wants || lead.nurtureSummary.stuck) && (
                      <Paper p="sm" radius="xs" style={{ background: 'var(--color-bg-hover)', borderLeft: '3px solid var(--mantine-color-primary-6)' }}>
                        <Text size="xs" fw={700} c="primary" mb={6}>{t('webSales.leadDetail.nurtureSummary')}</Text>
                        <Stack gap={4}>
                          {lead.nurtureSummary.who && (
                            <Text size="xs"><Text span fw={700} c="dimmed">{t('webSales.leadDetail.who')} </Text>{lead.nurtureSummary.who}</Text>
                          )}
                          {lead.nurtureSummary.wants && (
                            <Text size="xs"><Text span fw={700} c="dimmed">{t('webSales.leadDetail.wants')} </Text>{lead.nurtureSummary.wants}</Text>
                          )}
                          {lead.nurtureSummary.stuck && (
                            <Text size="xs"><Text span fw={700} c="dimmed">{t('webSales.leadDetail.stuck')} </Text>{lead.nurtureSummary.stuck}</Text>
                          )}
                        </Stack>
                      </Paper>
                    )}
                  </Stack>
                </Card>

                {/* 5. Scheduled Follow-up (editable + send now) */}
                <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                  <Stack gap="sm">
                    <Group justify="space-between" align="flex-start">
                      <Group gap="xs">
                        <IconClock size={18} color="var(--mantine-color-primary-6)" />
                        <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.scheduledFu')}</Text>
                      </Group>
                      <Group gap="xs">
                        <Button
                          size="xs"
                          variant="light"
                          color="primary"
                          leftSection={<IconEdit size={14} />}
                          onClick={openFollowupEditor}
                        >
                          {lead.nextFollowup ? t('app.edit') : t('webSales.leadDetail.schedule')}
                        </Button>
                        <Button
                          size="xs"
                          variant="filled"
                          color="warning"
                          leftSection={<IconSend size={14} />}
                          loading={forceFollowupMutation.isPending}
                          onClick={() => forceFollowupMutation.mutate()}
                        >
                          {t('webSales.leadDetail.sendNow')}
                        </Button>
                      </Group>
                    </Group>

                    <Group justify="space-between">
                      <Text size="xs" fw={700} c="dimmed" tt="uppercase">{t('webSales.calls.when')}</Text>
                      <Text size="sm" fw={600}>
                        {(lead.nextFollowup?.dueAt || lead.nfdDueAt)
                          ? new Date(lead.nextFollowup?.dueAt || lead.nfdDueAt!).toLocaleString()
                          : t('webSales.leadDetail.notScheduled')}
                      </Text>
                    </Group>

                    {lead.nextFollowup?.subject && (
                      <Box>
                        <Text size="xs" fw={700} c="dimmed" mb={4} tt="uppercase">{t('webSales.leadDetail.subjectNext')}</Text>
                        <Paper p="sm" radius="xs" style={{ background: 'var(--color-bg-hover)', borderLeft: '3px solid var(--mantine-color-primary-6)' }}>
                          <Text size="xs" style={{ fontWeight: 500 }}>{lead.nextFollowup.subject}</Text>
                        </Paper>
                      </Box>
                    )}

                    {lead.nextFollowup?.plannedMessage && (
                      <Box>
                        <Text size="xs" fw={700} c="dimmed" mb={4}>
                          {t('webSales.leadDetail.plannedMsg')}
                        </Text>
                        <Paper p="sm" radius="md" style={{ background: 'var(--color-bg-subtle)', border: '1px solid var(--color-border-default)' }}>
                          <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
                            {lead.nextFollowup.plannedMessage}
                          </Text>
                        </Paper>
                      </Box>
                    )}

                    {!lead.nextFollowup && !lead.nfdDueAt && (
                      <Text size="xs" c="dimmed" fs="italic">
                        {t('webSales.leadDetail.noFollowup')}
                      </Text>
                    )}

                    {lead.nextFollowup?.aiRationale && (
                      <Text size="10px" c="dimmed">{t('webSales.leadDetail.why')} {lead.nextFollowup.aiRationale}</Text>
                    )}
                  </Stack>
                </Card>

                {/* 5b. Customer file (chat brain v3 P5): what the AI knows, with source and standing */}
                <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                  <Stack gap="sm">
                    <Text size="sm" fw={700} c="primary">{t('webCustomerFile.title')}</Text>
                    <CustomerFilePanel leadId={lead.id} refreshKey={lead.updatedAt} />
                  </Stack>
                </Card>

                {/* 5c. Episodes (chat brain v3 P7): prepared while away, customers like you, past conversations */}
                <EpisodesPanel leadId={lead.id} />

                {/* 6. AI state (new engine, §10ay) */}
                <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                  <Stack gap="sm">
                    <Text size="sm" fw={700} c="primary">AI</Text>
                    <LeadAiPanel leadId={lead.id} refreshKey={lead.updatedAt} />
                    {lead.leadState && (
                      <Accordion variant="contained" radius="sm">
                        <Accordion.Item value="raw">
                          <Accordion.Control>
                            <Text size="xs" c="dimmed">{t('webSales.leadDetail.rawAi')}</Text>
                          </Accordion.Control>
                          <Accordion.Panel>
                            <CanonicalStateViewer leadState={lead.leadState as any} />
                          </Accordion.Panel>
                        </Accordion.Item>
                      </Accordion>
                    )}
                  </Stack>
                </Card>
              </Stack>
            </Tabs.Panel>

            <Tabs.Panel value="deal_details">
              <Stack gap="lg">
                {/* INFORMATION CARD / FORM */}
                {isEditing ? (
                  <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                    <form onSubmit={handleUpdateInfo}>
                      <Stack gap="md">
                        <Title order={4}>{t('webSales.leadDetail.editContact')}</Title>
                        <TextInput
                          label={t('webSales.leadDetail.contactName')}
                          value={formName}
                          onChange={(e) => setFormName(e.currentTarget.value)}
                          required
                        />

                        <Group grow>
                          <TextInput
                            label={t('webSales.customers.email')}
                            value={formEmail}
                            onChange={(e) => setFormEmail(e.currentTarget.value)}
                          />
                          <TextInput
                            label={t('app.phone')}
                            value={formPhone}
                            onChange={(e) => setFormPhone(e.currentTarget.value)}
                          />
                        </Group>

                        <Group grow>
                          <TextInput
                            label={t('webSales.customers.company')}
                            value={formCompany}
                            onChange={(e) => setFormCompany(e.currentTarget.value)}
                          />
                          <NumberInput
                            label={t('webSales.leadDetail.dealValue')}
                            value={formValue}
                            onChange={(val) => setFormValue(Number(val))}
                            min={0}
                          />
                        </Group>

                        <TagPicker value={formTags} onChange={setFormTags} />

                        <Group justify="flex-end" mt="md">
                          <Button variant="outline" color="neutral" onClick={() => setIsEditing(false)}>
                            {t('app.cancel')}
                          </Button>
                          <Button type="submit" color="primary" loading={updateMutation.isPending}>
                            {t('webSales.leadDetail.saveDetails')}
                          </Button>
                        </Group>
                      </Stack>
                    </form>
                  </Card>
                ) : (
                  <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                    <Stack gap="sm">
                      <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.customerDetails')}</Text>
                      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                        <Box>
                          <Text size="xs" c="dimmed">{t('webSales.leadDetail.contactName')}</Text>
                          <Text fw={600}>{lead.name}</Text>
                        </Box>
                        <Box>
                          <Text size="xs" c="dimmed">{t('webSales.customers.company')}</Text>
                          <Text fw={600}>{lead.company || '—'}</Text>
                        </Box>
                        <Box>
                          <Text size="xs" c="dimmed">{t('webSales.leadDetail.phoneNumber')}</Text>
                          <Text fw={600}>{lead.phone || '—'}</Text>
                        </Box>
                        <Box>
                          <Text size="xs" c="dimmed">{t('webSales.leadDetail.emailAddress')}</Text>
                          <Text fw={600}>{lead.email || '—'}</Text>
                        </Box>
                        <Box>
                          <Text size="xs" c="dimmed">{t('webSales.leadDetail.estimatedValue')}</Text>
                          {parseFloat(lead.value) > 0 ? (
                            <Text fw={700} c="success">₹{parseFloat(lead.value).toLocaleString('en-IN')}</Text>
                          ) : (
                            <Text c="dimmed">—</Text>
                          )}
                        </Box>
                      </SimpleGrid>
                      
                      {lead.tags && lead.tags.length > 0 && (
                        <Group gap="xs" mt="xs">
                          <Text size="xs" c="dimmed">{t('webSales.leadDetail.tags')}</Text>
                          {lead.tags.map((tag) => (
                            <Badge key={tag} variant="light" color="neutral" size="xs" radius="xl" style={{ textTransform: 'none', fontWeight: 500 }}>
                              {formatTag(tag)}
                            </Badge>
                          ))}
                        </Group>
                      )}
                    </Stack>
                  </Card>
                )}

                {/* PRODUCT INTERESTS CARD */}
                <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                  <Stack gap="md">
                    <Group justify="space-between" align="center">
                      <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.interestedProducts')}</Text>
                      <Button size="xs" variant="outline" color="primary" onClick={openProductsModal}>
                        {t('webSales.leadDetail.manageProducts')}
                      </Button>
                    </Group>

                    {lead.interestedProducts?.length === 0 ? (
                      <Text size="xs" c="dimmed">{t('webSales.leadDetail.noProducts')}</Text>
                    ) : (
                      <Table verticalSpacing="xs" horizontalSpacing="xs">
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                            <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.enquiries.product')}</th>
                            <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.leadDetail.unitPrice')}</th>
                            <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.leadDetail.qtyType')}</th>
                            <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.leadDetail.subtotal')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {lead.interestedProducts.map((p) => {
                            const price = parseFloat(p.basePrice);
                            const subtotal = price * p.quantity;
                            return (
                              <tr key={p.productId} style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                                <td style={{ fontSize: '13px', color: 'var(--color-text-primary)' }}>{p.productName}</td>
                                <td style={{ fontSize: '13px', color: 'var(--color-text-primary)' }}>{p.currency} {price.toLocaleString()}</td>
                                <td style={{ fontSize: '13px', color: 'var(--color-text-primary)' }}>{p.quantity} x {p.unit}</td>
                                <td style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{p.currency} {subtotal.toLocaleString()}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </Table>
                    )}
                  </Stack>
                </Card>

                <LeadEnquiriesCard
                  leadId={leadId}
                  enquiries={lead.enquiries || []}
                />

                <LeadCartsCard leadId={leadId} />

                <LeadProformasCard leadId={leadId} />

                <SalesHistoryCard leadId={leadId} leadLabel={lead.name} />

                {/* M0: what Meta knows about this lead (owner / admin / manager). */}
                {userProfile?.organizationId && (isSuperAdmin || ['owner', 'admin', 'manager'].includes(userRole || '')) && (
                  <MetaLeadSignalsCard organizationId={userProfile.organizationId} leadId={leadId} />
                )}
              </Stack>
            </Tabs.Panel>

            <Tabs.Panel value="timeline">
              <Box mb="md">
                <LeadCatalogViewsCard leadId={lead.id} />
              </Box>
              {/* TIMELINE ACTIVITY LOG */}
              <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
                <Stack gap="md">
                  <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.pipelineTimeline')}</Text>
                  
                  {lead.activities?.length === 0 ? (
                    <Text size="xs" c="dimmed">{t('webSales.leadDetail.noActivities')}</Text>
                  ) : (
                    <Stack gap="md" mt="xs" style={{ borderLeft: '2px solid var(--color-border-default)', paddingLeft: '16px', marginLeft: '8px' }}>
                      {lead.activities.map((act) => {
                        const callMeta =
                          act.type === 'call'
                            ? getCallRecordingMeta(act.metadata as Record<string, unknown>, {
                                treatAsCallActivity: true,
                              })
                            : null;
                        const hasRecording =
                          !!callMeta &&
                          callMeta.isCallRecording &&
                          !!(callMeta.mediaUrl || callMeta.storageKey);

                        return (
                          <Box key={act.id} style={{ position: 'relative' }}>
                            <Box
                              style={{
                                width: '10px',
                                height: '10px',
                                borderRadius: '50%',
                                background: hasRecording
                                  ? 'var(--mantine-color-primary-6)'
                                  : 'var(--color-action-primary)',
                                position: 'absolute',
                                left: '-22px',
                                top: '4px',
                                boxShadow: hasRecording
                                  ? '0 0 8px color-mix(in srgb, var(--mantine-color-primary-6) 55%, transparent)'
                                  : '0 0 8px color-mix(in srgb, var(--mantine-color-primary-6) 80%, transparent)',
                              }}
                            />
                            <Stack gap={2}>
                              <Group gap="xs" align="center">
                                {act.type === 'call' ? (
                                  <IconPhoneCall size={14} color="var(--mantine-color-primary-6)" />
                                ) : act.type === 'catalog_viewed' ? (
                                  <IconBooks size={14} color="var(--mantine-color-primary-6)" />
                                ) : null}
                                <Text size="xs" fw={700} c="var(--color-text-primary)">
                                  {act.type === 'call'
                                    ? hasRecording
                                      ? t('webSales.leadDetail.callRecording')
                                      : t('webSales.leadDetail.phoneCall')
                                    : formatActivityTitle(act.type)}
                                </Text>
                                <Badge
                                  size="xs"
                                  color={act.type === 'call' ? 'primary' : 'neutral'}
                                  variant="outline"
                                >
                                  {act.type}
                                </Badge>
                              </Group>
                              <Text size="xs" c="dimmed" mt={2}>
                                {act.description}
                              </Text>
                              {act.type === 'form_submitted' && act.metadata?.formId ? (
                                <Anchor
                                  size="xs"
                                  href={`/dashboard/operations/forms/${act.metadata.formId}`}
                                >
                                  {t('webSales.callReport.openForm')}
                                </Anchor>
                              ) : null}
                              {hasRecording && callMeta ? (
                                <Box mt={6} maw={420}>
                                  <CallRecordingPlayer
                                    mediaUrl={callMeta.mediaUrl}
                                    storageKey={callMeta.storageKey}
                                    fileName={callMeta.fileName}
                                    compact
                                    deleting={deletingActivityId === act.id}
                                    onDelete={
                                      isAgent
                                        ? undefined
                                        : async () => {
                                      if (
                                        !(await askConfirm(t('webSales.leadDetail.removeRecQ'), { danger: true }))
                                      ) {
                                        return;
                                      }
                                      setDeletingActivityId(act.id);
                                      try {
                                        await api.delete(
                                          `/inbox/call-recordings/by-activity/${act.id}`,
                                        );
                                        queryClient.invalidateQueries({
                                          queryKey: ['lead', leadId],
                                        });
                                        notifications.show({
                                          color: 'primary',
                                          message: t('webSales.calls.recDeleted'),
                                        });
                                      } catch (err: any) {
                                        notifications.show({
                                          color: 'danger',
                                          title: t('webSales.calls.recDeleteFailed'),
                                          message: err?.message || t('app.tryAgain'),
                                        });
                                      } finally {
                                        setDeletingActivityId(null);
                                      }
                                    }}
                                  />
                                  {callMeta.transcript && (
                                    <Box
                                      mt={4}
                                      p="xs"
                                      style={{
                                        borderRadius: 6,
                                        background: 'var(--color-bg-subtle)',
                                        border: '1px solid var(--color-border-default)',
                                      }}
                                    >
                                      <Group gap={5} mb={2}>
                                        <IconMicrophone size={13} style={{ opacity: 0.7 }} />
                                        <Text size="xs" fw={600} c="dimmed">
                                          {t('webSales.agentReports.transcriptLabel')}
                                        </Text>
                                      </Group>
                                      <Text
                                        size="xs"
                                        c="dimmed"
                                        style={{
                                          whiteSpace: 'pre-wrap',
                                          lineHeight: 1.45,
                                          wordBreak: 'break-word',
                                        }}
                                      >
                                        {callMeta.transcript}
                                      </Text>
                                    </Box>
                                  )}
                                </Box>
                              ) : null}
                              <Text size="10px" c="dimmed">
                                {new Date(act.createdAt).toLocaleString()}{' '}
                                {act.performedByName ? t('webSales.leadDetail.byName', { name: act.performedByName }) : ''}
                                {act.via === 'mcp'
                                  ? ` · ${t('webSales.leadDetail.viaMcp', { client: act.viaClient || t('webSales.leadDetail.aiAssistant') })}`
                                  : act.via === 'dashboard'
                                    ? ` · ${t('webSales.leadDetail.viaDashboard')}`
                                    : ''}
                              </Text>
                            </Stack>
                          </Box>
                        );
                      })}
                    </Stack>
                  )}
                </Stack>
              </Card>
            </Tabs.Panel>
          </Tabs>
        </Box>

        {/* RIGHT COLUMN: Pipeline stage update, Assignment, Notes section */}
        <Stack gap="lg">
          {/* PIPELINE & CONTROLS */}
          <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
            <Stack gap="sm">
              <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.pipelineControls')}</Text>
              
              <Select
                label={t('webSales.leadDetail.salesStage')}
                data={dynamicStages.map((s) => ({ value: s.value, label: s.label }))}
                value={lead.stageId || null}
                onChange={(val) => {
                  if (!val || val === lead.stageId) return;
                  // Winning needs the sale amount — same dialog as "Mark as Customer".
                  if (dynamicStages.find((s) => s.value === val)?.kind === 'won') {
                    openSaleModal();
                    return;
                  }
                  updateStageMutation.mutate(val);
                }}
                disabled={updateStageMutation.isPending}
              />

              <Select
                label={t('webSales.leadDetail.priorityStatus')}
                data={[
                  { value: 'low', label: t('webSales.routing.prioLow') },
                  { value: 'medium', label: t('webSales.routing.prioMedium') },
                  { value: 'high', label: t('webSales.routing.prioHigh') },
                  { value: 'urgent', label: t('webSales.routing.prioUrgent') },
                ]}
                value={lead.priority}
                onChange={(val) => { if (val) updatePriorityMutation.mutate(val); }}
                disabled={updatePriorityMutation.isPending}
              />
            </Stack>
          </Card>

          {/* ASSIGNED AGENT */}
          <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
            <Stack gap="sm">
              <Group justify="space-between">
                <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.assignedAgent')}</Text>
                {lead.conversationId && (
                  <Badge color={isAiPaused ? 'caution' : 'success'} variant="light">
                    {isAiPaused ? `🛑 ${t('webSales.leadDetail.aiPaused')}` : `🤖 ${t('webSales.leadDetail.aiActive')}`}
                  </Badge>
                )}
              </Group>
              
              {canReassign && (
                <Select
                  label={t('webSales.leadDetail.assignedAgent')}
                  placeholder={t('webSales.leadDetail.unassigned')}
                  data={usersList
                    .filter((u) => (isAgent ? u.role === 'agent' : true))
                    .map((u) => ({ value: u.id, label: u.name }))}
                  value={lead.assignedUserId}
                  onChange={(val) => assignMutation.mutate(val)}
                  clearable
                  disabled={assignMutation.isPending}
                />
              )}
              <Text size="xs" c="dimmed">
                {t('webSales.leadDetail.currentAgent')} {lead.assignedUserName || t('webSales.leadDetail.unassigned')}
              </Text>

              {lead.conversationId && (
                <Button
                  variant="light"
                  color={isAiPaused ? 'info' : 'caution'}
                  size="xs"
                  mt="xs"
                  onClick={() => updateAiStatusMutation.mutate(isAiPaused ? 'active' : 'paused')}
                  loading={updateAiStatusMutation.isPending}
                >
                  {isAiPaused ? t('webSales.leadDetail.returnToAi') : t('webSales.leadDetail.takeOver')}
                </Button>
              )}
            </Stack>
          </Card>

          {/* NOTES / NOTES SECTION */}
          <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
            <Stack gap="sm">
              <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.leadDetail.notesTitle')}</Text>

              <form onSubmit={handleNoteSubmit}>
                <Stack gap="xs">
                  <Textarea
                    placeholder={t('webSales.leadDetail.notePh')}
                    value={newNoteContent}
                    onChange={(e) => setNewNoteContent(e.currentTarget.value)}
                    rows={3}
                    required
                  />
                  <Group justify="space-between" gap="xs">
                    <QuickNoteMenu
                      onPick={(note) =>
                        setNewNoteContent((prev) => (prev.trim() ? `${prev.trimEnd()}, ${note}` : note))
                      }
                    />
                    <Button type="submit" size="xs" color="primary" loading={addNoteMutation.isPending}>
                      {t('webSales.leadDetail.saveNote')}
                    </Button>
                  </Group>
                </Stack>
              </form>

              <Stack gap="xs" mt="sm" style={{ maxHeight: '300px', overflowY: 'auto' }}>
                {lead.notes?.length === 0 ? (
                  <Text size="xs" c="dimmed">{t('webSales.leadDetail.noComments')}</Text>
                ) : (
                  lead.notes.map((note) => (
                    <Card key={note.id} p="xs" radius="xs" style={{ background: 'var(--color-bg-subtle)', borderLeft: '3px solid var(--color-action-primary)' }}>
                      <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
                        {note.content}
                      </Text>
                      <Group justify="space-between" mt="xs">
                        <Text size="10px" fw={600} c="var(--color-action-primary)">
                          {note.createdByName || t('webSales.leadDetail.system')}
                        </Text>
                        <Text size="9px" c="dimmed">
                          {new Date(note.createdAt).toLocaleDateString()}
                        </Text>
                      </Group>
                    </Card>
                  ))
                )}
              </Stack>
            </Stack>
          </Card>
        </Stack>
      </SimpleGrid>

      {/* MANAGE PRODUCTS MODAL */}
      <Modal
        opened={productsModalOpened}
        onClose={closeProductsModal}
        title={t('webSales.leadDetail.manageInterest')}
        size="lg"
        styles={{
          content: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border-default)' },
          header: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' }
        }}
      >
        <Stack gap="md">
          <Text size="xs" c="dimmed">{t('webSales.leadDetail.manageInterestHint')}</Text>

          <TextInput
            placeholder={t('webSales.leadDetail.searchProducts')}
            leftSection={<IconSearch size={16} />}
            value={productSearch}
            onChange={(e) => setProductSearch(e.currentTarget.value)}
            rightSection={productsFetching ? <Loader size={14} /> : null}
          />
          
          <Stack gap="xs" style={{ maxHeight: '400px', overflowY: 'auto' }}>
            {displayProductsList.length === 0 ? (
              <Text size="sm" c="dimmed" ta="center" py="md">
                {debouncedProductSearch.trim()
                  ? t('webSales.leadDetail.noProductsFor', { q: debouncedProductSearch.trim() })
                  : t('webSales.leadDetail.noCatalog')}
              </Text>
            ) : (
              displayProductsList.map((p: any) => {
              const isSelected = selectedProducts[p.id] !== undefined;
              const quantity = selectedProducts[p.id] || 1;

              return (
                <Group key={p.id} justify="space-between" align="center" style={{ borderBottom: '1px solid var(--color-border-default)', paddingBottom: '8px' }}>
                  <Group gap="sm">
                    <Button
                      size="xs"
                      variant={isSelected ? 'filled' : 'outline'}
                      color={isSelected ? 'success' : 'neutral'}
                      onClick={() => handleToggleProduct(p.id)}
                    >
                      {isSelected ? `✓ ${t('webSales.leadDetail.selected')}` : t('app.add')}
                    </Button>
                    <Box>
                      <Text size="sm" fw={600}>{p.name}</Text>
                      <Text size="xs" c="dimmed">{p.currency} {parseFloat(p.basePrice).toLocaleString()} / {p.unit}</Text>
                    </Box>
                  </Group>

                  {isSelected && (
                    <Group gap="xs">
                      <Text size="xs">{t('webSales.leadDetail.qty')}:</Text>
                      <NumberInput
                        w={80}
                        size="xs"
                        value={quantity}
                        onChange={(val) => handleQtyChange(p.id, Number(val))}
                        min={1}
                      />
                    </Group>
                  )}
                </Group>
              );
            })
            )}
          </Stack>

          <Group justify="flex-end" mt="md">
            <Button variant="outline" color="neutral" onClick={closeProductsModal}>
              {t('app.cancel')}
            </Button>
            <Button color="success" onClick={handleSaveProducts} loading={updateProductsMutation.isPending}>
              {t('webSales.leadDetail.saveInterest')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* MANUAL OVERRIDE NURTURE TAXONOMY MODAL */}
      <Modal
        opened={overrideModalOpened}
        onClose={() => setOverrideModalOpened(false)}
        title={t('webSales.leadDetail.overrideTitle')}
        centered
        radius="md"
      >
        <Stack gap="md">
          <Select
            label={t('webSales.leadDetail.nurtureSegment')}
            placeholder={t('webSales.leads.selectSegment')}
            data={vocabSegments.map((s: any) => ({ value: s.id, label: s.label }))}
            value={overrideSegmentId}
            onChange={setOverrideSegmentId}
            clearable
          />

          <Select
            label={t('webSales.leadDetail.engagement')}
            placeholder={t('webSales.leadDetail.selectEngagement')}
            data={vocabStatuses.map((s: any) => ({ value: s.id, label: s.label }))}
            value={overrideStatusId}
            onChange={setOverrideStatusId}
            clearable
          />

          <MultiSelect
            label={t('webSales.leadDetail.intents')}
            placeholder={t('webSales.leadDetail.selectIntents')}
            data={vocabIntents.map((s: any) => ({ value: s.id, label: s.label }))}
            value={overrideIntentIds}
            onChange={setOverrideIntentIds}
          />

          <Select
            label={t('webSales.leadDetail.deliveryStateLabel')}
            placeholder={t('webSales.leadDetail.selectState')}
            data={[
              { value: 'ok', label: t('webSales.leadDetail.activeAutomation') },
              { value: 'window_blocked', label: t('webSales.leadDetail.window24') },
              { value: 'human_required', label: t('webSales.leadDetail.needsHuman') },
            ]}
            value={overrideState}
            onChange={(val) => setOverrideState(val || 'ok')}
          />

          <Group justify="flex-end" mt="md">
            <Button variant="outline" color="neutral" onClick={() => setOverrideModalOpened(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="primary"
              onClick={() => {
                overrideMutation.mutate({
                  segmentId: overrideSegmentId,
                  engagementStatusId: overrideStatusId,
                  intentIds: overrideIntentIds,
                  nurtureDeliveryState: overrideState,
                });
              }}
              loading={overrideMutation.isPending}
            >
              {t('webSales.leadDetail.applyOverride')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* EDIT / SCHEDULE FOLLOW-UP MODAL */}
      <Modal
        opened={followupModalOpened}
        onClose={() => setFollowupModalOpened(false)}
        title={<Text fw={600}>{lead?.nextFollowup ? t('webSales.leadDetail.editFu') : t('webSales.leadDetail.scheduleFu')}</Text>}
        centered
        radius="md"
        padding="xl"
        styles={{
          content: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border-default)' },
          header: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' },
        }}
      >
        <Stack gap="md">
          <TextInput
            label={t('webSales.leadDetail.subjectLabel')}
            value={fuSubject}
            onChange={(e) => setFuSubject(e.currentTarget.value)}
            required
            variant="filled"
          />
          <Textarea
            label={t('webSales.leadDetail.plannedMsgLabel')}
            value={fuMessage}
            onChange={(e) => setFuMessage(e.currentTarget.value)}
            rows={4}
            variant="filled"
            description={t('webSales.leadDetail.plannedMsgHint')}
          />
          <TextInput
            {...nativeDateProps('datetime-local')}
            label={t('webSales.leadDetail.sendAt')}
            value={fuDueAt}
            onChange={(e) => setFuDueAt(e.currentTarget.value)}
            required
            variant="filled"
          />
          <Group justify="space-between" mt="md">
            <Button
              variant="light"
              color="warning"
              leftSection={<IconPlayerPlay size={14} />}
              loading={forceFollowupMutation.isPending}
              onClick={() => {
                forceFollowupMutation.mutate(undefined, {
                  onSuccess: () => setFollowupModalOpened(false),
                });
              }}
            >
              {t('webSales.leadDetail.sendNow')}
            </Button>
            <Group gap="sm">
              <Button variant="outline" color="neutral" onClick={() => setFollowupModalOpened(false)}>
                {t('app.cancel')}
              </Button>
              <Button
                color="primary"
                loading={saveFollowupMutation.isPending}
                disabled={!fuSubject.trim() || !fuDueAt}
                onClick={() => saveFollowupMutation.mutate()}
              >
                {t('app.save')}
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

// Simple custom state helper since useDisclosure(false) might return open/close handlers
// Let's implement a clean React useState based toggle wrapper.
function useDisclosureState() {
  const [opened, setOpened] = useState(false);
  const open = () => setOpened(true);
  const close = () => setOpened(false);
  const toggle = () => setOpened((o) => !o);
  return [opened, { open, close, toggle }] as const;
}
