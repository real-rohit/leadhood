'use client';

import React, { useEffect, useState } from 'react';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  Card,
  Badge,
  Table,
  ActionIcon,
  Modal,
  TextInput,
  Textarea,
  Select,
  MultiSelect,
  NumberInput,
  Tabs,
  Alert,
  Loader,
  Switch,
  Tooltip,
  Paper,
  Anchor,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconBrain,
  IconEdit,
  IconTrash,
  IconSparkles,
  IconPlus,
  IconCheck,
  IconX,
  IconInfoCircle,
  IconBug,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { clusterDisplayName } from './AiMistakesSettings';
import { RuleReplayPanel, type RuleReplay } from './RuleReplayPanel';
import { RuleWatchBadge, RuleWatchList, useRuleWatches } from './RuleWatch';
import { RuleReviewChecks } from './RuleReviewChecks';

interface Rule {
  id: string;
  category: string;
  ruleName: string;
  content: string;
  priority: number;
  isActive: boolean;
  /** Which customers get the rule: all | domestic | international (home = org default country code). */
  audience?: RuleAudience;
  /** Customer type slugs the rule applies to; [] = every type. */
  customerTypes?: string[];
}

type RuleAudience = 'all' | 'domestic' | 'international';

interface PendingReview {
  id: string;
  status: string;
  proposedRule: string; // JSON string
  rationale: string;
  createdAt: string;
  /** AI Mistakes cluster this proposal is meant to fix. */
  mistakeClusterKey?: string | null;
  /** Latest replay test of this proposal (null = not run yet). */
  replay?: RuleReplay | null;
}

interface ParsedProposedRule {
  category: string;
  ruleName: string;
  proposedRule: string;
  /** Galti Zero proposals: what approving does to existing rules. */
  action?: 'create' | 'update' | 'merge' | 'deactivate';
  targetRuleName?: string;
  mergeRuleNames?: (string | undefined)[];
  /** Text of the target rule when proposed (update / merge). */
  targetRuleContent?: string;
  audience?: 'all' | 'domestic' | 'international';
}

const REVIEW_ACTION = {
  create: { key: 'webAi.behavior.reviewCreate', color: 'primary' },
  update: { key: 'webAi.behavior.reviewUpdate', color: 'warning' },
  merge: { key: 'webAi.behavior.reviewMerge', color: 'warning' },
  deactivate: { key: 'webAi.behavior.reviewDeactivate', color: 'danger' },
} as const;

export function AiBrainComponent({
  onOpenMistakeCluster,
}: {
  /** Opens a cluster in the AI Mistakes section (from a proposal's "Fixes:" line). */
  onOpenMistakeCluster?: (clusterKey: string) => void;
} = {}) {
  const { t } = useT();
  const CATEGORY_KEYS: Record<string, Parameters<typeof t>[0]> = {
    Tone: 'webAi.behavior.catTone',
    Pricing: 'webAi.behavior.catPricing',
    Objection: 'webAi.behavior.catObjection',
    Qualification: 'webAi.behavior.catQualification',
    Guardrail: 'webAi.behavior.catGuardrail',
    General: 'webAi.behavior.catGeneral',
  };
  const catLabel = (c: string) => (CATEGORY_KEYS[c] ? t(CATEGORY_KEYS[c]) : c);
  const categoryOptions = Object.keys(CATEGORY_KEYS).map((value) => ({ value, label: catLabel(value) }));
  const audienceOptions: { value: RuleAudience; label: string }[] = [
    { value: 'all', label: t('webAi.behavior.audienceAll') },
    { value: 'domestic', label: t('webAi.behavior.audienceDomestic') },
    { value: 'international', label: t('webAi.behavior.audienceInternational') },
  ];
  const [activeRules, setActiveRules] = useState<Rule[]>([]);
  const [pendingReviews, setPendingReviews] = useState<PendingReview[]>([]);
  const [loading, setLoading] = useState(true);
  /** Mistake count per cluster key linked from a pending proposal. */
  const [clusterCounts, setClusterCounts] = useState<Record<string, number>>({});

  // Modals state
  const [openedAddModal, { open: openAddModal, close: closeAddModal }] = useDisclosure(false);
  
  // Inline edit states
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null);
  const [editReviewContent, setEditReviewContent] = useState('');
  
  const [refiningReviewId, setRefiningReviewId] = useState<string | null>(null);
  const [refineInstruction, setRefineInstruction] = useState('');
  const [refineLoading, setRefineLoading] = useState(false);
  const [refinedResult, setRefinedResult] = useState<any>(null); // To store before/after

  // Add rule state (Manual)
  const [manualCategory, setManualCategory] = useState<string>('Tone');
  const [manualRuleName, setManualRuleName] = useState('');
  const [manualContent, setManualContent] = useState('');
  const [manualPriority, setManualPriority] = useState<number | ''>(50);
  const [manualAudience, setManualAudience] = useState<RuleAudience>('all');
  const [manualCustomerTypes, setManualCustomerTypes] = useState<string[]>([]);
  /** Rules tagged only "general" (the old tagging-failure fallback) never match a message. */
  const [retagCount, setRetagCount] = useState(0);
  const [retagging, setRetagging] = useState(false);
  useEffect(() => {
    api
      .post<{ scanned: number }>('/ai/rules/retag-general', { dryRun: true })
      .then((r) => setRetagCount(r?.scanned ?? 0))
      .catch(() => setRetagCount(0));
  }, []);
  const handleRetagGeneral = async () => {
    setRetagging(true);
    try {
      const r = await api.post<{ scanned: number; retagged: number; failed: number }>('/ai/rules/retag-general', { dryRun: false });
      notifications.show({
        title: t('webAi.rules.retagGeneralTitle'),
        message: t('webAi.rules.retagDone', { retagged: r?.retagged ?? 0, scanned: r?.scanned ?? 0 }),
        color: 'success',
      });
      setRetagCount(r?.failed ?? 0);
      fetchData();
    } catch {
      notifications.show({ title: t('webAi.behavior.error'), message: t('app.notSaved'), color: 'danger' });
    } finally {
      setRetagging(false);
    }
  };
  /** Customer types (slug → label) for the "applies to" picker, from /ai/segment-playbooks. */
  const [typeOptions, setTypeOptions] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    api
      .get<Array<{ slug: string; label: string; segmentActive: boolean }>>('/ai/segment-playbooks')
      .then((rows) =>
        setTypeOptions(
          (Array.isArray(rows) ? rows : [])
            .filter((r) => r.segmentActive !== false)
            .map((r) => ({ value: r.slug, label: r.label })),
        ),
      )
      .catch(() => setTypeOptions([]));
  }, []);
  const [manualAdding, setManualAdding] = useState(false);

  // Add rule state (AI Assisted)
  const [aiRuleDescription, setAiRuleDescription] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiGeneratedRule, setAiGeneratedRule] = useState<any>(null);

  // Active Rule Edit state
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editRuleContent, setEditRuleContent] = useState('');

  // Active Rule Refine state
  const [refiningRuleId, setRefiningRuleId] = useState<string | null>(null);
  const [ruleRefineInstruction, setRuleRefineInstruction] = useState('');
  const [ruleRefineLoading, setRuleRefineLoading] = useState(false);
  const [ruleRefinedResult, setRuleRefinedResult] = useState<any>(null);

  // Search and Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const ruleWatches = useRuleWatches();

  const fetchData = async () => {
    try {
      setLoading(true);
      const [rulesRes, reviewsRes] = await Promise.all([
        api.get('/ai/rules'),
        api.get('/ai/rules/reviews/pending'),
      ]) as [any, any];
      const safeActiveRules = Array.isArray(rulesRes) ? rulesRes : (rulesRes?.data || []);
      const safePendingReviews = Array.isArray(reviewsRes) ? reviewsRes : (reviewsRes?.data || []);
      setActiveRules(Array.isArray(safeActiveRules) ? safeActiveRules : []);
      const reviews: PendingReview[] = Array.isArray(safePendingReviews) ? safePendingReviews : [];
      setPendingReviews(reviews);
      const keys = [...new Set(reviews.map((r) => r.mistakeClusterKey).filter((k): k is string => !!k))];
      if (keys.length) {
        const counts = await Promise.all(
          keys.map(async (k) => {
            try {
              const res: any = await api.get(`/ai/mistakes?clusterKey=${encodeURIComponent(k)}&limit=200`);
              const list = Array.isArray(res) ? res : res?.data || [];
              return [k, list.length] as const;
            } catch {
              return [k, 0] as const;
            }
          }),
        );
        setClusterCounts(Object.fromEntries(counts));
      }
      void ruleWatches.reload();
    } catch (error) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.loadFailed'), color: 'danger' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const getCategoryColor = (category: string) => {
    switch (category?.toLowerCase()) {
      case 'tone': return 'primary';
      case 'pricing': return 'primary';
      case 'objection': return 'warning';
      case 'qualification': return 'info';
      case 'guardrail': return 'danger';
      default: return 'neutral';
    }
  };

  // --- Pending Review Actions ---

  const handleApproveReview = async (id: string) => {
    try {
      await api.post(`/ai/rules/reviews/${id}/approve`);
      notifications.show({ title: t('webAi.behavior.approved'), message: t('webAi.behavior.approvedMsg'), color: 'success' });
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.approveFailed'), color: 'danger' });
    }
  };

  const handleRejectReview = async (id: string) => {
    try {
      await api.post(`/ai/rules/reviews/${id}/reject`);
      notifications.show({ title: t('webAi.behavior.rejected'), message: t('webAi.behavior.rejectedMsg'), color: 'neutral' });
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.rejectFailed'), color: 'danger' });
    }
  };

  const handleSaveReviewEdit = async (id: string) => {
    try {
      await api.put(`/ai/rules/reviews/${id}`, { proposedRule: editReviewContent });
      notifications.show({ title: t('app.saved'), message: t('webAi.behavior.reviewUpdated'), color: 'success' });
      setEditingReviewId(null);
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('app.notSaved'), color: 'danger' });
    }
  };

  const handleRefineReview = async (id: string, originalText: string) => {
    if (!refineInstruction) return;
    try {
      setRefineLoading(true);
      const res = await api.post('/ai/rules/refine', {
        ruleText: originalText,
        refinementInstruction: refineInstruction,
      }) as any;
      setRefinedResult({ original: originalText, new: res.refinedRule, explanation: res.explanation });
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.refineFailed'), color: 'danger' });
    } finally {
      setRefineLoading(false);
    }
  };

  const handleAcceptRefinement = async (id: string) => {
    try {
      await api.put(`/ai/rules/reviews/${id}`, { proposedRule: refinedResult.new });
      notifications.show({ title: t('webAi.behavior.updated'), message: t('webAi.behavior.refineApplied'), color: 'success' });
      setRefiningReviewId(null);
      setRefineInstruction('');
      setRefinedResult(null);
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.refineSaveFailed'), color: 'danger' });
    }
  };

  // --- Active Rule Actions ---

  const handleToggleRule = async (id: string, currentStatus: boolean) => {
    try {
      await api.put(`/ai/rules/${id}`, { isActive: !currentStatus });
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.statusFailed'), color: 'danger' });
    }
  };

  const handleCustomerTypesChange = async (id: string, customerTypes: string[]) => {
    try {
      await api.put(`/ai/rules/${id}`, { customerTypes });
      setActiveRules((prev) => prev.map((r) => (r.id === id ? { ...r, customerTypes } : r)));
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('app.notSaved'), color: 'danger' });
    }
  };

  const handleAudienceChange = async (id: string, audience: RuleAudience) => {
    try {
      await api.put(`/ai/rules/${id}`, { audience });
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.saveFailed'), color: 'danger' });
    }
  };

  const handleDeleteRule = async (id: string) => {
    try {
      await api.delete(`/ai/rules/${id}`);
      notifications.show({ title: t('webAi.behavior.deleted'), message: t('webAi.behavior.deletedMsg'), color: 'success' });
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.deleteFailed'), color: 'danger' });
    }
  };

  const handleSaveRuleEdit = async (id: string) => {
    try {
      await api.put(`/ai/rules/${id}`, { content: editRuleContent });
      notifications.show({ title: t('app.saved'), message: t('webAi.behavior.ruleUpdated'), color: 'success' });
      setEditingRuleId(null);
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.saveFailed'), color: 'danger' });
    }
  };

  const handleRefineRule = async (id: string, originalText: string) => {
    if (!ruleRefineInstruction) return;
    try {
      setRuleRefineLoading(true);
      const res = await api.post('/ai/rules/refine', {
        ruleText: originalText,
        refinementInstruction: ruleRefineInstruction,
      }) as any;
      setRuleRefinedResult({ original: originalText, new: res.refinedRule, explanation: res.explanation });
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.refineFailed'), color: 'danger' });
    } finally {
      setRuleRefineLoading(false);
    }
  };

  const handleAcceptRuleRefinement = async (id: string) => {
    try {
      await api.put(`/ai/rules/${id}`, { content: ruleRefinedResult.new });
      notifications.show({ title: t('webAi.behavior.updated'), message: t('webAi.behavior.refineApplied'), color: 'success' });
      setRefiningRuleId(null);
      setRuleRefineInstruction('');
      setRuleRefinedResult(null);
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.refineSaveFailed'), color: 'danger' });
    }
  };

  // --- Add Rule Actions ---

  const handleAddManualRule = async () => {
    if (!manualRuleName || !manualContent) return;
    try {
      setManualAdding(true);
      await api.post('/ai/rules', {
        category: manualCategory,
        ruleName: manualRuleName,
        content: manualContent,
        priority: manualPriority || 50,
        isActive: true,
        audience: manualAudience,
        customerTypes: manualCustomerTypes,
      });
      notifications.show({ title: t('webAi.behavior.added'), message: t('webAi.behavior.addedMsg'), color: 'success' });
      closeAddModal();
      fetchData();
      // Reset
      setManualRuleName('');
      setManualContent('');
      setManualPriority(50);
      setManualAudience('all');
      setManualCustomerTypes([]);
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.addFailed'), color: 'danger' });
    } finally {
      setManualAdding(false);
    }
  };

  const handleGenerateAiRule = async () => {
    if (!aiRuleDescription) return;
    try {
      setAiGenerating(true);
      const res = await api.post('/ai/rules/refine', {
        ruleText: '',
        refinementInstruction: aiRuleDescription,
      }) as any;
      setAiGeneratedRule(res);
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.genFailed'), color: 'danger' });
    } finally {
      setAiGenerating(false);
    }
  };

  const handleAddAiGeneratedRule = async () => {
    if (!aiGeneratedRule) return;
    try {
      setManualAdding(true); // Reuse loading state
      await api.post('/ai/rules', {
        category: aiGeneratedRule.category || 'General',
        ruleName: aiGeneratedRule.ruleName || 'Generated Rule',
        content: aiGeneratedRule.refinedRule,
        priority: 50,
        isActive: true,
        audience: manualAudience,
        customerTypes: manualCustomerTypes,
      });
      notifications.show({ title: t('webAi.behavior.added'), message: t('webAi.behavior.aiAddedMsg'), color: 'success' });
      closeAddModal();
      setAiGeneratedRule(null);
      setAiRuleDescription('');
      fetchData();
    } catch (e) {
      notifications.show({ title: t('webAi.behavior.error'), message: t('webAi.behavior.addFailed'), color: 'danger' });
    } finally {
      setManualAdding(false);
    }
  };

  if (loading) {
    return <Loader mt="xl" />;
  }

  const filteredActiveRules = (activeRules || []).filter(rule => {
    const matchesSearch = rule.ruleName.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          rule.content.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = categoryFilter ? rule.category === categoryFilter : true;
    return matchesSearch && matchesCategory;
  });

  return (
    <Stack gap="xl">
      <Group justify="space-between">
        <div>
          <Title order={2} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <IconBrain size={28} /> {t('webAi.behavior.title')}
          </Title>
          <Text c="dimmed">{t('webAi.behavior.intro')}</Text>
        </div>
        <Group gap="xs">
          {retagCount > 0 && (
            <Button
              variant="light"
              color="warning"
              loading={retagging}
              title={t('webAi.rules.retagGeneralHelp')}
              onClick={handleRetagGeneral}
            >
              {t('webAi.rules.retagGeneral', { count: retagCount })}
            </Button>
          )}
          <Button leftSection={<IconPlus size={16} />} onClick={openAddModal}>
            {t('webAi.behavior.addRule')}
          </Button>
        </Group>
      </Group>

      {/* Section 1: Pending Approvals */}
      {(pendingReviews || []).length > 0 && (
        <Stack gap="md">
          <Title order={4} c="warning">{t('webAi.behavior.pendingTitle')}</Title>
          {(pendingReviews || []).map((review) => {
            let parsed: ParsedProposedRule | null = null;
            try { parsed = JSON.parse(review.proposedRule); } catch (e) { }

            const ruleText = parsed?.proposedRule || review.proposedRule;

            return (
              <Card key={review.id} withBorder shadow="sm" radius="md" p="md">
                <Group justify="space-between" mb="xs">
                  <Group>
                    <IconBrain color="var(--mantine-color-primary-5)" size={20} />
                    <Text fw={600}>{t('webAi.behavior.proposed')}</Text>
                  </Group>
                  <Badge color={getCategoryColor(parsed?.category || 'General')}>{catLabel(parsed?.category || 'General')}</Badge>
                </Group>
                
                <Text size="sm" fw={600} mt="sm">{t('webAi.behavior.ruleNameIs', { name: parsed?.ruleName || t('webAi.behavior.autoGenerated') })}</Text>
                {parsed?.action && REVIEW_ACTION[parsed.action] && (
                  <Group gap={6} mt={4}>
                    <Badge variant="light" color={REVIEW_ACTION[parsed.action].color}>{t(REVIEW_ACTION[parsed.action].key)}</Badge>
                    {parsed.targetRuleName && <Text size="xs" c="dimmed">{parsed.targetRuleName}</Text>}
                    {(parsed.mergeRuleNames || []).filter(Boolean).length > 0 && (
                      <Text size="xs" c="dimmed">{t('webAi.behavior.reviewSwitchesOff', { names: (parsed.mergeRuleNames || []).filter(Boolean).join(', ') })}</Text>
                    )}
                    {parsed.audience && parsed.audience !== 'all' && (
                      <Text size="xs" c="dimmed">{t('webAi.behavior.reviewAudience', { audience: parsed.audience })}</Text>
                    )}
                  </Group>
                )}
                {parsed?.targetRuleContent && (parsed.action === 'update' || parsed.action === 'merge') && (
                  <Text size="xs" c="dimmed" mt={4} style={{ whiteSpace: 'pre-wrap' }}>
                    {t('webAi.behavior.reviewCurrentText')} {parsed.targetRuleContent}
                  </Text>
                )}
                <RuleReviewChecks checks={(parsed as { checks?: unknown } | null)?.checks} />
                
                {editingReviewId === review.id ? (
                  <Textarea
                    mt="xs"
                    value={editReviewContent}
                    onChange={(e) => setEditReviewContent(e.currentTarget.value)}
                    minRows={3}
                  />
                ) : (
                  <Paper withBorder p="sm" mt="xs" radius="sm">
                    <Text size="sm">"{ruleText}"</Text>
                  </Paper>
                )}

                <Text size="xs" c="dimmed" mt="sm">{t('webAi.behavior.rationale', { text: review.rationale })}</Text>
                {review.mistakeClusterKey && (
                  <Group gap={4} mt={6} wrap="nowrap">
                    <IconBug size={14} color="var(--mantine-color-warning-6)" style={{ flexShrink: 0 }} />
                    {onOpenMistakeCluster ? (
                      <Anchor component="button" type="button" size="xs" onClick={() => onOpenMistakeCluster(review.mistakeClusterKey!)}>
                        {t('webAi.behavior.fixesCluster', {
                          name: clusterDisplayName(review.mistakeClusterKey, t('webAi.mistakes.noCluster')),
                          n: clusterCounts[review.mistakeClusterKey] ?? 0,
                        })}
                      </Anchor>
                    ) : (
                      <Text size="xs">
                        {t('webAi.behavior.fixesCluster', {
                          name: clusterDisplayName(review.mistakeClusterKey, t('webAi.mistakes.noCluster')),
                          n: clusterCounts[review.mistakeClusterKey] ?? 0,
                        })}
                      </Text>
                    )}
                  </Group>
                )}

                <RuleReplayPanel reviewId={review.id} initial={review.replay ?? null} />

                {/* AI Refine Chat UI */}
                {refiningReviewId === review.id && (
                  <Card withBorder mt="md">
                    {!refinedResult ? (
                      <Stack gap="xs">
                        <Text size="sm" fw={600}><IconSparkles size={14}/> {t('webAi.behavior.tellImprove')}</Text>
                        <Textarea 
                          placeholder={t('webAi.behavior.improvePlaceholder')}
                          value={refineInstruction}
                          onChange={(e) => setRefineInstruction(e.currentTarget.value)}
                        />
                        <Group justify="flex-end">
                          <Button size="xs" variant="light" onClick={() => setRefiningReviewId(null)}>{t('app.cancel')}</Button>
                          <Button size="xs" leftSection={<IconSparkles size={14}/>} loading={refineLoading} onClick={() => handleRefineReview(review.id, ruleText)}>{t('webAi.behavior.genRefine')}</Button>
                        </Group>
                      </Stack>
                    ) : (
                      <Stack gap="xs">
                        <Text size="sm" fw={600} c="success">{t('webAi.behavior.refineDone')}</Text>
                        <Text size="xs" c="dimmed">{t('webAi.behavior.explanation', { text: refinedResult.explanation })}</Text>
                        <Group align="flex-start" grow>
                          <Stack gap={4}>
                            <Text size="xs" fw={600}>{t('webAi.behavior.before')}</Text>
                            <Text size="sm" c="danger" style={{textDecoration: 'line-through'}}>{refinedResult.original}</Text>
                          </Stack>
                          <Stack gap={4}>
                            <Text size="xs" fw={600}>{t('webAi.behavior.after')}</Text>
                            <Text size="sm" c="success">{refinedResult.new}</Text>
                          </Stack>
                        </Group>
                        <Group justify="flex-end" mt="sm">
                          <Button size="xs" variant="light" color="neutral" onClick={() => setRefinedResult(null)}>{t('webAi.behavior.tryAgain')}</Button>
                          <Button size="xs" color="success" onClick={() => handleAcceptRefinement(review.id)}>{t('webAi.behavior.acceptRefine')}</Button>
                        </Group>
                      </Stack>
                    )}
                  </Card>
                )}

                <Group mt="md" gap="xs">
                  {editingReviewId === review.id ? (
                    <>
                      <Button size="xs" color="success" onClick={() => handleSaveReviewEdit(review.id)}>{t('webAi.behavior.saveChanges')}</Button>
                      <Button size="xs" variant="default" onClick={() => setEditingReviewId(null)}>{t('app.cancel')}</Button>
                    </>
                  ) : refiningReviewId === review.id ? null : (
                    <>
                      <Button size="xs" color="success" leftSection={<IconCheck size={14} />} onClick={() => handleApproveReview(review.id)}>{t('webAi.behavior.approve')}</Button>
                      <Button size="xs" variant="default" leftSection={<IconEdit size={14} />} onClick={() => {
                        setEditingReviewId(review.id);
                        setEditReviewContent(ruleText);
                      }}>{t('app.edit')}</Button>
                      <Button size="xs" variant="light" color="primary" leftSection={<IconSparkles size={14} />} onClick={() => setRefiningReviewId(review.id)}>{t('webAi.behavior.refineAi')}</Button>
                      <Button size="xs" color="danger" variant="subtle" leftSection={<IconX size={14} />} onClick={() => handleRejectReview(review.id)}>{t('webAi.behavior.reject')}</Button>
                    </>
                  )}
                </Group>
              </Card>
            );
          })}
        </Stack>
      )}

      {/* Section 2: Active Rules Table */}
      <Card withBorder radius="md">
        <Group justify="space-between" mb="md">
          <Title order={4}>{t('webAi.behavior.activeTitle')}</Title>
          <Group>
            <Select
              placeholder={t('webAi.behavior.filterCategory')}
              data={categoryOptions}
              value={categoryFilter}
              onChange={setCategoryFilter}
              clearable
              w={200}
            />
            <TextInput
              placeholder={t('webAi.behavior.searchRules')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.currentTarget.value)}
              w={250}
            />
          </Group>
        </Group>
        <Table verticalSpacing="sm" striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webAi.behavior.category')}</Table.Th>
              <Table.Th>{t('webAi.behavior.ruleName')}</Table.Th>
              <Table.Th>{t('webAi.behavior.ruleContent')}</Table.Th>
              <Table.Th>{t('webAi.behavior.priority')}</Table.Th>
              <Table.Th>{t('webAi.behavior.audience')}</Table.Th>
              <Table.Th>{t('webAi.behavior.active')}</Table.Th>
              <Table.Th>{t('webAi.behavior.actions')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {filteredActiveRules.length === 0 ? (
              <Table.Tr>
                <Table.Td colSpan={7}>
                  <Text c="dimmed" ta="center">{t('webAi.behavior.noMatch')}</Text>
                </Table.Td>
              </Table.Tr>
            ) : (
              filteredActiveRules.map((rule) => (
                <React.Fragment key={rule.id}>
                  <Table.Tr>
                    <Table.Td>
                      <Badge color={getCategoryColor(rule.category)}>{catLabel(rule.category)}</Badge>
                    </Table.Td>
                    <Table.Td fw={500}>
                      <Group gap={6} wrap="nowrap">
                        {rule.ruleName}
                        <RuleWatchBadge watch={ruleWatches.byRule[rule.id]} />
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      {editingRuleId === rule.id ? (
                        <Textarea 
                          value={editRuleContent} 
                          onChange={(e) => setEditRuleContent(e.currentTarget.value)}
                          autosize minRows={2}
                        />
                      ) : (
                        <Text size="sm" lineClamp={3}>"{rule.content}"</Text>
                      )}
                    </Table.Td>
                    <Table.Td>{rule.priority}</Table.Td>
                    <Table.Td>
                      <Select
                        size="xs"
                        w={150}
                        data={audienceOptions}
                        value={rule.audience || 'all'}
                        allowDeselect={false}
                        onChange={(val) => val && handleAudienceChange(rule.id, val as RuleAudience)}
                        aria-label={t('webAi.behavior.audience')}
                      />
                      {typeOptions.length > 0 && (
                        <MultiSelect
                          size="xs"
                          w={150}
                          mt={4}
                          data={typeOptions}
                          value={rule.customerTypes ?? []}
                          placeholder={t('webAi.rules.customerTypesAll')}
                          onChange={(vals) => handleCustomerTypesChange(rule.id, vals)}
                          aria-label={t('webAi.rules.customerTypes')}
                          clearable
                        />
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Switch 
                        checked={rule.isActive} 
                        onChange={() => handleToggleRule(rule.id, rule.isActive)} 
                        size="sm"
                      />
                    </Table.Td>
                    <Table.Td>
                      <Group gap="xs" wrap="nowrap">
                        {editingRuleId === rule.id ? (
                          <>
                            <ActionIcon color="success" variant="light" onClick={() => handleSaveRuleEdit(rule.id)}><IconCheck size={16}/></ActionIcon>
                            <ActionIcon color="neutral" variant="subtle" onClick={() => setEditingRuleId(null)}><IconX size={16}/></ActionIcon>
                          </>
                        ) : (
                          <>
                            <Tooltip label={t('webAi.behavior.editDirect')}>
                              <ActionIcon variant="subtle" color="neutral" onClick={() => { setEditingRuleId(rule.id); setEditRuleContent(rule.content); }}>
                                <IconEdit size={16} />
                              </ActionIcon>
                            </Tooltip>
                            <Tooltip label={t('webAi.behavior.refineAi')}>
                              <ActionIcon variant="subtle" color="primary" onClick={() => setRefiningRuleId(refiningRuleId === rule.id ? null : rule.id)}>
                                <IconSparkles size={16} />
                              </ActionIcon>
                            </Tooltip>
                            <Tooltip label={t('webAi.behavior.deleteRule')}>
                              <ActionIcon variant="subtle" color="danger" onClick={() => handleDeleteRule(rule.id)}>
                                <IconTrash size={16} />
                              </ActionIcon>
                            </Tooltip>
                          </>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                  {/* Inline AI Edit Chat for Active Rules */}
                  {refiningRuleId === rule.id && (
                    <Table.Tr>
                      <Table.Td colSpan={7}>
                        <Card withBorder>
                          {!ruleRefinedResult ? (
                            <Stack gap="xs">
                              <Text size="sm" fw={600}><IconSparkles size={14}/> {t('webAi.behavior.instructRefine')}</Text>
                              <Textarea 
                                placeholder={t('webAi.behavior.refinePlaceholder')}
                                value={ruleRefineInstruction}
                                onChange={(e) => setRuleRefineInstruction(e.currentTarget.value)}
                              />
                              <Group justify="flex-end">
                                <Button size="xs" variant="light" onClick={() => setRefiningRuleId(null)}>{t('app.cancel')}</Button>
                                <Button size="xs" leftSection={<IconSparkles size={14}/>} loading={ruleRefineLoading} onClick={() => handleRefineRule(rule.id, rule.content)}>{t('webAi.behavior.genRefine')}</Button>
                              </Group>
                            </Stack>
                          ) : (
                            <Stack gap="xs">
                              <Text size="sm" fw={600} c="success">{t('webAi.behavior.refineDone')}</Text>
                              <Text size="xs" c="dimmed">{t('webAi.behavior.explanation', { text: ruleRefinedResult.explanation })}</Text>
                              <Group align="flex-start" grow>
                                <Stack gap={4}>
                                  <Text size="xs" fw={600}>{t('webAi.behavior.before')}</Text>
                                  <Text size="sm" c="danger" style={{textDecoration: 'line-through'}}>{ruleRefinedResult.original}</Text>
                                </Stack>
                                <Stack gap={4}>
                                  <Text size="xs" fw={600}>{t('webAi.behavior.after')}</Text>
                                  <Text size="sm" c="success">{ruleRefinedResult.new}</Text>
                                </Stack>
                              </Group>
                              <Group justify="flex-end" mt="sm">
                                <Button size="xs" variant="light" color="neutral" onClick={() => setRuleRefinedResult(null)}>{t('webAi.behavior.tryAgain')}</Button>
                                <Button size="xs" color="success" onClick={() => handleAcceptRuleRefinement(rule.id)}>{t('webAi.behavior.saveToActive')}</Button>
                              </Group>
                            </Stack>
                          )}
                        </Card>
                      </Table.Td>
                    </Table.Tr>
                  )}
                </React.Fragment>
              ))
            )}
          </Table.Tbody>
        </Table>
      </Card>

      {/* Section 3: Rule watch after approval */}
      <RuleWatchList watches={ruleWatches.watches} onChanged={() => void ruleWatches.reload()} />

      {/* Add Rule Modal */}
      <Modal opened={openedAddModal} onClose={closeAddModal} title={<Title order={4}>{t('webAi.behavior.addNew')}</Title>} size="lg">
        <Tabs defaultValue="manual">
          <Tabs.List>
            <Tabs.Tab value="manual" leftSection={<IconEdit size={14} />}>{t('webAi.behavior.manual')}</Tabs.Tab>
            <Tabs.Tab value="ai" leftSection={<IconSparkles size={14} />}>{t('webAi.behavior.aiAssisted')}</Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="manual" pt="md">
            <Stack>
              <Select
                label={t('webAi.behavior.category')}
                data={categoryOptions}
                value={manualCategory}
                onChange={(val) => setManualCategory(val || 'General')}
                required
              />
              <TextInput 
                label={t('webAi.behavior.ruleName')}
                placeholder={t('webAi.behavior.ruleNamePlaceholder')}
                value={manualRuleName} 
                onChange={(e) => setManualRuleName(e.currentTarget.value)} 
                required 
              />
              <Textarea 
                label={t('webAi.behavior.ruleContent')}
                placeholder={t('webAi.behavior.contentPlaceholder')}
                minRows={3} 
                value={manualContent} 
                onChange={(e) => setManualContent(e.currentTarget.value)} 
                required 
              />
              <NumberInput 
                label={t('webAi.behavior.priorityRange')}
                description={t('webAi.behavior.priorityDesc')}
                value={manualPriority} 
                onChange={(val) => setManualPriority(typeof val === 'number' ? val : '')} 
                min={0} max={100} 
              />
              <Select
                label={t('webAi.behavior.audience')}
                description={t('webAi.behavior.audienceDesc')}
                data={audienceOptions}
                value={manualAudience}
                allowDeselect={false}
                onChange={(val) => setManualAudience((val as RuleAudience) || 'all')}
              />
              <MultiSelect
                label={t('webAi.rules.customerTypes')}
                description={t('webAi.rules.customerTypesHelp')}
                data={typeOptions}
                value={manualCustomerTypes}
                onChange={setManualCustomerTypes}
                placeholder={t('webAi.rules.customerTypesAll')}
                clearable
              />
              <Group justify="flex-end" mt="md">
                <Button variant="default" onClick={closeAddModal}>{t('app.cancel')}</Button>
                <Button onClick={handleAddManualRule} loading={manualAdding}>{t('webAi.behavior.addRule')}</Button>
              </Group>
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="ai" pt="md">
            <Stack>
              <Alert icon={<IconInfoCircle size={16} />} color="info" variant="light">
                {t('webAi.behavior.describeHelp')}
              </Alert>
              <Textarea
                label={t('webAi.behavior.describeLabel')}
                placeholder={t('webAi.behavior.describePlaceholder')}
                minRows={4}
                value={aiRuleDescription}
                onChange={(e) => setAiRuleDescription(e.currentTarget.value)}
              />
              
              {!aiGeneratedRule ? (
                <Button leftSection={<IconSparkles size={16} />} onClick={handleGenerateAiRule} loading={aiGenerating}>
                  {t('webAi.behavior.genRule')}
                </Button>
              ) : (
                <Card withBorder mt="sm">
                  <Stack gap="xs">
                    <Group justify="space-between">
                      <Badge color={getCategoryColor(aiGeneratedRule.category)}>{aiGeneratedRule.category}</Badge>
                      <Text size="xs" c="dimmed">{t('webAi.behavior.suggestedPriority', { n: 50 })}</Text>
                    </Group>
                    <Text fw={600}>{aiGeneratedRule.ruleName}</Text>
                    <Text size="sm">"{aiGeneratedRule.refinedRule}"</Text>
                    <Select
                      mt="sm"
                      label={t('webAi.behavior.audience')}
                      description={t('webAi.behavior.audienceDesc')}
                      data={audienceOptions}
                      value={manualAudience}
                      allowDeselect={false}
                      onChange={(val) => setManualAudience((val as RuleAudience) || 'all')}
                    />
                    <MultiSelect
                      mt="sm"
                      label={t('webAi.rules.customerTypes')}
                      description={t('webAi.rules.customerTypesHelp')}
                      data={typeOptions}
                      value={manualCustomerTypes}
                      onChange={setManualCustomerTypes}
                      placeholder={t('webAi.rules.customerTypesAll')}
                      clearable
                    />
                    <Button mt="sm" color="success" onClick={handleAddAiGeneratedRule} loading={manualAdding}>{t('webAi.behavior.addToBrain')}</Button>
                    <Button variant="subtle" onClick={() => setAiGeneratedRule(null)}>{t('webAi.behavior.tryAgain')}</Button>
                  </Stack>
                </Card>
              )}
            </Stack>
          </Tabs.Panel>
        </Tabs>
      </Modal>

    </Stack>
  );
}

export default function AiBrainPage(props: { onOpenMistakeCluster?: (clusterKey: string) => void }) {
  return <AiBrainComponent {...props} />;
}
