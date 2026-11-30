'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Title, Text, Card, Stack, Group, TextInput, Button,
  ActionIcon, Badge, Divider, ScrollArea, Tooltip,
  ThemeIcon, Box, Modal, Slider, Alert, Autocomplete, Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSend, IconRefresh, IconUser, IconRobot, IconCopy, IconBulb, IconClock, IconInfoCircle, IconSpeakerphone } from '@tabler/icons-react';
import { useQuery, useMutation } from '@tanstack/react-query';
import classes from './page.module.css';
import { useAuthStore } from '@/store/auth.store';
import { MessageRenderer } from '@/components/chat/MessageRenderer';
import { ReplyDiagnostics } from '@/components/ai-sandbox/ReplyDiagnostics';
import { StageBadge, findLeadStage } from '@/components/leads/StageBadge';
import { LeadAiPanel } from '@/components/leads/LeadAiPanel';
import api from '@/utils/api';
import getSocket from '@/utils/socket';
import { useT } from '@/i18n/app';
import { BrainV3SandboxPanel } from './BrainV3SandboxPanel';

interface Message {
  id: string;
  content: string;
  senderType: 'customer' | 'user' | 'ai';
  createdAt: string;
  isInternal: boolean;
  metadata?: any;
}

interface LeadData {
  id: string;
  name: string;
  stage: string;
  customerType?: string | null;
  facts?: Record<string, unknown>;
  priority: string;
  value: string;
  aiMemory?: { summary?: string };
  tags: string[];
  leadState?: { extractedData?: Record<string, unknown> } | null;
}

type TemplateOfferOption = { id: string; templateName: string; title: string; isActive: boolean };



/**
 * AI Sandbox (was "AI Training Center", §10aw): chat as a customer — optionally as a reply to a
 * template offer — and see, for each AI reply, how the new engine decided it.
 */
export default function AiSandboxPage() {
  const { t, locale } = useT();
  const [phoneNumber, setPhoneNumber] = useState('+919876543210');
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateBody, setTemplateBody] = useState('');
  const [sendingTemplate, setSendingTemplate] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [lead, setLead] = useState<LeadData | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);
  const [resettingSession, setResettingSession] = useState(false);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [decisionTrace, setDecisionTrace] = useState<any | null>(null);
  const [messageAggregationDelay, setMessageAggregationDelay] = useState(15);
  const [delayModalOpened, setDelayModalOpened] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const { userProfile } = useAuthStore();

  const { data: leadStagesRaw = [] } = useQuery<{ id: string; name: string; color: string }[]>({
    queryKey: ['leadStages'],
    queryFn: () => api.get('/lead-stages'),
  });
  const playgroundStage = lead ? findLeadStage(leadStagesRaw, null, lead.stage) : undefined;

  const { data: offers = [] } = useQuery<TemplateOfferOption[]>({
    queryKey: ['template-offers'],
    queryFn: () => api.get('/ai/template-offers'),
  });
  // Templates that have an offer are suggested; any other template name can be typed.
  const templateSuggestions = [...new Set(offers.filter((o) => o.isActive).map((o) => o.templateName))];

  const { data: aiSettings } = useQuery({
    queryKey: ['ai-settings'],
    queryFn: () => api.get<any>('ai/settings'),
  });

  useEffect(() => {
    if (aiSettings) {
      setMessageAggregationDelay(typeof aiSettings.messageAggregationDelay === 'number' ? aiSettings.messageAggregationDelay : 15);
    }
  }, [aiSettings]);

  const saveSettingsMutation = useMutation({
    mutationFn: (newSettings: any) => api.put('ai/settings', newSettings),
    onSuccess: () => {
      notifications.show({ title: t('app.saved'), message: t('webAi.sandbox.delayUpdated'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message || t('app.tryAgain'), color: 'danger' });
    },
  });

  const handleSaveDelay = () => {
    saveSettingsMutation.mutate({ ...(aiSettings || {}), messageAggregationDelay });
    setDelayModalOpened(false);
  };

  useEffect(() => {
    const initSandbox = async () => {
      if (!userProfile?.organizationId) return;
      setInitializing(true);
      try {
        const activeSessionRes: any = await api.get('/playground/session/active').catch(() => ({ active: false }));
        if (activeSessionRes.active) {
          setPhoneNumber(activeSessionRes.phone);
          setConversationId(activeSessionRes.conversationId);
          setSessionActive(true);
        } else {
          setSessionActive(false);
          setConversationId(null);
        }
      } finally {
        setInitializing(false);
      }
    };
    initSandbox();
  }, [userProfile]);

  useEffect(() => {
    viewportRef.current?.scrollTo({ top: viewportRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const loadTrace = async (msgId: string) => {
    setSelectedMessageId(msgId);
    setDecisionTrace(null);
    try {
      setDecisionTrace(await api.get(`/playground/trace/${msgId}`));
    } catch {
      setDecisionTrace({});
    }
  };

  useEffect(() => {
    if (!sessionActive || !conversationId) return;

    const fetchDebugInfo = async () => {
      try {
        const res: any = await api.get(`/playground/debug/${conversationId}`);
        setLead(res.lead);
      } catch (err) {
        console.error('Failed to fetch lead info:', err);
      }
    };
    fetchDebugInfo();

    (async () => {
      try {
        const res: any = await api.get(`/inbox/conversations/${conversationId}/messages`);
        setMessages(res);
        const lastAi = [...(res as Message[])].reverse().find((m) => m.senderType !== 'customer' && !m.isInternal);
        if (lastAi) void loadTrace(lastAi.id);
      } catch (err) {
        console.error('Failed to fetch messages:', err);
      }
    })();

    const socket = getSocket();
    const handleMessageCreated = (data: { conversationId: string; message: Message }) => {
      if (data.conversationId !== conversationId) return;
      setMessages((prev) => {
        if (prev.find((m) => m.id === data.message.id)) return prev;
        const filtered = prev.filter((m) => !(m.id.startsWith('temp-') && m.content === data.message.content));
        return [...filtered, data.message];
      });
      // Show the diagnostics of each new AI reply as soon as it arrives.
      if (data.message.senderType !== 'customer' && !data.message.isInternal) void loadTrace(data.message.id);
      setTimeout(fetchDebugInfo, 500);
    };
    const handleConversationUpdated = (data: { conversation: any }) => {
      if (data.conversation.id === conversationId) setTimeout(fetchDebugInfo, 500);
    };

    socket.on('message_created', handleMessageCreated);
    socket.on('conversation_updated', handleConversationUpdated);
    return () => {
      socket.off('message_created', handleMessageCreated);
      socket.off('conversation_updated', handleConversationUpdated);
    };
  }, [sessionActive, conversationId]);

  const handleStartSession = async () => {
    if (!phoneNumber) {
      notifications.show({ title: t('app.failed'), message: t('webAi.sandbox.enterPhone'), color: 'danger' });
      return;
    }
    setLoadingSession(true);
    try {
      const res: any = await api.post('/playground/session/start', { phone: phoneNumber });
      setConversationId(res.conversationId);
      setSessionActive(true);
      notifications.show({ title: t('webAi.sandbox.sessionStarted'), message: t('webAi.sandbox.sessionActive'), color: 'success' });
    } catch (err: any) {
      notifications.show({ title: t('webAi.sandbox.startFailed'), message: err.message || t('app.tryAgain'), color: 'danger' });
    } finally {
      setLoadingSession(false);
    }
  };

  const handleResetSession = async () => {
    if (!phoneNumber) return;
    setResettingSession(true);
    try {
      await api.post('/playground/session/reset', { phone: phoneNumber });
      setSessionActive(false);
      setConversationId(null);
      setMessages([]);
      setLead(null);
      setSelectedMessageId(null);
      setDecisionTrace(null);
      notifications.show({ title: t('webAi.sandbox.sessionReset'), message: t('webAi.sandbox.sessionResetBody'), color: 'info' });
    } catch {
      notifications.show({ title: t('app.failed'), message: t('webAi.sandbox.resetFailed'), color: 'danger' });
    } finally {
      setResettingSession(false);
    }
  };

  const handleSendTemplate = async () => {
    if (!templateName.trim()) return;
    setSendingTemplate(true);
    try {
      const res: any = await api.post('/playground/session/send-template', {
        phone: phoneNumber,
        templateName: templateName.trim(),
        bodyText: templateBody.trim() || undefined,
      });
      const msgs: any = await api.get(`/inbox/conversations/${conversationId}/messages`);
      setMessages(msgs);
      setTemplateModalOpen(false);
      const offer = offers.find((o) => o.isActive && o.templateName === res.templateName);
      notifications.show({
        title: t('webAi.sandbox.templateSent', { name: res.templateName }),
        message: offer
          ? t('webAi.sandbox.offerWillBeUsed', { title: offer.title })
          : t('webAi.sandbox.noOffer'),
        color: offer ? 'success' : 'caution',
      });
    } catch (err: any) {
      notifications.show({ title: t('webAi.sandbox.templateFailed'), message: err?.message || t('app.tryAgain'), color: 'danger' });
    } finally {
      setSendingTemplate(false);
    }
  };

  const handleSendMessage = async () => {
    if (!inputText.trim() || !sessionActive) return;
    const text = inputText;
    setInputText('');
    setSending(true);
    const tempId = `temp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: tempId, content: text, senderType: 'customer', createdAt: new Date().toISOString(), isInternal: false },
    ]);
    try {
      await api.post('/playground/message', { phone: phoneNumber, text });
    } catch {
      notifications.show({ title: t('app.failed'), message: t('webAi.sandbox.sendFailed'), color: 'danger' });
      setInputText(text);
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const formatTime = (isoString: string) =>
    new Date(isoString).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

  const handleCopyChat = () => {
    const chatText = messages
      .filter((m) => !m.isInternal)
      .map((m) => `[${formatTime(m.createdAt)}] ${m.senderType === 'customer' ? t('webAi.sandbox.customer') : t('webAi.sandbox.aiAgent')}: ${m.content}`)
      .join('\n\n');
    if (chatText) {
      navigator.clipboard.writeText(chatText);
      notifications.show({ title: t('app.copied'), message: t('webAi.sandbox.chatCopied'), color: 'primary' });
    } else {
      notifications.show({ title: t('app.nothingHere'), message: t('webAi.sandbox.nothingToCopy'), color: 'neutral' });
    }
  };


  if (initializing) {
    return (
      <Stack h="100%" justify="center" align="center">
        <Text c="dimmed">{t('webAi.sandbox.loading')}</Text>
      </Stack>
    );
  }

  return (
    <Stack h="var(--vq-fill-h, calc(100vh - 100px))" style={{ overflow: 'hidden' }}>
      <Group justify="space-between" align="center" mb="md">
        <div>
          <Title order={2}>{t('webAi.sandbox.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webAi.sandbox.subtitle')}
          </Text>
        </div>
        <Button variant="light" leftSection={<IconClock size={16} />} onClick={() => setDelayModalOpened(true)}>
          {t('webAi.sandbox.messageDelay')}
        </Button>
      </Group>

      <Modal opened={delayModalOpened} onClose={() => setDelayModalOpened(false)} title={t('webAi.sandbox.delayTitle')}>
        <Stack gap="md">
          <Alert icon={<IconInfoCircle size={16} />} title={t('webAi.sandbox.whyNeeded')} color="info" variant="light">
            {t('webAi.sandbox.whyNeededBody')}
          </Alert>
          <Text size="sm" fw={500}>{t('webAi.sandbox.delayDuration')}</Text>
          <Slider
            value={messageAggregationDelay}
            onChange={setMessageAggregationDelay}
            min={0}
            max={60}
            marks={[
              { value: 0, label: '0s' },
              { value: 15, label: '15s' },
              { value: 30, label: '30s' },
              { value: 60, label: '60s' },
            ]}
            mb="xl"
          />
          <Text size="xs" c="dimmed">{t('webAi.sandbox.delayHint')}</Text>
          <Group justify="flex-end" mt="md">
            <Button variant="default" onClick={() => setDelayModalOpened(false)}>{t('app.cancel')}</Button>
            <Button loading={saveSettingsMutation.isPending} onClick={handleSaveDelay}>{t('webAi.sandbox.confirmSave')}</Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={templateModalOpen} onClose={() => setTemplateModalOpen(false)} title={t('webAi.sandbox.simTitle')}>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webAi.sandbox.simBody')}
          </Text>
          <Autocomplete
            label={t('webAi.sandbox.templateName')}
            description={t('webAi.sandbox.templateNameHint')}
            placeholder={t('webAi.sandbox.templateNamePh')}
            data={templateSuggestions}
            value={templateName}
            onChange={setTemplateName}
            comboboxProps={{ withinPortal: true }}
          />
          <Textarea
            label={t('webAi.sandbox.templateText')}
            description={t('webAi.sandbox.templateTextHint')}
            autosize
            minRows={3}
            maxRows={8}
            value={templateBody}
            onChange={(e) => setTemplateBody(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setTemplateModalOpen(false)}>{t('app.cancel')}</Button>
            <Button disabled={!templateName.trim()} loading={sendingTemplate} onClick={handleSendTemplate}>
              {t('webAi.sandbox.sendTemplate')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Card withBorder p="md" radius="md">
        <Group align="flex-end">
          <TextInput
            label={t('webAi.sandbox.phone')}
            description={t('webAi.sandbox.phoneHint')}
            placeholder="+1234567890"
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.currentTarget.value)}
            disabled={sessionActive}
            style={{ flex: 1, maxWidth: 340 }}
          />
          <Group>
            {!sessionActive ? (
              <Button onClick={handleStartSession} loading={loadingSession} color="primary">
                {t('webAi.sandbox.startSession')}
              </Button>
            ) : (
              <>
                <Button
                  variant="light"
                  leftSection={<IconSpeakerphone size={16} />}
                  onClick={() => {
                    setTemplateName('');
                    setTemplateBody('');
                    setTemplateModalOpen(true);
                  }}
                >
                  {t('webAi.sandbox.sendTemplate')}
                </Button>
                <Button onClick={handleResetSession} variant="outline" color="danger" loading={resettingSession} leftSection={<IconRefresh size={16} />}>
                  {t('webAi.sandbox.resetMemory')}
                </Button>
                <Button variant="light" color="neutral" onClick={() => setSessionActive(false)}>
                  {t('webAi.sandbox.changeNumber')}
                </Button>
              </>
            )}
          </Group>
        </Group>
      </Card>

      <Box className={classes.playgroundContainer} style={{ flex: 1, minHeight: 0 }} mt="md">
        <Box className={classes.chatSection} style={{ opacity: sessionActive ? 1 : 0.5, pointerEvents: sessionActive ? 'auto' : 'none' }}>
          <Box className={classes.chatHeader}>
            <Group justify="space-between" w="100%">
              <Group>
                <ThemeIcon radius="xl" size="lg" color="primary" variant="light">
                  <IconUser size={20} />
                </ThemeIcon>
                <div>
                  <Text fw={600}>{phoneNumber}</Text>
                  <Text size="xs" c="dimmed">{t('webAi.sandbox.sessionHint')}</Text>
                </div>
              </Group>
              <Tooltip label={t('webAi.sandbox.copyChat')}>
                <ActionIcon variant="light" color="neutral" onClick={handleCopyChat}>
                  <IconCopy size={18} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </Box>

          <Box className={classes.chatMessages} viewportRef={viewportRef} component={ScrollArea}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minHeight: '100%' }}>
              {messages.filter((m) => !m.isInternal).map((msg) => {
                const isCustomer = msg.senderType === 'customer';
                const outcome = msg.metadata?.decisionTrace?.pipeline?.validate?.outcome;
                return (
                  <div key={msg.id} style={{ display: 'flex', justifyContent: isCustomer ? 'flex-end' : 'flex-start', width: '100%' }}>
                    <div
                      className={`${classes.messageBubble} ${isCustomer ? classes.messageCustomer : classes.messageAi} ${selectedMessageId === msg.id ? classes.selectedMessage : ''}`}
                      onClick={() => { if (!isCustomer) void loadTrace(msg.id); }}
                    >
                      <MessageRenderer content={msg.content} isCustomer={isCustomer} />
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                        <span className={classes.messageTimestamp}>{formatTime(msg.createdAt)}</span>
                        {!isCustomer && outcome && outcome !== 'passed' && (
                          <Badge size="xs" variant="light" color={outcome === 'blocked' ? 'danger' : 'caution'} style={{ zoom: 0.85 }}>
                            {outcome === 'blocked' ? t('webAi.sandbox.validateBlocked') : t('webAi.sandbox.validateCorrected')}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {messages.filter((m) => !m.isInternal).length === 0 && sessionActive && (
                <Card mt="auto" mb="auto" style={{ textAlign: 'center' }} bg="transparent" withBorder={false}>
                  <Text c="dimmed" size="sm">{t('webAi.sandbox.noMessages')}</Text>
                </Card>
              )}
            </div>
          </Box>

          <Box className={classes.chatInput}>
            <Group wrap="nowrap">
              <TextInput
                placeholder={t('webAi.sandbox.inputPh')}
                style={{ flex: 1 }}
                value={inputText}
                onChange={(e) => setInputText(e.currentTarget.value)}
                onKeyDown={handleKeyDown}
                disabled={!sessionActive || sending}
                autoFocus
              />
              <ActionIcon onClick={handleSendMessage} size="lg" color="primary" variant="filled" disabled={!sessionActive || !inputText.trim() || sending} loading={sending}>
                <IconSend size={20} />
              </ActionIcon>
            </Group>
          </Box>
        </Box>

        {sessionActive && (
          <Box className={classes.debugPanel}>
            <Card withBorder radius="md" p="md" className={classes.debugPanelLeadCard} styles={{ root: { display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' } }}>
              <Group gap="xs" mb="xs">
                <IconRobot size={18} color="var(--mantine-color-primary-5)" />
                <Text fw={600} size="sm">{t('webAi.sandbox.lead')}</Text>
              </Group>
              <Divider mb="sm" />
              <ScrollArea className={classes.debugPanelScroll} type="auto" offsetScrollbars scrollbarSize={6}>
                {lead ? (
                  <Stack gap="xs" pb="xs">
                    <Group justify="space-between">
                      <Text size="xs" c="dimmed">{t('app.name')}</Text>
                      <Text size="xs" fw={500}>{lead.name}</Text>
                    </Group>
                    <Group justify="space-between">
                      <Text size="xs" c="dimmed">{t('webAi.diag.stage')}</Text>
                      <StageBadge stageColor={playgroundStage?.color} stageName={lead.stage} variant="filled" size="xs">
                        {lead.stage}
                      </StageBadge>
                    </Group>
                    <Group justify="space-between">
                      <Text size="xs" c="dimmed">{t('webAi.sandbox.dealValue')}</Text>
                      <Text size="xs" fw={500}>₹{Number(lead.value || 0).toLocaleString('en-IN')}</Text>
                    </Group>
                    <LeadAiPanel leadId={lead.id} refreshKey={messages.length} hideLastReply />
                    <Box mt="xs">
                      <Text size="xs" c="dimmed" mb={4}>{t('webAi.sandbox.aiSummary')}</Text>
                      <Text size="xs" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.3 }}>
                        {lead.aiMemory?.summary || t('webAi.sandbox.noSummary')}
                      </Text>
                    </Box>
                  </Stack>
                ) : (
                  <Text size="xs" c="dimmed">{t('webAi.sandbox.noLead')}</Text>
                )}
              </ScrollArea>
            </Card>

            <Card withBorder radius="md" p="md" className={classes.debugPanelTraceCard} styles={{ root: { display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' } }}>
              <Group gap="xs" mb="xs">
                <IconBulb size={18} color="var(--mantine-color-caution-5)" />
                <Text fw={600} size="sm">{t('webAi.sandbox.howReplied')}</Text>
              </Group>
              <Divider mb="sm" />
              <ScrollArea className={classes.debugPanelScroll} type="auto" offsetScrollbars scrollbarSize={6}>
                {selectedMessageId ? (
                  decisionTrace ? (
                    <ReplyDiagnostics trace={decisionTrace} />
                  ) : (
                    <Text size="xs" c="dimmed">{t('app.loading')}</Text>
                  )
                ) : (
                  <Text size="xs" c="dimmed">{t('webAi.sandbox.clickReply')}</Text>
                )}
              </ScrollArea>
            </Card>

            <BrainV3SandboxPanel conversationId={conversationId} />
          </Box>
        )}
      </Box>
    </Stack>
  );
}
