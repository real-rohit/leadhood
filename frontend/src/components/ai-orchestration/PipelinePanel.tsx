'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useMemo, useState } from 'react';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  Card,
  TextInput,
  ColorInput,
  ActionIcon,
  Modal,
  Loader,
  Badge,
  Select,
  Switch,
  NumberInput,
  Divider,
  TagsInput,
  Tooltip,
  Alert,
  SegmentedControl,
  Box,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  IconPlus,
  IconTrash,
  IconEdit,
  IconArrowUp,
  IconArrowDown,
  IconCheck,
  IconX,
  IconSparkles,
  IconInfoCircle,
  IconRefresh,
  IconChevronDown,
  IconChevronUp,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT, type AppT, type AppKey } from '@/i18n/app';
import { PipelineStageDetails } from './PipelineStageDetails';
import { StageBadge } from '@/components/leads/StageBadge';

type LeadStageKind = 'open' | 'won' | 'lost' | 'future';

type ProgressionTrigger =
  | 'first_customer_reply'
  | 'memory_qualified'
  | 'sales_intent'
  | 'nurture_intent'
  | 'keyword_any'
  | 'artifact_sent'
  | 'artifact_accepted'
  | 'artifact_rejected'
  | 'outcome';

interface ExitCriterion {
  key: string;
  label: string;
}

interface Stage {
  id: string;
  name: string;
  slug?: string | null;
  color: string;
  order: number;
  kind?: LeadStageKind;
  exitCriteria?: ExitCriterion[];
  handoffToHuman?: boolean;
  autoAdvanceToStageId?: string | null;
  aiInstructions?: string | null;
}

interface ProgressionRule {
  id: string;
  toStageSlug: string;
  fromStageSlug?: string | null;
  trigger: ProgressionTrigger;
  config: {
    intent?: string;
    nurtureIntentSlug?: string;
    keywords?: string[];
    outcome?: 'won' | 'lost' | 'future';
  };
  minConfidence: string | number;
  priority: number;
  enabled: boolean;
  forwardOnly: boolean;
}

const stageKindOptions = (t: AppT): { value: LeadStageKind; label: string }[] => [
  { value: 'open', label: t('webAi.pipeline.kindOpen') },
  { value: 'won', label: t('webAi.pipeline.kindWon') },
  { value: 'lost', label: t('webAi.pipeline.kindLost') },
  { value: 'future', label: t('webAi.pipeline.kindFuture') },
];

const TRIGGER_VALUES: ProgressionTrigger[] = [
  'first_customer_reply',
  'memory_qualified',
  'sales_intent',
  'nurture_intent',
  'keyword_any',
  'artifact_sent',
  'artifact_accepted',
  'artifact_rejected',
  'outcome',
];

/** Trigger choices with their label, short hint and longer detail (keys `webAi.pipeline.trig.<value>.*`). */
const triggerOptions = (t: AppT) =>
  TRIGGER_VALUES.map((value) => ({
    value,
    label: t(`webAi.pipeline.trig.${value}.label` as AppKey),
    hint: t(`webAi.pipeline.trig.${value}.hint` as AppKey),
    detail: t(`webAi.pipeline.trig.${value}.detail` as AppKey),
  }));

/** Built-in AI sales intents — system enums, not user-editable. */
const SALES_INTENT_VALUES = [
  'PROPOSAL_REQUEST',
  'CONTRACT_DISCUSSION',
  'CUSTOM_PRICING_REQUEST',
  'PAYMENT_CONFIRMATION',
  'CANCEL_REQUEST',
  'GENERAL_INQUIRY',
  'GREETING',
];
const salesIntentOptions = (t: AppT): { value: string; label: string }[] =>
  SALES_INTENT_VALUES.map((value) => ({ value, label: t(`webAi.pipeline.intent.${value}` as AppKey) }));

interface NurtureIntentVocab {
  id: string;
  slug: string;
  label: string;
  description?: string | null;
  isActive?: boolean;
}

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[/|]+/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, 255);
}

function triggerLabel(trigger: ProgressionTrigger, t: AppT): string {
  return triggerOptions(t).find((o) => o.value === trigger)?.label || trigger;
}

function ruleSummary(
  rule: ProgressionRule,
  t: AppT,
  nurtureBySlug?: Map<string, string>,
): string {
  const cfg = rule.config || {};
  if (rule.trigger === 'sales_intent' && cfg.intent) {
    const opt = salesIntentOptions(t).find((o) => o.value === cfg.intent);
    return opt ? opt.label.split('—')[0].trim() : `intent=${cfg.intent}`;
  }
  if (rule.trigger === 'nurture_intent' && cfg.nurtureIntentSlug) {
    const label = nurtureBySlug?.get(cfg.nurtureIntentSlug);
    return label
      ? `${label} (${cfg.nurtureIntentSlug})`
      : t('webAi.pipeline.nurtureSlug', { slug: cfg.nurtureIntentSlug });
  }
  if (rule.trigger === 'outcome' && cfg.outcome) return `outcome=${cfg.outcome}`;
  if (rule.trigger === 'keyword_any') {
    const n = cfg.keywords?.length || 0;
    return n ? t('webAi.pipeline.nKeywords', { n }) : t('webAi.pipeline.noKeywords');
  }
  return t('webAi.pipeline.always');
}

/**
 * Pipeline & exit criteria (AI Orchestration tab, §10az) — stages (add / edit / delete / reorder,
 * each with its exit criteria and handoff flag) and the auto-move rules that advance leads between
 * them. Moved here from Settings → Pipeline Stages, which was removed.
 */
export function PipelinePanel() {
  const { t } = useT();
  const TRIGGER_OPTIONS = triggerOptions(t);
  const [expandedStageId, setExpandedStageId] = useState<string | null>(null);
  // §10bb: last 7 days per stage — automatic moves in, and moves blocked by its exit criteria.
  const { data: progressionStats = {} } = useQuery<
    Record<string, { movedIn: number; blockedOut: number; topMissing: string[] }>
  >({
    queryKey: ['stageProgressionStats'],
    queryFn: () => api.get('/lead-stages/progression-stats'),
    staleTime: 60_000,
  });
  const queryClient = useQueryClient();
  const [opened, { open, close }] = useDisclosure(false);
  const [ruleOpened, { open: openRule, close: closeRule }] = useDisclosure(false);
  const [editingStage, setEditingStage] = useState<Stage | null>(null);
  const [editingRule, setEditingRule] = useState<ProgressionRule | null>(null);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [draggedOverIdx, setDraggedOverIdx] = useState<number | null>(null);
  const [rulesFilter, setRulesFilter] = useState<'all' | 'enabled' | 'disabled'>('all');

  const [formData, setFormData] = useState<{
    name: string;
    slug: string;
    color: string;
    kind: LeadStageKind;
    exitCriteria: ExitCriterion[];
    handoffToHuman: boolean;
  }>({
    name: '',
    slug: '',
    color: 'var(--color-status-info-fg)',
    kind: 'open',
    exitCriteria: [],
    handoffToHuman: false,
  });

  const [ruleForm, setRuleForm] = useState<{
    toStageSlug: string;
    fromStageSlug: string;
    trigger: ProgressionTrigger;
    intent: string;
    nurtureIntentSlug: string;
    outcome: '' | 'won' | 'lost' | 'future';
    keywords: string[];
    minConfidence: number;
    priority: number;
    enabled: boolean;
    forwardOnly: boolean;
  }>({
    toStageSlug: '',
    fromStageSlug: '',
    trigger: 'keyword_any',
    intent: '',
    nurtureIntentSlug: '',
    outcome: '',
    keywords: [],
    minConfidence: 0.75,
    priority: 10,
    enabled: true,
    forwardOnly: true,
  });

  const { data: stages = [], isLoading } = useQuery<Stage[]>({
    queryKey: ['leadStages'],
    queryFn: async () => {
      const res: any = await api.get('/lead-stages');
      return res;
    },
  });

  const { data: rules = [], isLoading: rulesLoading } = useQuery<ProgressionRule[]>({
    queryKey: ['stageProgressionRules'],
    queryFn: async () => {
      const res: any = await api.get('/lead-stages/progression-rules');
      return res;
    },
  });

  const { data: nurtureIntents = [] } = useQuery<NurtureIntentVocab[]>({
    queryKey: ['nurtureVocabIntents'],
    queryFn: async () => {
      const res: any = await api.get('/v1/nurture/vocab/intents');
      return Array.isArray(res) ? res : [];
    },
  });

  const stageSlugOptions = useMemo(
    () =>
      stages
        .filter((s) => s.slug)
        .map((s) => ({ value: s.slug!, label: `${s.name} (${s.slug})` })),
    [stages],
  );

  const nurtureIntentOptions = useMemo(() => {
    const active = nurtureIntents.filter((i) => i.isActive !== false);
    return active.map((i) => ({
      value: i.slug,
      label: i.description
        ? `${i.label} (${i.slug}) — ${i.description}`
        : `${i.label} (${i.slug})`,
    }));
  }, [nurtureIntents]);

  const nurtureBySlug = useMemo(() => {
    const map = new Map<string, string>();
    for (const i of nurtureIntents) map.set(i.slug, i.label);
    return map;
  }, [nurtureIntents]);

  const filteredRules = useMemo(() => {
    if (rulesFilter === 'enabled') return rules.filter((r) => r.enabled);
    if (rulesFilter === 'disabled') return rules.filter((r) => !r.enabled);
    return rules;
  }, [rules, rulesFilter]);

  const createMutation = useMutation({
    mutationFn: async (data: any) => api.post('/lead-stages', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leadStages'] });
      queryClient.invalidateQueries({ queryKey: ['stageProgressionRules'] });
      notifications.show({
        title: t('app.done'),
        message: t('webAi.pipeline.stageCreated'),
        color: 'success',
        icon: <IconCheck size={16} />,
      });
      closeModal();
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webAi.pipeline.stageCreateFailed'),
        color: 'danger',
        icon: <IconX size={16} />,
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) =>
      api.put(`/lead-stages/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leadStages'] });
      notifications.show({
        title: t('app.done'),
        message: t('webAi.pipeline.stageUpdated'),
        color: 'success',
        icon: <IconCheck size={16} />,
      });
      closeModal();
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webAi.pipeline.stageUpdateFailed'),
        color: 'danger',
        icon: <IconX size={16} />,
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => api.delete(`/lead-stages/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leadStages'] });
      notifications.show({
        title: t('app.done'),
        message: t('webAi.pipeline.stageDeleted'),
        color: 'success',
        icon: <IconCheck size={16} />,
      });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message:
          error.response?.data?.message ||
          t('webAi.pipeline.stageDeleteFailed'),
        color: 'danger',
        icon: <IconX size={16} />,
      });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: async (newStages: Stage[]) => {
      const payload = newStages.map((s, idx) => ({ id: s.id, order: idx }));
      return api.put('/lead-stages/reorder', { stages: payload });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leadStages'] });
    },
  });

  const updateRuleMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) =>
      api.put(`/lead-stages/progression-rules/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stageProgressionRules'] });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webAi.pipeline.ruleUpdateFailed'),
        color: 'danger',
      });
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: async (data: any) => api.post('/lead-stages/progression-rules', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stageProgressionRules'] });
      notifications.show({
        title: t('webAi.pipeline.ruleAdded'),
        message: t('webAi.pipeline.ruleCreated'),
        color: 'success',
        icon: <IconCheck size={16} />,
      });
      closeRuleModal();
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webAi.pipeline.ruleCreateFailed'),
        color: 'danger',
      });
    },
  });

  const saveRuleMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) =>
      api.put(`/lead-stages/progression-rules/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stageProgressionRules'] });
      notifications.show({
        title: t('app.saved'),
        message: t('webAi.pipeline.ruleUpdated'),
        color: 'success',
        icon: <IconCheck size={16} />,
      });
      closeRuleModal();
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webAi.pipeline.ruleSaveFailed'),
        color: 'danger',
      });
    },
  });

  const disableRuleMutation = useMutation({
    mutationFn: async (id: string) => api.delete(`/lead-stages/progression-rules/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stageProgressionRules'] });
      notifications.show({
        title: t('webAi.pipeline.disabledTitle'),
        message: t('webAi.pipeline.ruleDisabled'),
        color: 'neutral',
      });
    },
  });

  const seedRulesMutation = useMutation({
    mutationFn: async (includeStoneTemplate: boolean) =>
      api.post('/lead-stages/progression-rules/seed', { includeStoneTemplate }),
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ['stageProgressionRules'] });
      notifications.show({
        title: t('webAi.pipeline.rulesSeeded'),
        message: t('webAi.pipeline.seedResult', { created: res?.created ?? 0, skipped: res?.skipped ?? 0 }),
        color: 'success',
        icon: <IconCheck size={16} />,
      });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webAi.pipeline.seedFailed'),
        color: 'danger',
      });
    },
  });

  const closeModal = () => {
    setEditingStage(null);
    setFormData({
      name: '',
      slug: '',
      color: 'var(--color-status-info-fg)',
      kind: 'open',
      exitCriteria: [],
        handoffToHuman: false,
    });
    close();
  };

  const closeRuleModal = () => {
    setEditingRule(null);
    setRuleForm({
      toStageSlug: '',
      fromStageSlug: '',
      trigger: 'keyword_any',
      intent: '',
      nurtureIntentSlug: '',
      outcome: '',
      keywords: [],
      minConfidence: 0.75,
      priority: 10,
      enabled: true,
      forwardOnly: true,
    });
    closeRule();
  };

  const handleSave = () => {
    if (!formData.name.trim()) return;
    const payload = {
      name: formData.name.trim(),
      color: formData.color,
      kind: formData.kind,
      slug: formData.slug.trim() || slugify(formData.name),
    };
    if (editingStage) {
      updateMutation.mutate({ id: editingStage.id, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const handleEdit = (stage: Stage) => {
    setEditingStage(stage);
    setFormData({
      name: stage.name,
      slug: stage.slug || slugify(stage.name),
      color: stage.color || 'var(--color-status-info-fg)',
      kind: stage.kind || 'open',
      exitCriteria: stage.exitCriteria || [],
      handoffToHuman: stage.handoffToHuman || false,
    });
    open();
  };

  const openCreateRule = () => {
    setEditingRule(null);
    setRuleForm({
      toStageSlug: stageSlugOptions[0]?.value || '',
      fromStageSlug: '',
      trigger: 'keyword_any',
      intent: '',
      nurtureIntentSlug: '',
      outcome: '',
      keywords: [],
      minConfidence: 0.75,
      priority: 10,
      enabled: true,
      forwardOnly: true,
    });
    openRule();
  };

  const openEditRule = (rule: ProgressionRule) => {
    setEditingRule(rule);
    setRuleForm({
      toStageSlug: rule.toStageSlug,
      fromStageSlug: rule.fromStageSlug || '',
      trigger: rule.trigger,
      intent: rule.config?.intent || '',
      nurtureIntentSlug: rule.config?.nurtureIntentSlug || '',
      outcome: rule.config?.outcome || '',
      keywords: rule.config?.keywords || [],
      minConfidence: Number(rule.minConfidence ?? 0.75),
      priority: rule.priority ?? 0,
      enabled: rule.enabled,
      forwardOnly: rule.forwardOnly !== false,
    });
    openRule();
  };

  const buildRulePayload = () => {
    const config: ProgressionRule['config'] = {};
    if (ruleForm.trigger === 'sales_intent' && ruleForm.intent) {
      config.intent = ruleForm.intent;
    }
    if (ruleForm.trigger === 'nurture_intent' && ruleForm.nurtureIntentSlug) {
      config.nurtureIntentSlug = ruleForm.nurtureIntentSlug.trim();
    }
    if (ruleForm.trigger === 'outcome' && ruleForm.outcome) {
      config.outcome = ruleForm.outcome;
    }
    if (ruleForm.trigger === 'keyword_any') {
      config.keywords = ruleForm.keywords;
    }
    return {
      toStageSlug: ruleForm.toStageSlug,
      fromStageSlug: ruleForm.fromStageSlug || null,
      trigger: ruleForm.trigger,
      config,
      minConfidence: String(ruleForm.minConfidence),
      priority: ruleForm.priority,
      enabled: ruleForm.enabled,
      forwardOnly: ruleForm.forwardOnly,
    };
  };

  const handleSaveRule = () => {
    if (!ruleForm.toStageSlug) return;
    if (ruleForm.trigger === 'sales_intent' && !ruleForm.intent) {
      notifications.show({
        title: t('webAi.pipeline.salesIntentRequired'),
        message: t('webAi.pipeline.salesIntentRequiredMsg'),
        color: 'warning',
      });
      return;
    }
    if (ruleForm.trigger === 'nurture_intent' && !ruleForm.nurtureIntentSlug) {
      notifications.show({
        title: t('webAi.pipeline.nurtureIntentRequired'),
        message: t('webAi.pipeline.nurtureIntentRequiredMsg'),
        color: 'warning',
      });
      return;
    }
    if (ruleForm.trigger === 'keyword_any' && ruleForm.keywords.length === 0) {
      notifications.show({
        title: t('webAi.pipeline.keywordsRequired'),
        message: t('webAi.pipeline.keywordsRequiredMsg'),
        color: 'warning',
      });
      return;
    }
    if (ruleForm.trigger === 'outcome' && !ruleForm.outcome) {
      notifications.show({
        title: t('webAi.pipeline.outcomeRequired'),
        message: t('webAi.pipeline.outcomeRequiredMsg'),
        color: 'warning',
      });
      return;
    }
    const payload = buildRulePayload();
    if (editingRule) {
      saveRuleMutation.mutate({ id: editingRule.id, data: payload });
    } else {
      createRuleMutation.mutate(payload);
    }
  };

  const moveUp = (index: number) => {
    if (index === 0) return;
    const newStages = [...stages];
    const temp = newStages[index - 1];
    newStages[index - 1] = newStages[index];
    newStages[index] = temp;
    reorderMutation.mutate(newStages);
  };

  const moveDown = (index: number) => {
    if (index === stages.length - 1) return;
    const newStages = [...stages];
    const temp = newStages[index + 1];
    newStages[index + 1] = newStages[index];
    newStages[index] = temp;
    reorderMutation.mutate(newStages);
  };

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    setDraggedIdx(index);
    e.dataTransfer.effectAllowed = 'move';
    const target = e.currentTarget;
    setTimeout(() => {
      target.style.opacity = '0.5';
    }, 0);
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (draggedIdx === null || draggedIdx === index) return;
    setDraggedOverIdx(index);
  };

  const handleDragEnd = (e: React.DragEvent<HTMLDivElement>) => {
    e.currentTarget.style.opacity = '1';
    setDraggedIdx(null);
    setDraggedOverIdx(null);
  };

  const handleDrop = (e: React.DragEvent, dropIndex: number) => {
    e.preventDefault();
    if (draggedIdx === null || draggedIdx === dropIndex) {
      setDraggedIdx(null);
      setDraggedOverIdx(null);
      return;
    }
    const newStages = [...stages];
    const [draggedItem] = newStages.splice(draggedIdx, 1);
    newStages.splice(dropIndex, 0, draggedItem);
    reorderMutation.mutate(newStages);
    setDraggedIdx(null);
    setDraggedOverIdx(null);
  };

  return (
    <Stack gap="xl">
      <Group justify="space-between" align="flex-start">
        <div>
          <Text fw={600}>{t('webAi.pipeline.stagesTitle')}</Text>
          <Text c="var(--color-text-secondary)" size="sm">
            {t('webAi.pipeline.stagesHelp')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={open} bg="var(--color-action-primary)">
          {t('webAi.pipeline.addStage')}
        </Button>
      </Group>

      <Alert icon={<IconInfoCircle size={16} />} color="neutral" variant="light">
        <Text size="sm" fw={600} mb={4}>
          {t('webAi.pipeline.howTitle')}
        </Text>
        <Text size="sm">
          {t('webAi.pipeline.howBody')}
        </Text>
      </Alert>

      {isLoading ? (
        <Group justify="center" p="xl">
          <Loader />
        </Group>
      ) : (
        <Card withBorder radius="md" p={0} bg="var(--color-bg-card)">
          {stages.length === 0 ? (
            <Text p="xl" ta="center" c="var(--color-text-secondary)">
              {t('webAi.pipeline.noStages')}
            </Text>
          ) : (
            <Stack gap={0}>
              {stages.map((stage, idx) => (
                <Box
                  key={stage.id}
                  style={{
                    borderBottom: idx < stages.length - 1 ? '1px solid var(--color-border-default)' : 'none',
                  }}
                >
                <Group
                  draggable
                  onDragStart={(e) => handleDragStart(e, idx)}
                  onDragOver={(e) => handleDragOver(e, idx)}
                  onDragEnd={handleDragEnd}
                  onDrop={(e) => handleDrop(e, idx)}
                  justify="space-between"
                  p="md"
                  style={{
                    backgroundColor:
                      draggedOverIdx === idx ? 'var(--color-bg-hover)' : 'var(--color-bg-input)',
                    borderTop:
                      draggedOverIdx === idx && draggedIdx !== null && draggedIdx > idx
                        ? '2px solid var(--color-action-primary)'
                        : 'none',
                    borderBottom:
                      draggedOverIdx === idx && draggedIdx !== null && draggedIdx < idx
                        ? '2px solid var(--color-action-primary)'
                        : 'none',
                    cursor: 'grab',
                    transition: 'background-color 0.2s',
                  }}
                >
                  <Group>
                    <Group gap={4}>
                      <ActionIcon
                        variant="subtle"
                        color="neutral"
                        onClick={() => moveUp(idx)}
                        disabled={idx === 0 || reorderMutation.isPending}
                      >
                        <IconArrowUp size={16} />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        color="neutral"
                        onClick={() => moveDown(idx)}
                        disabled={idx === stages.length - 1 || reorderMutation.isPending}
                      >
                        <IconArrowDown size={16} />
                      </ActionIcon>
                    </Group>
                    <StageBadge
                      stageColor={stage.color}
                      stageName={stage.name}
                      stageKind={stage.kind}
                      variant="dot"
                      size="lg"
                    >
                      {stage.name}
                    </StageBadge>
                    {stage.slug && (
                      <Badge size="xs" variant="outline" color="neutral">
                        {stage.slug}
                      </Badge>
                    )}
                    <Badge
                      size="xs"
                      variant="light"
                      color={stage.exitCriteria?.length ? 'primary' : 'neutral'}
                      style={{ textTransform: 'none' }}
                    >
                      {t('webAi.pipeline.nCriteria', { n: stage.exitCriteria?.length || 0 })}
                    </Badge>
                    {!!stage.aiInstructions?.trim() && (
                      <Badge size="xs" variant="light" color="info" style={{ textTransform: 'none' }}>
                        {t('webAi.pipeline.aiInstructions')}
                      </Badge>
                    )}
                    {stage.handoffToHuman && (
                      <Badge size="xs" variant="light" color="primary" style={{ textTransform: 'none' }}>
                        {t('webAi.pipeline.handsOff')}
                      </Badge>
                    )}
                    {stage.slug && progressionStats[stage.slug]?.movedIn > 0 && (
                      <Badge size="xs" variant="outline" color="primary" style={{ textTransform: 'none' }}>
                        {t('webAi.pipeline.movedIn', { n: progressionStats[stage.slug].movedIn })}
                      </Badge>
                    )}
                    {stage.slug && progressionStats[stage.slug]?.blockedOut > 0 && (
                      <Tooltip
                        label={t('webAi.pipeline.mostMissing', {
                          list: progressionStats[stage.slug].topMissing.join(', ') || '—',
                        })}
                        withArrow
                      >
                        <Badge size="xs" variant="light" color="warning" style={{ textTransform: 'none' }}>
                          {t('webAi.pipeline.blockedOut', { n: progressionStats[stage.slug].blockedOut })}
                        </Badge>
                      </Tooltip>
                    )}
                    {stage.autoAdvanceToStageId && (
                      <Badge size="xs" variant="light" color="primary" style={{ textTransform: 'none' }}>
                        {t('webAi.pipeline.criteriaMet', {
                          stage: stages.find((s) => s.id === stage.autoAdvanceToStageId)?.name || t('webAi.pipeline.stageWord'),
                        })}
                      </Badge>
                    )}
                    {stage.kind && stage.kind !== 'open' && (
                      <Badge
                        size="xs"
                        variant="light"
                        color={
                          stage.kind === 'won'
                            ? 'success'
                            : stage.kind === 'lost'
                              ? 'danger'
                              : 'neutral'
                        }
                      >
                        {t(`webAi.pipeline.kindShort.${stage.kind}` as AppKey)}
                      </Badge>
                    )}
                  </Group>
                  <Group>
                    <Button
                      size="xs"
                      variant="subtle"
                      rightSection={expandedStageId === stage.id ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
                      onClick={() => setExpandedStageId(expandedStageId === stage.id ? null : stage.id)}
                    >
                      {expandedStageId === stage.id ? t('webAi.pipeline.hide') : t('webAi.pipeline.details')}
                    </Button>
                    <ActionIcon variant="subtle" color="info" onClick={() => handleEdit(stage)} aria-label={t('webAi.pipeline.editStage')}>
                      <IconEdit size={16} />
                    </ActionIcon>
                    <ActionIcon
                      variant="subtle"
                      color="danger"
                      onClick={async () => {
                        if (await askConfirm(t('webAi.pipeline.confirmDeleteStage'), { danger: true })) {
                          deleteMutation.mutate(stage.id);
                        }
                      }}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Group>
                </Group>
                {expandedStageId === stage.id && (
                  <PipelineStageDetails stage={stage} stages={stages} rules={rules as any} />
                )}
                </Box>
              ))}
            </Stack>
          )}
        </Card>
      )}

      <Divider />

      <Group justify="space-between" align="flex-start">
        <div>
          <Group gap="xs">
            <IconSparkles size={20} />
            <Title order={3} c="var(--color-text-primary)">
              {t('webAi.pipeline.rulesTitle')}
            </Title>
          </Group>
          <Text c="var(--color-text-secondary)" size="sm" mt={4}>
            {t('webAi.pipeline.rulesHelp')}
          </Text>
        </div>
        <Group>
          <Tooltip label={t('webAi.pipeline.seedTooltip')}>
            <Button
              variant="light"
              leftSection={<IconRefresh size={16} />}
              loading={seedRulesMutation.isPending}
              onClick={() => seedRulesMutation.mutate(true)}
            >
              {t('webAi.pipeline.seedStone')}
            </Button>
          </Tooltip>
          <Button leftSection={<IconPlus size={16} />} onClick={openCreateRule} bg="var(--color-action-primary)">
            {t('webAi.pipeline.addRule')}
          </Button>
        </Group>
      </Group>

      <Alert icon={<IconInfoCircle size={16} />} color="info" variant="light">
        <Stack gap={6}>
          <Text size="sm">
            <b>{t('webAi.pipeline.trig.sales_intent.label')}</b> = {t('webAi.pipeline.salesIntentIs')}{' '}
            <b>{t('webAi.pipeline.trig.nurture_intent.label')}</b> = {t('webAi.pipeline.nurtureIntentIs')}{' '}
            <b>{t('webAi.pipeline.trig.keyword_any.label')}</b> = {t('webAi.pipeline.keywordsIs')}
          </Text>
          <Text size="sm" c="dimmed">
            {t('webAi.pipeline.slugMissingNote')}
          </Text>
        </Stack>
      </Alert>

      <Group justify="space-between">
        <SegmentedControl
          value={rulesFilter}
          onChange={(v) => setRulesFilter(v as typeof rulesFilter)}
          data={[
            { label: t('app.all'), value: 'all' },
            { label: t('webAi.pipeline.enabled'), value: 'enabled' },
            { label: t('webAi.pipeline.disabled'), value: 'disabled' },
          ]}
        />
      </Group>

      {rulesLoading ? (
        <Group justify="center" p="md">
          <Loader size="sm" />
        </Group>
      ) : filteredRules.length === 0 ? (
        <Card withBorder radius="md" p="xl" bg="var(--color-bg-card)">
          <Stack align="center" gap="sm">
            <Text c="var(--color-text-secondary)" ta="center">
              {t('webAi.pipeline.noRules')}
            </Text>
            <Button
              variant="light"
              loading={seedRulesMutation.isPending}
              onClick={() => seedRulesMutation.mutate(true)}
            >
              {t('webAi.pipeline.seedDefaults')}
            </Button>
          </Stack>
        </Card>
      ) : (
        <Stack gap="sm">
          {filteredRules.map((rule) => {
            const target = stages.find((s) => s.slug === rule.toStageSlug);
            return (
              <Card key={rule.id} withBorder radius="md" p="md" bg="var(--color-bg-card)">
                <Group justify="space-between" align="flex-start" wrap="nowrap">
                  <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
                    <Group gap="xs" wrap="wrap">
                      <Badge variant="light" color="primary">
                        {triggerLabel(rule.trigger, t)}
                      </Badge>
                      <Text size="sm" c="var(--color-text-secondary)">
                        →
                      </Text>
                      <Badge variant="filled" color={target ? 'primary' : 'warning'}>
                        {target?.name || rule.toStageSlug}
                      </Badge>
                      {!target && (
                        <Tooltip label={t('webAi.pipeline.slugNotFound')}>
                          <Badge color="warning" variant="outline">
                            {t('webAi.pipeline.missingStage')}
                          </Badge>
                        </Tooltip>
                      )}
                      <Text size="xs" c="dimmed">
                        {ruleSummary(rule, t, nurtureBySlug)}
                      </Text>
                    </Group>
                    <Group gap="md">
                      <Text size="xs" c="dimmed">
                        {t('webAi.pipeline.priorityN', { n: rule.priority })}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {t('webAi.pipeline.minConfN', { n: Number(rule.minConfidence).toFixed(2) })}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {rule.forwardOnly !== false ? t('webAi.pipeline.forwardOnly') : t('webAi.pipeline.anyDirection')}
                      </Text>
                      {rule.fromStageSlug && (
                        <Text size="xs" c="dimmed">
                          {t('webAi.pipeline.fromN', { slug: rule.fromStageSlug })}
                        </Text>
                      )}
                    </Group>
                    {rule.trigger === 'keyword_any' && (rule.config?.keywords?.length || 0) > 0 && (
                      <Group gap={4}>
                        {(rule.config.keywords || []).slice(0, 8).map((kw) => (
                          <Badge key={kw} size="xs" variant="outline" color="neutral">
                            {kw}
                          </Badge>
                        ))}
                        {(rule.config.keywords?.length || 0) > 8 && (
                          <Text size="xs" c="dimmed">
                            {t('webAi.pipeline.plusMore', { n: (rule.config.keywords?.length || 0) - 8 })}
                          </Text>
                        )}
                      </Group>
                    )}
                  </Stack>
                  <Group gap="xs" wrap="nowrap">
                    <Switch
                      checked={rule.enabled}
                      onChange={(e) =>
                        updateRuleMutation.mutate({
                          id: rule.id,
                          data: { enabled: e.currentTarget.checked },
                        })
                      }
                      label={rule.enabled ? t('webAi.buckets.on') : t('webAi.buckets.off')}
                      size="sm"
                    />
                    <ActionIcon variant="subtle" color="info" onClick={() => openEditRule(rule)}>
                      <IconEdit size={16} />
                    </ActionIcon>
                    <ActionIcon
                      variant="subtle"
                      color="danger"
                      onClick={async () => {
                        if (await askConfirm(t('webAi.pipeline.confirmDisableRule'))) {
                          disableRuleMutation.mutate(rule.id);
                        }
                      }}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Group>
                </Group>
              </Card>
            );
          })}
        </Stack>
      )}

      {/* Stage modal */}
      <Modal
        opened={opened}
        onClose={closeModal}
        title={<Title order={4}>{editingStage ? t('webAi.pipeline.editStageTitle') : t('webAi.pipeline.newStageTitle')}</Title>}
        centered
        styles={{
          content: { background: 'var(--color-bg-card)' },
          header: { background: 'var(--color-bg-card)' },
          title: { color: 'var(--color-text-primary)' },
        }}
      >
        <Stack gap="md">
          <TextInput
            label={t('webAi.pipeline.stageName')}
            description={t('webAi.pipeline.stageNameDesc')}
            placeholder={t('webAi.pipeline.stageNamePlaceholder')}
            value={formData.name}
            onChange={(e) => {
              const name = e.target.value;
              setFormData((prev) => ({
                ...prev,
                name,
                slug:
                  !editingStage || !prev.slug || prev.slug === slugify(prev.name)
                    ? slugify(name)
                    : prev.slug,
              }));
            }}
            required
            styles={{
              input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
            }}
          />
          <TextInput
            label={t('webAi.pipeline.slug')}
            description={t('webAi.pipeline.slugDesc')}
            placeholder="ready_to_buy_on_call"
            value={formData.slug}
            onChange={(e) =>
              setFormData({ ...formData, slug: slugify(e.target.value) })
            }
            styles={{
              input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
            }}
          />
          <ColorInput
            label={t('webAi.pipeline.stageColor')}
            description={t('webAi.pipeline.stageColorDesc')}
            value={formData.color}
            onChange={(val) => setFormData({ ...formData, color: val })}
            styles={{
              input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
            }}
          />
          <Select
            label={t('webAi.pipeline.stageKind')}
            description={t('webAi.pipeline.stageKindDesc')}
            data={stageKindOptions(t)}
            value={formData.kind}
            onChange={(val) =>
              setFormData({ ...formData, kind: (val as LeadStageKind) || 'open' })
            }
            comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
            styles={{
              input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
            }}
          />
          <Text size="xs" c="dimmed">
            {t('webAi.pipeline.stageCardNote')}
          </Text>

          <Button
            onClick={handleSave}
            loading={createMutation.isPending || updateMutation.isPending}
            disabled={!formData.name.trim()}
            fullWidth
            mt="md"
            bg="var(--color-action-primary)"
          >
            {editingStage ? t('webAi.pipeline.saveChanges') : t('webAi.pipeline.createStage')}
          </Button>
        </Stack>
      </Modal>

      {/* Rule modal */}
      <Modal
        opened={ruleOpened}
        onClose={closeRuleModal}
        title={
          <Title order={4}>{editingRule ? t('webAi.pipeline.editRuleTitle') : t('webAi.pipeline.newRuleTitle')}</Title>
        }
        centered
        size="lg"
        styles={{
          content: { background: 'var(--color-bg-card)' },
          header: { background: 'var(--color-bg-card)' },
          title: { color: 'var(--color-text-primary)' },
        }}
      >
        <Stack gap="md">
          <Alert icon={<IconInfoCircle size={16} />} color="neutral" variant="light">
            <Text size="sm">
              {t('webAi.pipeline.ruleModalHelp')}
            </Text>
          </Alert>
          <Select
            label={t('webAi.pipeline.whenTrigger')}
            data={TRIGGER_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            value={ruleForm.trigger}
            onChange={(val) =>
              setRuleForm({
                ...ruleForm,
                trigger: (val as ProgressionTrigger) || 'keyword_any',
                intent: '',
                nurtureIntentSlug: '',
                outcome: '',
                keywords: [],
              })
            }
            description={
              TRIGGER_OPTIONS.find((o) => o.value === ruleForm.trigger)?.detail ||
              TRIGGER_OPTIONS.find((o) => o.value === ruleForm.trigger)?.hint
            }
            comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
            styles={{
              input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
            }}
          />
          <Select
            label={t('webAi.pipeline.moveTo')}
            description={t('webAi.pipeline.moveToDesc')}
            data={stageSlugOptions}
            value={ruleForm.toStageSlug}
            onChange={(val) => setRuleForm({ ...ruleForm, toStageSlug: val || '' })}
            searchable
            required
            comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
            styles={{
              input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
            }}
          />
          <Select
            label={t('webAi.pipeline.fromStage')}
            description={t('webAi.pipeline.fromStageDesc')}
            data={[{ value: '', label: t('webAi.pipeline.anyEarlier') }, ...stageSlugOptions]}
            value={ruleForm.fromStageSlug}
            onChange={(val) => setRuleForm({ ...ruleForm, fromStageSlug: val || '' })}
            clearable
            comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
            styles={{
              input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
            }}
          />

          {ruleForm.trigger === 'sales_intent' && (
            <Select
              label={t('webAi.pipeline.trig.sales_intent.label')}
              description={t('webAi.pipeline.salesIntentDesc')}
              data={salesIntentOptions(t)}
              value={ruleForm.intent}
              onChange={(val) => setRuleForm({ ...ruleForm, intent: val || '' })}
              searchable
              required
              nothingFoundMessage={t('webAi.pipeline.noMatchingIntent')}
              comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
              styles={{
                input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
              }}
            />
          )}

          {ruleForm.trigger === 'nurture_intent' && (
            <Select
              label={t('webAi.pipeline.trig.nurture_intent.label')}
              description={
                nurtureIntentOptions.length === 0
                  ? t('webAi.pipeline.noNurtureIntentsYet')
                  : t('webAi.pipeline.nurtureIntentDesc')
              }
              data={nurtureIntentOptions}
              value={ruleForm.nurtureIntentSlug}
              onChange={(val) =>
                setRuleForm({ ...ruleForm, nurtureIntentSlug: val || '' })
              }
              searchable
              required
              nothingFoundMessage={t('webAi.pipeline.noNurtureIntents')}
              comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
              styles={{
                input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
              }}
            />
          )}

          {ruleForm.trigger === 'outcome' && (
            <Select
              label={t('webAi.pipeline.outcome')}
              description={t('webAi.pipeline.outcomeDesc')}
              data={[
                { value: 'won', label: t('webAi.pipeline.outcomeWon') },
                { value: 'lost', label: t('webAi.pipeline.outcomeLost') },
                { value: 'future', label: t('webAi.pipeline.outcomeFuture') },
              ]}
              value={ruleForm.outcome}
              onChange={(val) =>
                setRuleForm({
                  ...ruleForm,
                  outcome: (val as '' | 'won' | 'lost' | 'future') || '',
                })
              }
              comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
              styles={{
                input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
              }}
            />
          )}

          {ruleForm.trigger === 'keyword_any' && (
            <TagsInput
              label={t('webAi.pipeline.trig.keyword_any.label')}
              description={t('webAi.pipeline.keywordsDesc')}
              placeholder={t('webAi.pipeline.keywordsPlaceholder')}
              value={ruleForm.keywords}
              onChange={(keywords) => setRuleForm({ ...ruleForm, keywords })}
              styles={{
                input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
              }}
            />
          )}

          <Group grow>
            <NumberInput
              label={t('webAi.pipeline.priority')}
              description={t('webAi.pipeline.priorityDesc')}
              value={ruleForm.priority}
              onChange={(val) =>
                setRuleForm({ ...ruleForm, priority: typeof val === 'number' ? val : 0 })
              }
              styles={{
                input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
              }}
            />
            <NumberInput
              label={t('webAi.pipeline.minConf')}
              description={t('webAi.pipeline.minConfDesc')}
              decimalScale={2}
              step={0.05}
              min={0}
              max={1}
              value={ruleForm.minConfidence}
              onChange={(val) =>
                setRuleForm({
                  ...ruleForm,
                  minConfidence: typeof val === 'number' ? val : 0.75,
                })
              }
              styles={{
                input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' },
              }}
            />
          </Group>

          <Group>
            <Switch
              label={t('webAi.pipeline.enabled')}
              description={t('webAi.pipeline.enabledDesc')}
              checked={ruleForm.enabled}
              onChange={(e) =>
                setRuleForm({ ...ruleForm, enabled: e.currentTarget.checked })
              }
            />
            <Switch
              label={t('webAi.pipeline.forwardOnly')}
              description={t('webAi.pipeline.forwardOnlyDesc')}
              checked={ruleForm.forwardOnly}
              onChange={(e) =>
                setRuleForm({ ...ruleForm, forwardOnly: e.currentTarget.checked })
              }
            />
          </Group>

          <Button
            onClick={handleSaveRule}
            loading={createRuleMutation.isPending || saveRuleMutation.isPending}
            disabled={!ruleForm.toStageSlug}
            fullWidth
            mt="sm"
            bg="var(--color-action-primary)"
          >
            {editingRule ? t('webAi.pipeline.saveRule') : t('webAi.pipeline.createRule')}
          </Button>
        </Stack>
      </Modal>
    </Stack>
  );
}
