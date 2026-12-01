'use client';

import React, { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  MultiSelect,
  NumberInput,
  Stack,
  Switch,
  TagsInput,
  Text,
} from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';

const QUERY_KEY = ['ai-settings-rule-improvement'] as const;
const AUTO_LIST_KEY = ['ai-rules-auto-approved'] as const;
const EDIT_ROLES = ['owner', 'admin', 'manager'];
const CATEGORY_SUGGESTIONS = ['Tone', 'Pricing', 'Objection', 'Qualification', 'Guardrail', 'General'];

type ReviewAction = 'create' | 'update' | 'merge' | 'deactivate';
type AutoApprove = {
  enabled: boolean;
  categories: string[];
  actions: ReviewAction[];
  minFixRate: number;
  maxRegressions: number;
  dailyMax: number;
};
type Settings = { maxCoreRules: number; ruleReplayDailyCap: number; ruleAutoApprove: AutoApprove };
type Patch = { maxCoreRules?: number; ruleReplayDailyCap?: number; ruleAutoApprove?: Partial<AutoApprove> };
type AutoReview = { id: string; proposedRule: string; updatedAt: string };

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Self-improving rules (backend: GET/PUT /ai/settings/rule-improvement, GET
 * /ai/rules/reviews/auto-approved, POST /ai/rules/reviews/:id/rollback; MCP
 * get/update_ai_orchestration_settings, rollback_ai_rule_review). Always-on rule limit and
 * auto-approve of replay-tested rule changes (off by default).
 */
export function RuleImprovementCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { userRole, isSuperAdmin } = usePermissions();
  const canEdit = isSuperAdmin || EDIT_ROLES.includes(userRole || '');

  const { data: saved, isLoading } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api.get<Settings>('/ai/settings/rule-improvement'),
  });
  const { data: autoReviews } = useQuery({
    queryKey: AUTO_LIST_KEY,
    queryFn: () => api.get<AutoReview[]>('/ai/rules/reviews/auto-approved?days=7'),
  });

  const [maxCore, setMaxCore] = useState(25);
  const [replayCap, setReplayCap] = useState(10);
  const [categories, setCategories] = useState<string[]>([]);
  const [actions, setActions] = useState<ReviewAction[]>([]);
  const [fixPct, setFixPct] = useState(80);
  const [maxRegressions, setMaxRegressions] = useState(0);
  const [dailyMax, setDailyMax] = useState(3);
  const reset = (s: Settings) => {
    setMaxCore(s.maxCoreRules);
    setReplayCap(s.ruleReplayDailyCap ?? 10);
    setCategories(s.ruleAutoApprove.categories);
    setActions(s.ruleAutoApprove.actions);
    setFixPct(Math.round(s.ruleAutoApprove.minFixRate * 100));
    setMaxRegressions(s.ruleAutoApprove.maxRegressions);
    setDailyMax(s.ruleAutoApprove.dailyMax);
  };
  useEffect(() => {
    if (saved) reset(saved);
  }, [saved]);

  const auto = saved?.ruleAutoApprove;
  const dirty =
    !!saved &&
    !!auto &&
    (maxCore !== saved.maxCoreRules ||
      replayCap !== (saved.ruleReplayDailyCap ?? 10) ||
      !sameList(categories, auto.categories) ||
      !sameList(actions, auto.actions) ||
      fixPct !== Math.round(auto.minFixRate * 100) ||
      maxRegressions !== auto.maxRegressions ||
      dailyMax !== auto.dailyMax);

  const save = useMutation({
    mutationFn: (body: Patch) => api.put<Settings>('/ai/settings/rule-improvement', body),
    onSuccess: (res) => {
      queryClient.setQueryData(QUERY_KEY, res);
      notifications.show({ message: t('webAi.ruleImprove.saved'), color: 'success' });
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webAi.ruleImprove.saveFailed'), message: err.message, color: 'danger' }),
  });

  const rollback = useMutation({
    mutationFn: (id: string) => api.post(`/ai/rules/reviews/${id}/rollback`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: AUTO_LIST_KEY });
      notifications.show({ message: t('webAi.ruleImprove.rolledBack'), color: 'success' });
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webAi.ruleImprove.rollbackFailed'), message: err.message, color: 'danger' }),
  });

  const saveAll = () =>
    save.mutate({
      maxCoreRules: maxCore,
      ruleReplayDailyCap: replayCap,
      ruleAutoApprove: { categories, actions, minFixRate: fixPct / 100, maxRegressions, dailyMax },
    });

  const disabled = !canEdit || isLoading || save.isPending;
  const actionOptions = [
    { value: 'update', label: t('webAi.ruleImprove.actionUpdate') },
    { value: 'merge', label: t('webAi.ruleImprove.actionMerge') },
    { value: 'create', label: t('webAi.ruleImprove.actionCreate') },
    { value: 'deactivate', label: t('webAi.ruleImprove.actionDeactivate') },
  ];

  return (
    <Card withBorder radius="md" p="lg">
      <Text fw={600} mb={4}>{t('webAi.ruleImprove.title')}</Text>
      <Text size="sm" c="dimmed" mb="md">{t('webAi.ruleImprove.intro')}</Text>

      <Stack gap="md">
        <NumberInput
          label={t('webAi.ruleImprove.maxCore')}
          description={t('webAi.ruleImprove.maxCoreHelp')}
          value={maxCore}
          onChange={(v) => setMaxCore(typeof v === 'number' ? v : 25)}
          min={1}
          max={200}
          disabled={disabled}
          maw={360}
        />
        <NumberInput
          label={t('webAi.ruleImprove.replayCap')}
          description={t('webAi.ruleImprove.replayCapHelp')}
          value={replayCap}
          onChange={(v) => setReplayCap(typeof v === 'number' ? v : 10)}
          min={1}
          max={100}
          disabled={disabled}
          maw={360}
        />

        <Divider />

        <Group justify="space-between">
          <Text size="sm" fw={500}>{t('webAi.ruleImprove.autoTitle')}</Text>
          <Switch
            checked={auto?.enabled ?? false}
            disabled={disabled}
            color="warning"
            onChange={(e) => save.mutate({ ruleAutoApprove: { enabled: e.currentTarget.checked } })}
            label={auto?.enabled ? t('webAi.ruleImprove.autoOn') : t('webAi.ruleImprove.autoOff')}
          />
        </Group>
        <Alert color="warning" variant="light" icon={<IconAlertTriangle size={16} />}>
          {t('webAi.ruleImprove.autoWarning')}
        </Alert>

        <Stack gap="sm" opacity={auto?.enabled ? 1 : 0.6}>
          <TagsInput
            label={t('webAi.ruleImprove.categories')}
            data={CATEGORY_SUGGESTIONS}
            value={categories}
            onChange={setCategories}
            disabled={disabled}
            clearable={canEdit}
          />
          <MultiSelect
            label={t('webAi.ruleImprove.actions')}
            data={actionOptions}
            value={actions}
            onChange={(v) => setActions(v as ReviewAction[])}
            disabled={disabled}
          />
          <Group grow>
            <NumberInput
              label={t('webAi.ruleImprove.minFixRate')}
              value={fixPct}
              onChange={(v) => setFixPct(typeof v === 'number' ? v : 80)}
              min={0}
              max={100}
              suffix="%"
              disabled={disabled}
            />
            <NumberInput
              label={t('webAi.ruleImprove.maxRegressions')}
              value={maxRegressions}
              onChange={(v) => setMaxRegressions(typeof v === 'number' ? v : 0)}
              min={0}
              max={100}
              disabled={disabled}
            />
            <NumberInput
              label={t('webAi.ruleImprove.dailyMax')}
              value={dailyMax}
              onChange={(v) => setDailyMax(typeof v === 'number' ? v : 3)}
              min={0}
              max={50}
              disabled={disabled}
            />
          </Group>
        </Stack>
      </Stack>

      {canEdit ? (
        <Group justify="flex-end" gap="xs" mt="md">
          <Button variant="default" disabled={!dirty || save.isPending} onClick={() => saved && reset(saved)}>
            {t('webAi.ruleImprove.undoChanges')}
          </Button>
          <Button loading={save.isPending} disabled={!dirty} onClick={saveAll}>
            {t('app.save')}
          </Button>
        </Group>
      ) : (
        <Text size="xs" c="dimmed" mt="md">{t('webAi.stopLabels.onlyManagers')}</Text>
      )}

      <Divider my="md" />
      <Text size="sm" fw={500} mb="xs">{t('webAi.ruleImprove.autoListTitle')}</Text>
      {(autoReviews ?? []).length === 0 ? (
        <Text size="xs" c="dimmed">{t('webAi.ruleImprove.autoListEmpty')}</Text>
      ) : (
        <Stack gap="xs">
          {(autoReviews ?? []).map((r) => {
            let p: { ruleName?: string; autoApproveReason?: string; rolledBackAt?: string } = {};
            try { p = JSON.parse(r.proposedRule); } catch { /* old row */ }
            return (
              <Group key={r.id} justify="space-between" wrap="nowrap">
                <div style={{ minWidth: 0 }}>
                  <Group gap={6}>
                    <Badge size="sm" variant="light" color="primary">{t('webAi.ruleImprove.autoApproved')}</Badge>
                    {p.rolledBackAt && <Badge size="sm" variant="light" color="neutral">{t('webAi.ruleImprove.undone')}</Badge>}
                    <Text size="sm" fw={500} truncate>{p.ruleName}</Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {new Date(r.updatedAt).toLocaleString()}{p.autoApproveReason ? ` · ${p.autoApproveReason}` : ''}
                  </Text>
                </div>
                {canEdit && !p.rolledBackAt && (
                  <Button
                    size="xs"
                    variant="light"
                    color="danger"
                    loading={rollback.isPending && rollback.variables === r.id}
                    onClick={() => rollback.mutate(r.id)}
                  >
                    {t('webAi.ruleImprove.rollback')}
                  </Button>
                )}
              </Group>
            );
          })}
        </Stack>
      )}
    </Card>
  );
}
