'use client';

import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Chip,
  Collapse,
  Divider,
  Group,
  Loader,
  Modal,
  MultiSelect,
  Paper,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { TimeInput } from '@mantine/dates';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconChevronDown,
  IconChevronRight,
  IconSparkles,
  IconX,
} from '@tabler/icons-react';
import api from '@/utils/api';
import {
  AiFilterSpec,
  dayShort,
  priorityOptions,
  RULES_QUERY_KEY,
  RoutingFilter,
  RoutingPreview,
  RoutingRule,
  RoutingRuleInput,
  RoutingStrategy,
  RoutingTrigger,
  RoutingVocab,
  cleanFilter,
  parseAiFilter,
  phoneCodeSelectData,
  splitCsv,
} from './lead-routing';
import { useT } from '@/i18n/app';

/** Keys the editor has a control for; anything else in a saved rule is kept as-is. */
const EDITABLE_KEYS = [
  'instanceId',
  'phoneCountryCode',
  'segmentId',
  'stageId',
  'priority',
  'tag',
  'filters',
] as const;
type EditableKey = (typeof EDITABLE_KEYS)[number];

interface FilterDraft {
  instanceId: string[];
  phoneCountryCode: string[];
  segmentId: string[];
  stageId: string[];
  priority: string[];
  tag: string[];
  filters: string | null;
  extra: RoutingFilter;
}

const emptyDraft = (): FilterDraft => ({
  instanceId: [],
  phoneCountryCode: [],
  segmentId: [],
  stageId: [],
  priority: [],
  tag: [],
  filters: null,
  extra: {},
});

function draftFromFilter(
  filter: RoutingFilter | null | undefined,
): FilterDraft {
  const d = emptyDraft();
  for (const [key, value] of Object.entries(filter || {})) {
    if ((EDITABLE_KEYS as readonly string[]).includes(key)) {
      if (key === 'filters') d.filters = value || null;
      else d[key as Exclude<EditableKey, 'filters'>] = splitCsv(value);
    } else {
      d.extra[key] = value;
    }
  }
  return d;
}

function filterFromDraft(d: FilterDraft): RoutingFilter {
  return cleanFilter({
    ...d.extra,
    instanceId: d.instanceId.join(','),
    phoneCountryCode: d.phoneCountryCode
      .map((c) => (c === '__na__' ? c : c.replace(/\D/g, '')))
      .filter(Boolean)
      .join(','),
    segmentId: d.segmentId.join(','),
    stageId: d.stageId.join(','),
    priority: d.priority.join(','),
    tag: d.tag.join(','),
    filters: d.filters ?? '',
  });
}

function FilterControls({
  draft,
  onChange,
  vocab,
}: {
  draft: FilterDraft;
  onChange: (next: FilterDraft) => void;
  vocab: RoutingVocab;
}) {
  const { t } = useT();
  const [phoneSearch, setPhoneSearch] = useState('');
  const [aiQuery, setAiQuery] = useState('');
  const set = <K extends keyof FilterDraft>(key: K, value: FilterDraft[K]) =>
    onChange({ ...draft, [key]: value });

  const phoneData = useMemo(() => {
    const digits = phoneSearch.replace(/\D/g, '');
    return phoneCodeSelectData(
      [...draft.phoneCountryCode, ...(digits ? [digits] : [])],
      t,
    );
  }, [draft.phoneCountryCode, phoneSearch, t]);

  const tagData = useMemo(
    () => [...new Set([...vocab.tags, ...draft.tag])],
    [vocab.tags, draft.tag],
  );

  const aiSpec = parseAiFilter(draft.filters);

  const aiMutation = useMutation({
    mutationFn: (query: string) =>
      api.post<{
        filterSpec: AiFilterSpec;
        valid: boolean;
        validationErrors?: string[];
      }>('/leads/ai-filter', {
        query,
        execute: false,
      }),
    onSuccess: (res) => {
      if (!res.valid || !res.filterSpec?.filters?.length) {
        notifications.show({
          title: t('webSales.routing.notUnderstood'),
          message:
            res.filterSpec?.explanation ||
            res.validationErrors?.join(', ') ||
            t('webSales.routing.describeMore'),
          color: 'warning',
        });
        return;
      }
      set('filters', JSON.stringify(res.filterSpec));
      setAiQuery('');
    },
    onError: (err: Error) =>
      notifications.show({
        title: t('webSales.routing.aiFilterFailed'),
        message: err.message,
        color: 'danger',
      }),
  });

  const extraKeys = Object.entries(draft.extra);

  return (
    <Stack gap="sm">
      <MultiSelect
        label={t('webSales.routing.leadSource')}
        placeholder={t('webSales.routing.anySource')}
        data={vocab.sources}
        value={draft.instanceId}
        onChange={(v) => set('instanceId', v)}
        searchable
        clearable
      />
      <MultiSelect
        label={t('webSales.routing.phoneCountry')}
        placeholder={t('webSales.routing.anyCountry')}
        data={phoneData}
        value={draft.phoneCountryCode}
        onChange={(v) => {
          set('phoneCountryCode', v);
          setPhoneSearch('');
        }}
        searchValue={phoneSearch}
        onSearchChange={setPhoneSearch}
        searchable
        clearable
      />
      <MultiSelect
        label={t('webSales.routing.leadType')}
        placeholder={t('webSales.routing.anyLeadType')}
        data={vocab.segments}
        value={draft.segmentId}
        onChange={(v) => set('segmentId', v)}
        searchable
        clearable
      />
      <MultiSelect
        label={t('webSales.routing.stage')}
        placeholder={t('webSales.routing.anyStage')}
        data={vocab.stages}
        value={draft.stageId}
        onChange={(v) => set('stageId', v)}
        searchable
        clearable
      />
      <MultiSelect
        label={t('webSales.routing.priority')}
        placeholder={t('webSales.routing.anyPriority')}
        data={priorityOptions(t)}
        value={draft.priority}
        onChange={(v) => set('priority', v)}
        clearable
      />
      <MultiSelect
        label={t('webSales.routing.tag')}
        placeholder={t('webSales.routing.anyTag')}
        data={tagData}
        value={draft.tag}
        onChange={(v) => set('tag', v)}
        searchable
        clearable
      />
      <div>
        <Text size="sm" fw={500} mb={4}>
          {t('webSales.routing.describeInWords')}
        </Text>
        {aiSpec ? (
          <Paper withBorder p="xs" radius="sm">
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Group gap={6} wrap="nowrap" align="flex-start">
                <IconSparkles
                  size={16}
                  style={{ flexShrink: 0, marginTop: 2 }}
                />
                <Text size="sm">{aiSpec.explanation || t('webSales.routing.dAiFilter')}</Text>
              </Group>
              <Button
                size="compact-xs"
                variant="subtle"
                color="danger"
                onClick={() => set('filters', null)}
              >
                {t('app.remove')}
              </Button>
            </Group>
          </Paper>
        ) : (
          <Group gap="xs" wrap="nowrap" align="flex-start">
            <TextInput
              style={{ flex: 1 }}
              placeholder={t('webSales.routing.aiPlaceholder')}
              description={t('webSales.routing.aiHint')}
              value={aiQuery}
              onChange={(e) => setAiQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && aiQuery.trim()) {
                  e.preventDefault();
                  aiMutation.mutate(aiQuery.trim());
                }
              }}
            />
            <Button
              variant="light"
              leftSection={<IconSparkles size={14} />}
              loading={aiMutation.isPending}
              disabled={!aiQuery.trim()}
              onClick={() => aiMutation.mutate(aiQuery.trim())}
            >
              {t('webSales.routing.apply')}
            </Button>
          </Group>
        )}
      </div>
      {extraKeys.length > 0 && (
        <Group gap={6}>
          <Text size="xs" c="dimmed">
            {t('webSales.routing.alsoKept')}
          </Text>
          {extraKeys.map(([k, v]) => (
            <Badge
              key={k}
              variant="light"
              color="neutral"
              rightSection={
                <ActionIcon
                  size="xs"
                  variant="transparent"
                  color="neutral"
                  aria-label={t('webSales.routing.removeKey', { key: k })}
                  onClick={() => {
                    const next = { ...draft.extra };
                    delete next[k];
                    set('extra', next);
                  }}
                >
                  <IconX size={10} />
                </ActionIcon>
              }
            >
              {k}: {v}
            </Badge>
          ))}
        </Group>
      )}
    </Stack>
  );
}

function PreviewPanel({
  whenFilter,
  unlessFilter,
}: {
  whenFilter: RoutingFilter;
  unlessFilter: RoutingFilter;
}) {
  const key = JSON.stringify({ whenFilter, unlessFilter });
  const [debounced] = useDebouncedValue(key, 600);
  const { t } = useT();
  const { data, isFetching, error } = useQuery<RoutingPreview>({
    queryKey: ['lead-routing-preview', debounced],
    queryFn: () =>
      api.post('/lead-routing-rules/preview', JSON.parse(debounced)),
    staleTime: 30_000,
  });

  return (
    <Paper
      withBorder
      p="sm"
      radius="md"
      bg="var(--mantine-color-default-hover)"
    >
      <Group gap="xs" mb={4}>
        <Text size="sm" fw={600}>
          {t('webSales.routing.preview')}
        </Text>
        {(isFetching || key !== debounced) && <Loader size="xs" />}
      </Group>
      {error ? (
        <Text size="sm" c="danger">
          {(error as Error).message}
        </Text>
      ) : data ? (
        <>
          <Text size="sm">
            {t('webSales.routing.previewMatches', {
              open: data.openLeadsMatching,
              recent: data.leadsCreatedLast7DaysMatching,
            })}
          </Text>
          {data.sample.length > 0 && (
            <Text size="xs" c="dimmed" mt={4}>
              {t('webSales.routing.eg')}{' '}
              {data.sample
                .slice(0, 5)
                .map((s) => s.name || s.phone || t('webSales.routing.unnamed'))
                .join(', ')}
            </Text>
          )}
          <Text size="xs" c="dimmed" mt={6}>
            {t('webSales.routing.previewNote')}
          </Text>
        </>
      ) : (
        <Text size="sm" c="dimmed">
          {t('webSales.routing.checking')}
        </Text>
      )}
    </Paper>
  );
}

export function RuleEditorModal({
  opened,
  onClose,
  rule,
  vocab,
}: {
  opened: boolean;
  onClose: () => void;
  /** null → create a new rule */
  rule: RoutingRule | null;
  vocab: RoutingVocab;
}) {
  const { t } = useT();
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={rule ? t('webSales.routing.editRule') : t('webSales.routing.newRule')}
      size="xl"
    >
      {opened && (
        <RuleEditorForm
          key={rule?.id ?? 'new'}
          rule={rule}
          vocab={vocab}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

function RuleEditorForm({
  onClose,
  rule,
  vocab,
}: {
  onClose: () => void;
  rule: RoutingRule | null;
  vocab: RoutingVocab;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [name, setName] = useState(rule?.name ?? '');
  const [triggers, setTriggers] = useState<RoutingTrigger[]>(
    rule?.triggers?.length ? rule.triggers : ['lead_created'],
  );
  const [when, setWhen] = useState<FilterDraft>(() =>
    draftFromFilter(rule?.whenFilter),
  );
  const [unless, setUnless] = useState<FilterDraft>(() =>
    draftFromFilter(rule?.unlessFilter),
  );
  const [unlessOpen, setUnlessOpen] = useState(
    Object.keys(rule?.unlessFilter || {}).length > 0,
  );
  const [days, setDays] = useState<string[]>(
    (rule?.schedule?.days ?? []).map(String),
  );
  const [from, setFrom] = useState(rule?.schedule?.from ?? '');
  const [to, setTo] = useState(rule?.schedule?.to ?? '');
  const [userIds, setUserIds] = useState<string[]>(rule?.assign?.userIds ?? []);
  const [strategy, setStrategy] = useState<RoutingStrategy>(
    rule?.assign?.strategy === 'least_loaded' ? 'least_loaded' : 'round_robin',
  );
  // null = not touched yet → default follows the triggers (ON when escalations are routed).
  const [overrideChoice, setOverrideChoice] = useState<boolean | null>(
    rule ? !!rule.overrideOwner : null,
  );
  const overrideOwner = overrideChoice ?? triggers.includes('escalated');

  const whenFilter = useMemo(() => filterFromDraft(when), [when]);
  const unlessFilter = useMemo(() => filterFromDraft(unless), [unless]);

  const userData = useMemo(() => {
    const known = new Set(vocab.users.map((u) => u.value));
    const missing = (rule?.assign?.agents ?? [])
      .filter((a) => !known.has(a.id))
      .map((a) => ({ value: a.id, label: a.name }));
    return [...vocab.users, ...missing];
  }, [vocab.users, rule]);

  const timeError =
    (!!from && !to) || (!from && !!to) ? t('webSales.routing.bothTimes') : null;

  const save = useMutation({
    mutationFn: (body: RoutingRuleInput) =>
      rule
        ? api.patch<RoutingRule>(`/lead-routing-rules/${rule.id}`, body)
        : api.post<RoutingRule>('/lead-routing-rules', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: RULES_QUERY_KEY });
      notifications.show({
        title: rule ? t('webSales.routing.ruleSaved') : t('webSales.routing.ruleCreated'),
        message: name,
        color: 'success',
      });
      onClose();
    },
    onError: (err: Error) =>
      notifications.show({
        title: t('webSales.routing.ruleSaveFailed'),
        message: err.message,
        color: 'danger',
      }),
  });

  const submit = () => {
    if (!name.trim()) {
      notifications.show({ message: t('webSales.routing.giveName'), color: 'warning' });
      return;
    }
    if (!triggers.length) {
      notifications.show({
        message: t('webSales.routing.tickTrigger'),
        color: 'warning',
      });
      return;
    }
    if (!userIds.length) {
      notifications.show({
        message: t('webSales.routing.pickAgent'),
        color: 'warning',
      });
      return;
    }
    if (timeError) {
      notifications.show({ message: timeError, color: 'warning' });
      return;
    }
    const schedule: RoutingRuleInput['schedule'] = {};
    if (days.length) schedule.days = days.map(Number).sort((a, b) => a - b);
    if (from && to) {
      schedule.from = from;
      schedule.to = to;
    }
    save.mutate({
      name: name.trim(),
      triggers,
      whenFilter,
      unlessFilter,
      schedule,
      assign: { userIds, strategy },
      overrideOwner,
    });
  };

  return (
    <Stack gap="md">
      <TextInput
        label={t('app.name')}
        placeholder={t('webSales.routing.namePlaceholder')}
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        required
        data-autofocus
      />

      <Checkbox.Group
        label={t('webSales.routing.runsWhen')}
        value={triggers}
        onChange={(v) => setTriggers(v as RoutingTrigger[])}
        error={triggers.length ? undefined : t('webSales.routing.pickOne')}
      >
        <Group mt={6}>
          <Checkbox value="lead_created" label={t('webSales.routing.newLead')} />
          <Checkbox value="escalated" label={t('webSales.routing.escalated')} />
          <Checkbox value="stage_changed" label={t('webSales.routing.stageChanged')} />
          <Checkbox value="ad_hot_lead" label={t('webAdAi.routing.adHot')} />
        </Group>
      </Checkbox.Group>

      <Divider
        label={t('webSales.routing.whenMatches')}
        labelPosition="left"
      />
      <FilterControls draft={when} onChange={setWhen} vocab={vocab} />

      <div>
        <Anchor
          component="button"
          type="button"
          size="sm"
          fw={600}
          onClick={() => setUnlessOpen((o) => !o)}
        >
          <Group gap={4}>
            {unlessOpen ? (
              <IconChevronDown size={14} />
            ) : (
              <IconChevronRight size={14} />
            )}
            {t('webSales.routing.exceptWhere')}
            {Object.keys(unlessFilter).length > 0 && (
              <Badge size="xs" variant="light" color="danger">
                {Object.keys(unlessFilter).length}
              </Badge>
            )}
          </Group>
        </Anchor>
        <Collapse expanded={unlessOpen}>
          <Paper withBorder p="sm" mt="xs" radius="md">
            <Text size="xs" c="dimmed" mb="xs">
              {t('webSales.routing.exceptHint')}
            </Text>
            <FilterControls draft={unless} onChange={setUnless} vocab={vocab} />
          </Paper>
        </Collapse>
      </div>

      <PreviewPanel whenFilter={whenFilter} unlessFilter={unlessFilter} />

      <Divider label={t('webSales.routing.scheduleOptional')} labelPosition="left" />
      <div>
        <Text size="sm" fw={500} mb={6}>
          {t('webSales.routing.daysHint')}
        </Text>
        <Chip.Group multiple value={days} onChange={setDays}>
          <Group gap={6}>
            {dayShort(t).map((d, i) => (
              <Chip key={d} value={String(i)} size="xs">
                {d}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
      </div>
      <Group grow align="flex-start">
        <TimeInput
          label={t('webSales.routing.from')}
          value={from}
          onChange={(e) => setFrom(e.currentTarget.value)}
          error={timeError}
        />
        <TimeInput
          label={t('webSales.routing.to')}
          value={to}
          onChange={(e) => setTo(e.currentTarget.value)}
        />
      </Group>

      <Divider label={t('webSales.routing.assignTo')} labelPosition="left" />
      <MultiSelect
        label={t('webSales.routing.agents')}
        placeholder={t('webSales.routing.pickOneOrMore')}
        data={userData}
        value={userIds}
        onChange={setUserIds}
        searchable
        clearable
        required
      />
      {userIds.length >= 2 && (
        <div>
          <Text size="sm" fw={500} mb={4}>
            {t('webSales.routing.shareBy')}
          </Text>
          <SegmentedControl
            value={strategy}
            onChange={(v) => setStrategy(v as RoutingStrategy)}
            data={[
              { value: 'round_robin', label: t('webSales.routing.roundRobin') },
              { value: 'least_loaded', label: t('webSales.routing.leastBusy') },
            ]}
          />
        </div>
      )}
      <Switch
        label={t('webSales.routing.overrideOwner')}
        checked={overrideOwner}
        onChange={(e) => setOverrideChoice(e.currentTarget.checked)}
      />
      {overrideOwner && (
        <Alert color="caution" variant="light" p="xs">
          <Text size="xs">
            {t('webSales.routing.overrideWarn')}
          </Text>
        </Alert>
      )}

      <Group justify="flex-end" mt="sm">
        <Button variant="default" onClick={onClose}>
          {t('app.cancel')}
        </Button>
        <Button onClick={submit} loading={save.isPending}>
          {rule ? t('webSales.routing.saveRule') : t('webSales.routing.createRule')}
        </Button>
      </Group>
    </Stack>
  );
}
