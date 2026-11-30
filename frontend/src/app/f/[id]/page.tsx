'use client';

import {
  Container,
  Title,
  Text,
  Badge,
  Group,
  NumberInput,
  Select,
  Textarea,
  Button,
  Switch,
  Stack,
  Loader,
  Alert,
  Box,
  Paper,
  ScrollArea,
  TextInput,
  ActionIcon,
  Drawer,
  Divider,
} from '@mantine/core';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  IconInfoCircle,
  IconRobotFace,
  IconCheck,
  IconSend,
  IconPaperclip,
  IconChevronDown,
  IconBrandWhatsapp,
  IconX,
  IconLock,
  IconMessage,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useState, useEffect, useRef, useCallback, Fragment } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { nativeDateProps } from '@/utils/native-date-input';
import { useChatScroll } from '@/hooks/useChatScroll';
import { connectActionCardSocket } from '@/utils/action-card-socket';
import { ActionCardMessageBubble } from '@/components/chat/ActionCardMessageBubble';
import { ChatDateDivider } from '@/components/chat/ChatDateDivider';
import { isSameCalendarDay } from '@/utils/chat-datetime';
import {
  mapActionCardMessageMedia,
  mergeActionCardMessages,
  ACTION_CARD_MESSAGES_PAGE_SIZE,
} from '@/utils/action-card-media';
import { fileToBase64 } from '@/utils/file';
import {
  ESCALATION_CATEGORY_COLORS,
  ESCALATION_CATEGORY_LABELS,
  EscalationCategory,
} from '@/types/escalation';
import { appText, type AppT } from '@/i18n/app';

// This page is opened from a WhatsApp link, often without signing in, so the
// card reads its words in English through the same message keys.
const t: AppT = (key, params) => appText('english', key, params);

function isClosedStageName(name: string | null | undefined): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  return lower.includes('won') || lower.includes('lost');
}

export default function AgentActionCardPage() {
  const params = useParams();
  const id = params.id as string;
  const searchParams = useSearchParams();
  const agentId = searchParams.get('agentId');
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [messagesList, setMessagesList] = useState<any[]>([]);
  const [messagesHasMore, setMessagesHasMore] = useState(false);
  const [loadingOlderMsgs, setLoadingOlderMsgs] = useState(false);
  const [isInternalNote, setIsInternalNote] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [stageId, setStageId] = useState<string | null>(null);
  const [reassignToUserId, setReassignToUserId] = useState<string | null>(null);
  const [aiContext, setAiContext] = useState('');
  const [resumeAi, setResumeAi] = useState(false);
  const [snoozeUntil, setSnoozeUntil] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [messageText, setMessageText] = useState('');
  const [personalNote, setPersonalNote] = useState('');
  const [showPersonalBanner, setShowPersonalBanner] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isAutoSavingStage, setIsAutoSavingStage] = useState(false);
  const [isAutoSavingAssignee, setIsAutoSavingAssignee] = useState(false);
  const stageAutoSaveReadyRef = useRef(false);
  const assigneeAutoSaveReadyRef = useRef(false);

  const querySuffix = `leadId=${id}&agentId=${encodeURIComponent(agentId || '')}`;

  const showBottomSavedAlert = (message: string) => {
    notifications.show({
      title: t('app.saved'),
      message,
      color: 'success',
      position: 'bottom-center',
      autoClose: 2200,
    });
  };

  const { data, isLoading, error } = useQuery({
    queryKey: ['action-card', id, agentId],
    queryFn: async () => {
      return api.get<any>(
        `/public/action-card?${querySuffix}&limit=${ACTION_CARD_MESSAGES_PAGE_SIZE}`,
      );
    },
    enabled: !!id && !!agentId,
  });

  const {
    viewportRef,
    messagesStackRef,
    messagesTopRef,
    messagesEndRef,
    stickToBottomRef,
    scrollToBottom,
    handleMediaLoad,
    stickToBottom,
  } = useChatScroll({
    enabled: !!id && !!agentId,
    messageCount: messagesList.length,
    loading: isLoading,
  });

  useEffect(() => {
    if (!id || !agentId) return;

    const socket = connectActionCardSocket({
      leadId: id,
      agentId,
      onMessageCreated: (data) => {
        const mapped = mapActionCardMessageMedia(data.message, id, agentId);
        queryClient.setQueryData(['action-card', id, agentId], (old: any) => {
          if (!old || data.conversationId !== old.lead?.conversationId) {
            return old;
          }
          const msgs = old.messages || [];
          if (msgs.some((m: any) => m.id === mapped.id)) {
            return old;
          }
          return {
            ...old,
            messages: [...msgs, mapped],
          };
        });
        const cached = queryClient.getQueryData([
          'action-card',
          id,
          agentId,
        ]) as { lead?: { conversationId?: string } } | undefined;
        if (cached?.lead?.conversationId === data.conversationId) {
          setMessagesList((prev) => {
            if (prev.some((m) => m.id === mapped.id)) return prev;
            return [...prev, mapped];
          });
          stickToBottom();
        }
      },
      onMessageUpdated: (data) => {
        const mapped = mapActionCardMessageMedia(data.message, id, agentId);
        queryClient.setQueryData(['action-card', id, agentId], (old: any) => {
          if (!old || data.conversationId !== old.lead?.conversationId) {
            return old;
          }
          return {
            ...old,
            messages: (old.messages || []).map((m: any) =>
              m.id === mapped.id ? { ...m, ...mapped } : m,
            ),
          };
        });
        const cached = queryClient.getQueryData([
          'action-card',
          id,
          agentId,
        ]) as { lead?: { conversationId?: string } } | undefined;
        if (cached?.lead?.conversationId !== data.conversationId) {
          return;
        }
        setMessagesList((prev) =>
          prev.map((m) => (m.id === mapped.id ? { ...m, ...mapped } : m)),
        );
        if (stickToBottomRef.current) {
          stickToBottom();
        }
      },
      onConversationUpdated: (data) => {
        queryClient.setQueryData(['action-card', id, agentId], (old: any) => {
          if (!old || old.lead?.conversationId !== data.conversation?.id) {
            return old;
          }
          return {
            ...old,
            conversation: { ...old.conversation, ...data.conversation },
            // Propagate aiStatus changes so the resolved overlay appears immediately
            resolved:
              data.conversation.aiStatus === 'active' ? true : old.resolved,
          };
        });
      },
      onLeadUpdated: (data) => {
        // When a colleague resumes AI for this lead, invalidate and refetch
        // so resolvedBy and the overlay appear without a manual refresh.
        if (data.id === id) {
          queryClient.invalidateQueries({
            queryKey: ['action-card', id, agentId],
          });
        }
      },
    });

    return () => {
      socket.disconnect();
    };
  }, [id, agentId, queryClient, stickToBottom]);

  useEffect(() => {
    setMessagesList([]);
    setMessagesHasMore(false);
    stickToBottomRef.current = true;
  }, [id, agentId, stickToBottomRef]);

  useEffect(() => {
    if (!data?.messages) return;
    setMessagesList((prev) => mergeActionCardMessages(prev, data.messages));
    setMessagesHasMore(data.messagesHasMore ?? false);
  }, [data?.messages, data?.messagesHasMore]);

  const loadOlderMessages = useCallback(async () => {
    if (
      !id ||
      !agentId ||
      loadingOlderMsgs ||
      !messagesHasMore ||
      messagesList.length === 0
    ) {
      return;
    }
    setLoadingOlderMsgs(true);
    const viewport = viewportRef.current;
    const prevHeight = viewport?.scrollHeight ?? 0;
    const prevTop = viewport?.scrollTop ?? 0;
    try {
      const oldest = messagesList[0];
      const beforeCursor =
        typeof oldest.createdAt === 'string'
          ? oldest.createdAt
          : new Date(oldest.createdAt).toISOString();
      const result = await api.get<{ items: any[]; hasMore: boolean }>(
        `/public/action-card/messages?${querySuffix}&limit=${ACTION_CARD_MESSAGES_PAGE_SIZE}&before=${encodeURIComponent(beforeCursor)}`,
      );
      setMessagesHasMore(result.hasMore);
      setMessagesList((prev) => {
        const existing = new Set(prev.map((m) => m.id));
        const older = result.items.filter((m) => !existing.has(m.id));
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
  }, [
    id,
    agentId,
    querySuffix,
    loadingOlderMsgs,
    messagesHasMore,
    messagesList,
    viewportRef,
  ]);

  useEffect(() => {
    const root = viewportRef.current;
    const target = messagesTopRef.current;
    if (!root || !target) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && messagesHasMore && !loadingOlderMsgs) {
          void loadOlderMessages();
        }
      },
      { root, threshold: 0.1 },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [
    messagesHasMore,
    loadingOlderMsgs,
    loadOlderMessages,
    messagesList.length,
  ]);

  useEffect(() => {
    if (data?.lead) {
      setStageId(data.lead.stageId);
      stageAutoSaveReadyRef.current = false;
    }
    // Always show the current NFD in the field so agents can see / edit it.
    if (data?.snoozeUntil) {
      setSnoozeUntil(dayjs(data.snoozeUntil).format('YYYY-MM-DDTHH:mm'));
    } else {
      setSnoozeUntil('');
    }
  }, [data]);

  /** Only send a future NFD — past/due dates must not block or re-fire reminders. */
  const personalAckSnoozePayload = (value: string) => {
    if (!value) return undefined;
    const parsed = dayjs(value);
    if (!parsed.isValid() || !parsed.isAfter(dayjs())) return undefined;
    // datetime-local is wall-clock local time; send UTC so Node does not
    // treat the naive string as UTC (IST 1:42 PM was showing as 7:12 PM).
    return parsed.toISOString();
  };

  const currentAssigneeId =
    data?.lead?.assignedUserId ?? data?.conversation?.assignedUserId ?? null;

  useEffect(() => {
    if (!data) return;
    stageAutoSaveReadyRef.current = false;
    assigneeAutoSaveReadyRef.current = false;
    setReassignToUserId(currentAssigneeId);
  }, [data, currentAssigneeId]);

  const sendReplyMutation = useMutation({
    mutationFn: async (payload: { text: string; mediaUrl?: string }) => {
      if (isInternalNote) {
        await api.post(`/public/action-card/notes?${querySuffix}`, {
          text: payload.text,
        });
        return;
      }
      await api.post(`/public/action-card/reply?${querySuffix}`, payload);
    },
    onSuccess: () => {
      setMessageText('');
      setActionError(null);
    },
    onError: (err: Error) => {
      setActionError(err.message || t('webWork.forms.acSendFailed'));
    },
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      if (isInternalNote) {
        throw new Error(t('webWork.forms.acNoAttachInNote'));
      }
      if (file.size > 100 * 1024 * 1024) {
        throw new Error(t('webWork.forms.acFileTooBig'));
      }
      const fileData = await fileToBase64(file);
      const uploadRes = await api.post<any>(
        `/public/action-card/upload?${querySuffix}`,
        {
          fileName: file.name,
          mimeType: file.type,
          fileData,
        },
      );
      await api.post(`/public/action-card/reply?${querySuffix}`, {
        text: messageText.trim(),
        mediaUrl: uploadRes.url,
      });
    },
    onSuccess: () => {
      setMessageText('');
      setActionError(null);
    },
    onError: (err: Error) => {
      setActionError(err.message || t('webWork.forms.acUploadFailed'));
    },
  });

  const submitFeedbackMutation = useMutation({
    mutationFn: async (payload: any) => {
      await api.post(
        `/public/action-card/agent-feedback?${querySuffix}`,
        payload,
      );
    },
    onSuccess: (_data, variables) => {
      const cardData = queryClient.getQueryData([
        'action-card',
        id,
        agentId,
      ]) as { stages?: { id: string; name: string }[] } | undefined;
      const selectedStage = cardData?.stages?.find(
        (s) => s.id === variables.stageId,
      );
      const stageLabel = selectedStage?.name ?? '';
      if (isClosedStageName(stageLabel)) {
        if (stageLabel.toLowerCase().includes('won')) {
          notifications.show({
            title: t('webWork.forms.acStageUpdated'),
            message: t('webWork.forms.acStageWon'),
            color: 'success',
          });
        } else {
          notifications.show({
            title: t('webWork.forms.acStageUpdated'),
            message: t('webWork.forms.acStageLost'),
            color: 'success',
          });
        }
      }
      setSubmitted(true);
      setActionError(null);
      showBottomSavedAlert(t('webWork.forms.acDetailsSaved'));
      queryClient.invalidateQueries({ queryKey: ['action-card', id, agentId] });
    },
    onError: (err: Error) => {
      setActionError(err.message || t('webWork.forms.acDetailsFailed'));
    },
  });

  const acknowledgePersonalMutation = useMutation({
    mutationFn: async (payload: { note?: string; snoozeUntil?: string }) => {
      await api.post(
        `/public/action-card/acknowledge-personal-reply?${querySuffix}`,
        payload,
      );
    },
    onSuccess: () => {
      setShowPersonalBanner(false);
      setPersonalNote('');
      setSnoozeUntil('');
      setActionError(null);
      showBottomSavedAlert(t('webWork.forms.acPersonalLogged'));
      queryClient.invalidateQueries({ queryKey: ['action-card', id, agentId] });
    },
    onError: (err: Error) => {
      setActionError(err.message || t('webWork.forms.acPersonalFailed'));
    },
  });

  useEffect(() => {
    if (!data) return;
    if (!stageAutoSaveReadyRef.current) {
      stageAutoSaveReadyRef.current = true;
      return;
    }
    if (!stageId || stageId === data.lead?.stageId) return;
    // A Won stage waits for the sale amount (or an explicit skip) below (sales ledger, S3).
    if ((data.stages ?? []).find((s: { id: string; kind?: string }) => s.id === stageId)?.kind === 'won') return;

    setIsAutoSavingStage(true);
    api
      .post(`/public/action-card/agent-feedback?${querySuffix}`, { stageId })
      .then(() => {
        setActionError(null);
        showBottomSavedAlert(t('webWork.forms.acStageAutoSaved'));
        queryClient.invalidateQueries({
          queryKey: ['action-card', id, agentId],
        });
      })
      .catch((err: Error) => {
        setActionError(err.message || t('webWork.forms.acStageAutoFailed'));
      })
      .finally(() => {
        setIsAutoSavingStage(false);
      });
  }, [stageId, data, querySuffix, queryClient, id, agentId]);

  // Won from the action card: the stage is saved with the sale amount, or with the amount skipped on purpose.
  const [wonAmount, setWonAmount] = useState<number | ''>('');
  const saveWon = (value: number | null) => {
    if (!stageId) return;
    setIsAutoSavingStage(true);
    api
      .post(`/public/action-card/agent-feedback?${querySuffix}`, value === null ? { stageId, valueSkipped: true } : { stageId, saleValue: value })
      .then(() => {
        setActionError(null);
        showBottomSavedAlert(t('webWork.forms.acStageAutoSaved'));
        queryClient.invalidateQueries({ queryKey: ['action-card', id, agentId] });
      })
      .catch((err: Error) => setActionError(err.message || t('webWork.forms.acStageAutoFailed')))
      .finally(() => setIsAutoSavingStage(false));
  };

  useEffect(() => {
    if (!data) return;
    if (!assigneeAutoSaveReadyRef.current) {
      assigneeAutoSaveReadyRef.current = true;
      return;
    }
    if (!reassignToUserId || reassignToUserId === currentAssigneeId) {
      return;
    }

    setIsAutoSavingAssignee(true);
    api
      .post(`/public/action-card/agent-feedback?${querySuffix}`, {
        reassignToUserId,
      })
      .then(() => {
        setActionError(null);
        showBottomSavedAlert(t('webWork.forms.acAssigneeAutoSaved'));
        queryClient.invalidateQueries({
          queryKey: ['action-card', id, agentId],
        });
      })
      .catch((err: Error) => {
        setActionError(err.message || t('webWork.forms.acAssigneeAutoFailed'));
      })
      .finally(() => {
        setIsAutoSavingAssignee(false);
      });
  }, [
    reassignToUserId,
    data,
    querySuffix,
    queryClient,
    id,
    agentId,
    currentAssigneeId,
  ]);

  if (!agentId) {
    return (
      <Container size="sm" py="xl">
        <Alert
          icon={<IconInfoCircle size={16} />}
          title={t('webWork.forms.acInvalidLink')}
          color="danger"
        >
          {t('webWork.forms.acMissingAgent')}
        </Alert>
      </Container>
    );
  }

  if (isLoading) {
    return (
      <Container
        size="sm"
        py="xl"
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          height: '100vh',
        }}
      >
        <Loader size="xl" />
      </Container>
    );
  }

  if (error || !data) {
    const message =
      error instanceof Error
        ? error.message
        : t('webWork.forms.acLoadFailed');
    return (
      <Container size="sm" py="xl">
        <Alert
          icon={<IconInfoCircle size={16} />}
          title={t('app.loadFailed')}
          color="danger"
        >
          {message}
        </Alert>
      </Container>
    );
  }

  const {
    lead,
    escalation,
    humanDiagnosis,
    labeledSummary,
    missingInfoForAgent,
    collab,
    stages,
    agents,
    stageName,
    waMeUrl,
    waMeSource,
    inboxDeepLink,
    channel,
    channelName,
    resolved,
    resolvedBy,
    resumeBlocked: globalResumeBlocked,
    resumeBlockReason,
  } = data;

  const channelLabel =
    channel === 'instagram'
      ? 'Instagram'
      : channel === 'messenger'
        ? 'Messenger'
        : 'WhatsApp';
  const channelColor =
    channel === 'instagram'
      ? 'primary'
      : channel === 'messenger'
        ? 'info'
        : 'success';

  if (submitted) {
    return (
      <Container size="sm" py="xl">
        <Paper shadow="sm" p="xl" radius="md" withBorder ta="center">
          <IconCheck
            size={60}
            color="var(--mantine-color-success-6)"
            style={{ margin: '0 auto' }}
          />
          <Title order={2} mt="md">
            {t('webWork.forms.acUpdatesSaved')}
          </Title>
          <Text c="dimmed" mt="sm">
            {t('webWork.forms.acUpdatesSavedBody')}
          </Text>
          <Button mt="lg" variant="light" onClick={() => setSubmitted(false)}>
            {t('webWork.forms.acBackToChat')}
          </Button>
        </Paper>
      </Container>
    );
  }

  const category = (escalation?.category || humanDiagnosis?.category) as
    | EscalationCategory
    | undefined;
  const resumeBlocked = globalResumeBlocked ?? escalation?.resumeBlocked ?? false;

  const selectedStageName = stageId
    ? (stages.find((s: { id: string; name: string }) => s.id === stageId)
        ?.name ?? stageName)
    : stageName;
  const showCloseLeadCallout =
    !resolved && !isClosedStageName(selectedStageName);

  const handleSend = () => {
    if (!messageText.trim()) return;
    sendReplyMutation.mutate({ text: messageText.trim() });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadMutation.mutate(file);
    e.target.value = '';
  };

  const leadInitial = (lead.name || 'L').charAt(0).toUpperCase();

  return (
    <Box
      style={{
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--mantine-color-neutral-3)',
      }}
    >
      {/* WhatsApp-style header */}
      <Box
        style={{
          background: 'var(--color-action-primary)',
          color: 'var(--color-text-on-primary)',
          padding: '10px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexShrink: 0,
        }}
      >
        <Group gap="sm" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
          <Box
            style={{
              width: 42,
              height: 42,
              borderRadius: '50%',
              background: 'var(--color-bg-sidebar)',
              color: 'var(--color-action-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: 18,
              flexShrink: 0,
            }}
          >
            {leadInitial}
          </Box>
          <Stack gap={0} style={{ minWidth: 0 }}>
            <Text fw={600} size="md" c="neutral.0" truncate>
              {lead.name || t('webWork.forms.acLead')}
            </Text>
            <Text size="xs" c="color-mix(in srgb, var(--mantine-color-neutral-0) 85%, transparent)" truncate>
              {stageName ? `${stageName} · ` : ''}
              {channelName || channelLabel}
              {' · '}
              {resolved ? t('webWork.forms.acAiActive') : t('webWork.forms.acAiPaused')}
            </Text>
          </Stack>
        </Group>
        <Button
          variant="subtle"
          size="compact-sm"
          rightSection={<IconChevronDown size={14} />}
          onClick={() => setDrawerOpen(true)}
          styles={{
            root: {
              color: 'var(--color-text-on-primary)',
              flexShrink: 0,
              '&:hover': { background: 'color-mix(in srgb, var(--mantine-color-neutral-0) 12%, transparent)' },
            },
          }}
        >
          {t('webWork.forms.acDetails')}
        </Button>
      </Box>

      {resolved && (
        <Box
          style={{
            background: 'var(--color-action-primary-faint)',
            borderBottom: '1px solid var(--mantine-color-primary-2)',
            padding: '10px 12px',
            flexShrink: 0,
          }}
        >
          <Group gap={8} wrap="nowrap" align="flex-start">
            <IconRobotFace
              size={18}
              color="var(--color-action-primary)"
              style={{ flexShrink: 0, marginTop: 2 }}
            />
            <Box>
              <Text size="sm" fw={600} c="primary.6">
                {t('webWork.forms.acAiBackTitle')}
              </Text>
              <Text size="xs" c="primary.5">
                {t('webWork.forms.acAiBackBody')}
              </Text>
              {resolvedBy && (
                <Text size="xs" c="primary.5" mt={4}>
                  {t('webWork.forms.acResumedBy')} <strong>{resolvedBy.name}</strong> ·{' '}
                  {new Date(resolvedBy.at).toLocaleString()}
                </Text>
              )}
            </Box>
          </Group>
        </Box>
      )}

      {resumeBlockReason === 'passive_instance' && !resolved && (
        <Box
          style={{
            background: 'var(--color-status-caution-bg)',
            borderBottom: '1px solid var(--mantine-color-caution-4)',
            padding: '10px 12px',
            flexShrink: 0,
          }}
        >
          <Group gap={8} wrap="nowrap" align="flex-start">
            <IconRobotFace
              size={18}
              color="var(--color-status-caution-fg)"
              style={{ flexShrink: 0, marginTop: 2 }}
            />
            <Box>
              <Text size="sm" fw={600} c="caution.8">
                {t('webWork.forms.acPassiveTitle')}
              </Text>
              <Text size="xs" c="caution.9">
                {t('webWork.forms.acPassiveBody')}
              </Text>
            </Box>
          </Group>
        </Box>
      )}

      {showPersonalBanner && !resolved && (
        <Box
          style={{
            background: 'var(--color-status-caution-bg)',
            borderBottom: '1px solid var(--mantine-color-caution-2)',
            padding: '10px 12px',
            flexShrink: 0,
          }}
        >
          <Text size="sm" fw={600} c="neutral.8" mb={4}>
            {t('webWork.forms.acRepliedPhoneQ')}
          </Text>
          <Text size="xs" c="neutral.7" mb={8}>
            {t('webWork.forms.acRepliedPhoneBody')}
          </Text>
          <Textarea
            size="xs"
            mb={8}
            placeholder={t('webWork.forms.acOptionalNote')}
            value={personalNote}
            onChange={(e) => setPersonalNote(e.currentTarget.value)}
          />
          <TextInput
            {...nativeDateProps('datetime-local')}
            size="xs"
            mb={8}
            label={t('webWork.forms.acNextFollowUp')}
            description={t('webWork.forms.acNfdHint')}
            value={snoozeUntil}
            onChange={(e) => setSnoozeUntil(e.currentTarget.value)}
          />
          <Group gap={8} wrap="wrap" grow preventGrowOverflow={false}>
            <Button
              size="xs"
              style={{ background: 'var(--color-action-primary)', color: 'var(--color-text-on-primary)', flex: '1 1 auto' }}
              loading={acknowledgePersonalMutation.isPending}
              onClick={() => {
                acknowledgePersonalMutation.mutate({
                  note: personalNote || undefined,
                  snoozeUntil: personalAckSnoozePayload(snoozeUntil),
                });
              }}
            >
              {t('webWork.forms.acYesReplied')}
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setDrawerOpen(true)}
              styles={{
                root: {
                  borderColor: 'var(--color-text-muted)',
                  color: 'var(--mantine-color-neutral-8)',
                  background: 'var(--color-bg-card)',
                  flex: '1 1 auto',
                },
              }}
            >
              {t('webWork.forms.acMoreDetails')}
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setShowPersonalBanner(false)}
              styles={{
                root: {
                  borderColor: 'var(--color-text-muted)',
                  color: 'var(--mantine-color-neutral-8)',
                  background: 'var(--color-bg-card)',
                  flex: '1 1 auto',
                },
              }}
            >
              {t('webWork.forms.acDismiss')}
            </Button>
          </Group>
        </Box>
      )}

      <ScrollArea
        style={{
          flex: 1,
          background: 'var(--color-bg-page)',
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23B5AD9E' fill-opacity='0.15'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E\")",
        }}
        viewportRef={viewportRef}
        p="sm"
      >
        <Stack gap={6} ref={messagesStackRef}>
          <div ref={messagesTopRef} style={{ height: 1 }} />
          {loadingOlderMsgs && (
            <Box ta="center" py={8}>
              <Loader size="sm" />
            </Box>
          )}
          {messagesList.map((msg: any, idx: number) => {
            const prev = messagesList[idx - 1];
            const showDateDivider =
              !prev || !isSameCalendarDay(prev.createdAt, msg.createdAt);
            return (
              <Fragment key={msg.id}>
                {showDateDivider && <ChatDateDivider date={msg.createdAt} />}
                <ActionCardMessageBubble
                  msg={msg}
                  leadId={id}
                  agentId={agentId}
                  onMediaLoad={handleMediaLoad}
                />
              </Fragment>
            );
          })}
          <div ref={messagesEndRef} style={{ height: 1, flexShrink: 0 }} />
        </Stack>
      </ScrollArea>

      {/* WhatsApp-style composer */}
      <Box
        style={{
          background: 'var(--color-bg-page)',
          padding: '8px 10px 10px',
          flexShrink: 0,
        }}
      >
        {actionError && (
          <Alert
            color="danger"
            mb={8}
            py={6}
            onClose={() => setActionError(null)}
            withCloseButton
          >
            {actionError}
          </Alert>
        )}
        <Group gap={6} mb={8}>
          <Button
            size="compact-xs"
            radius="xl"
            variant={!isInternalNote ? 'filled' : 'light'}
            color={!isInternalNote ? 'primary' : 'neutral'}
            leftSection={<IconMessage size={12} />}
            onClick={() => setIsInternalNote(false)}
          >
            {t('webWork.forms.acReply')}
          </Button>
          <Button
            size="compact-xs"
            radius="xl"
            variant={isInternalNote ? 'filled' : 'light'}
            color={isInternalNote ? 'warning' : 'neutral'}
            leftSection={<IconLock size={12} />}
            onClick={() => setIsInternalNote(true)}
          >
            {t('webWork.forms.acInternalNote')}
          </Button>
        </Group>
        <Group
          gap={8}
          align="center"
          wrap="nowrap"
          style={{
            background: isInternalNote ? 'var(--color-status-caution-bg)' : 'var(--color-bg-card)',
            borderRadius: 24,
            padding: '4px 6px 4px 10px',
            boxShadow: '0 1px 2px color-mix(in srgb, var(--mantine-color-ink-9) 6%, transparent)',
            border: isInternalNote
              ? '1px solid color-mix(in srgb, var(--mantine-color-warning-6) 28%, transparent)'
              : undefined,
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          {!isInternalNote && (
            <ActionIcon
              variant="transparent"
              color="neutral"
              size="lg"
              onClick={() => fileInputRef.current?.click()}
              loading={uploadMutation.isPending}
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <IconPaperclip size={22} />
            </ActionIcon>
          )}
          <TextInput
            variant="unstyled"
            style={{ flex: 1 }}
            placeholder={
              isInternalNote
                ? t('webWork.forms.acNotePlaceholder')
                : t('webWork.forms.acMessagePlaceholder')
            }
            value={messageText}
            onChange={(e) => setMessageText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            styles={{
              input: {
                background: 'transparent',
                color: 'var(--color-text-primary)',
                fontSize: 15,
                padding: '8px 4px',
                minHeight: 36,
              },
            }}
          />
          <ActionIcon
            radius="xl"
            size={42}
            variant="filled"
            onClick={handleSend}
            loading={sendReplyMutation.isPending}
            disabled={!messageText.trim()}
            style={{
              background: !messageText.trim()
                ? 'var(--color-text-muted)'
                : isInternalNote
                  ? 'var(--color-status-warning-fg)'
                  : 'var(--color-action-primary)',
              color: 'var(--color-text-on-primary)',
            }}
          >
            {isInternalNote ? <IconLock size={18} /> : <IconSend size={20} />}
          </ActionIcon>
        </Group>
      </Box>

      <Drawer
        opened={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={t('webWork.forms.acDrawerTitle')}
        position="bottom"
        size="85%"
      >
        <Stack gap="md">
          <Group gap="xs">
            <Text fw={600} size="sm">
              {t('webWork.forms.acSource')}
            </Text>
            <Badge color={channelColor} variant="light">
              {channelName || channelLabel}
            </Badge>
          </Group>

          {escalation && (
            <Box>
              <Text fw={600} size="sm">
                {resolved ? t('app.status') : t('webWork.forms.acEscalation')}
              </Text>
              {resolved ? (
                <Badge mt="xs" color="primary" variant="light">
                  {t('webWork.forms.acAiActiveNoAction')}
                </Badge>
              ) : (
                category && (
                  <Badge
                    mt="xs"
                    color={ESCALATION_CATEGORY_COLORS[category] || 'danger'}
                    variant="light"
                  >
                    {ESCALATION_CATEGORY_LABELS[category] || category}
                  </Badge>
                )
              )}
              <Text size="sm" mt="xs">
                {escalation.humanSummary || escalation.humanTitle}
              </Text>
              {escalation.pausedAt && !resolved && (
                <Text size="xs" c="dimmed" mt={4}>
                  {t('webWork.forms.acPausedSince', { when: new Date(escalation.pausedAt).toLocaleString() })}
                </Text>
              )}
            </Box>
          )}

          {/* Phase 3A content contract — what happened / AI suggests / agent should */}
          {collab && !resolved && (
            <Stack gap="sm">
              {collab.salesMode && (
                <Badge
                  color={collab.salesMode === 'closing' ? 'warning' : 'neutral'}
                  variant="light"
                  w="fit-content"
                >
                  {collab.salesMode === 'closing'
                    ? t('webWork.forms.acClosingMode')
                    : t('webWork.forms.acMode', { mode: collab.salesMode })}
                </Badge>
              )}
              {collab.whatHappened && (
                <Box>
                  <Text fw={600} size="sm" mb={4}>
                    {t('webWork.forms.acWhatHappened')}
                  </Text>
                  <Text size="sm">{collab.whatHappened}</Text>
                </Box>
              )}
              {collab.aiSuggests && (
                <Box>
                  <Text fw={600} size="sm" mb={4}>
                    {t('webWork.forms.acAiSuggests')}
                  </Text>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                    {collab.aiSuggests}
                  </Text>
                </Box>
              )}
              {collab.agentShould && (
                <Alert variant="light" color="info" title={t('webWork.forms.acYouShould')}>
                  <Text size="sm">{collab.agentShould}</Text>
                </Alert>
              )}
              <Text size="xs" c="dimmed">
                {t('webWork.forms.acAfterCall')}
              </Text>
            </Stack>
          )}

          {labeledSummary?.length > 0 && (
            <Box>
              <Text fw={600} size="sm" mb="xs">
                {t('webWork.forms.acLeadSummary')}
              </Text>
              <Stack gap={4}>
                {labeledSummary.map((row: { label: string; value: string }) => (
                  <Text key={row.label} size="sm">
                    <Text span fw={500}>
                      {row.label}:
                    </Text>{' '}
                    {row.value}
                  </Text>
                ))}
              </Stack>
            </Box>
          )}

          {missingInfoForAgent?.length > 0 && (
            <Box>
              <Text fw={600} size="sm" mb="xs">
                {t('webWork.forms.acAiNeeded')}
              </Text>
              <Stack gap={4}>
                {missingInfoForAgent.map(
                  (item: { label: string; hint: string }, idx: number) => (
                    <Text key={idx} size="sm">
                      <Text span fw={500}>
                        {item.label}:
                      </Text>{' '}
                      {item.hint}
                    </Text>
                  ),
                )}
              </Stack>
            </Box>
          )}

          <Divider />

          {showCloseLeadCallout && (
            <Alert variant="light" color="info" title={t('webWork.forms.acClosingQ')}>
              <Text size="sm">
                {t('webWork.forms.acWonHint')}
              </Text>
              <Text size="sm" mt="xs">
                {t('webWork.forms.acLostHint')}
              </Text>
            </Alert>
          )}

          <Select
            label={t('webWork.forms.acUpdateStage')}
            description={t('webWork.forms.acUpdateStageHint')}
            data={stages.map((s: any) => ({ value: s.id, label: s.name }))}
            value={stageId}
            onChange={setStageId}
            rightSection={isAutoSavingStage ? <Loader size="xs" /> : undefined}
          />

          {stageId &&
            stageId !== data?.lead?.stageId &&
            stages.find((s: any) => s.id === stageId)?.kind === 'won' && (
              <Stack gap="xs">
                <NumberInput
                  label={t('webSalesValue.markCustomer.amount')}
                  description={t('webSales.leadDetail.saleAmountHint')}
                  min={1}
                  thousandSeparator=","
                  value={wonAmount}
                  onChange={(v) => setWonAmount(typeof v === 'number' ? v : '')}
                />
                <Group gap="xs">
                  <Button
                    size="xs"
                    loading={isAutoSavingStage}
                    disabled={!(typeof wonAmount === 'number' && wonAmount > 0)}
                    onClick={() => saveWon(typeof wonAmount === 'number' ? wonAmount : null)}
                  >
                    {t('webSales.leadDetail.markCustomer')}
                  </Button>
                  <Button size="xs" variant="subtle" color="gray" disabled={isAutoSavingStage} onClick={() => saveWon(null)}>
                    {t('webSalesValue.markCustomer.skip')}
                  </Button>
                </Group>
              </Stack>
            )}

          <Select
            label={t('webWork.forms.acReassignTo')}
            data={agents.map((a: any) => ({ value: a.id, label: a.name }))}
            value={reassignToUserId}
            onChange={setReassignToUserId}
            clearable
            placeholder={t('webWork.forms.acSelectAgent')}
            rightSection={
              isAutoSavingAssignee ? <Loader size="xs" /> : undefined
            }
          />

          {waMeUrl && (
            <Button
              component="a"
              href={waMeUrl}
              target="_blank"
              variant="light"
              color="success"
              leftSection={<IconBrandWhatsapp size={16} />}
            >
              {waMeSource === 'whatsapp_number'
                ? t('webWork.forms.acWaPersonal')
                : t('webWork.forms.acWaExtracted')}
            </Button>
          )}

          <Textarea
            label={t('webWork.forms.acRepliedNoteLabel')}
            placeholder={t('webWork.forms.acRepliedNoteHint')}
            value={personalNote}
            onChange={(e) => setPersonalNote(e.currentTarget.value)}
          />
          <TextInput
            {...nativeDateProps('datetime-local')}
            label={t('webWork.forms.acNextFollowUp')}
            description={t('webWork.forms.acNfdHint')}
            value={snoozeUntil}
            onChange={(e) => setSnoozeUntil(e.currentTarget.value)}
          />
          <Button
            variant="light"
            loading={acknowledgePersonalMutation.isPending}
            onClick={() => {
              acknowledgePersonalMutation.mutate({
                note: personalNote || undefined,
                snoozeUntil: personalAckSnoozePayload(snoozeUntil),
              });
            }}
          >
            {t('webWork.forms.acLogPersonal')}
          </Button>

          <Textarea
            label={t('webWork.forms.acGuideAi')}
            description={t('webWork.forms.acGuideAiHint')}
            placeholder={t('webWork.forms.acGuideAiPlaceholder')}
            minRows={3}
            value={aiContext}
            onChange={(e) => setAiContext(e.currentTarget.value)}
          />

          <Switch
            label={t('webWork.forms.acReturnAi')}
            description={
              resumeBlocked
                ? t('webWork.forms.acReturnBlocked')
                : t('webWork.forms.acReturnHint')
            }
            checked={resumeAi}
            onChange={(e) => setResumeAi(e.currentTarget.checked)}
            disabled={resumeBlocked}
            color="primary"
            thumbIcon={<IconRobotFace size={12} />}
          />

          {inboxDeepLink && (
            <Button
              component="a"
              href={inboxDeepLink}
              variant="subtle"
              size="sm"
            >
              {t('webWork.forms.acOpenInbox')}
            </Button>
          )}

          <Button
            fullWidth
            loading={submitFeedbackMutation.isPending}
            onClick={() => {
              submitFeedbackMutation.mutate({
                stageId,
                reassignToUserId,
                aiContext,
                resumeAi,
              });
            }}
          >
            {t('webWork.forms.acSaveGuidance')}
          </Button>
        </Stack>
      </Drawer>
    </Box>
  );
}
