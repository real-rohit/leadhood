'use client';

import React, { useCallback, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Center,
  Checkbox,
  Collapse,
  Group,
  Loader,
  Modal,
  Progress,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure, useLocalStorage } from '@mantine/hooks';
import {
  IconBookmark,
  IconChartBar,
  IconChevronDown,
  IconChevronUp,
  IconLayoutGrid,
  IconSparkles,
  IconX,
} from '@tabler/icons-react';
import { formatCallingCodeLabel } from '@/utils/phone-country';
import api from '@/utils/api';
import { analyticsService } from '@/services/analytics.service';
import {
  canonicalLeadFilterCondition,
  leadFilterFieldLabel,
  useLeadFilterCatalog,
  type LeadFilterCatalog,
} from '@/services/lead-filter.service';
import { seriesColorNames } from '@/theme/tokens.generated';
import { appText, useT, type AppT } from '@/i18n/app';

export interface LeadFilterCondition {
  field: string;
  source: string;
  op: string;
  value?: string | number | boolean | string[];
  aliases?: string[];
}

export interface AiFilterSpec {
  filters: LeadFilterCondition[];
  logic: 'AND' | 'OR';
  explanation?: string;
  unmappedTerms?: string[];
}

interface FilterPreset {
  id: string;
  name: string;
  filterSpec: AiFilterSpec;
  isShared: boolean;
  createdAt: string;
}

interface ExtractionInsightWidget {
  fieldKey: string;
  label: string;
  source: string;
  type: string;
  filterOp: 'eq' | 'contains';
  aliases?: string[];
  values: { label: string; count: number; value?: string }[];
  fillRate?: number;
  missingCount?: number;
}

interface FillRateRow {
  fieldKey: string;
  label: string;
  source: string;
  fillRate: number;
}

export function serializeAiFilters(
  spec: AiFilterSpec | null,
): string | undefined {
  if (!spec?.filters?.length) return undefined;
  return JSON.stringify({ filters: spec.filters, logic: spec.logic });
}

/**
 * Chip text for one condition. The field name comes from the lead filter catalog (org Lead Fields
 * and their old names included); without it, the key is humanized.
 */
export function formatFilterChipLabel(
  condition: LeadFilterCondition,
  catalog?: LeadFilterCatalog,
  t: AppT = (key, params) => appText('english', key, params),
): string {
  const fieldLabel = leadFilterFieldLabel(catalog, condition);
  if (condition.op === 'exists') return t('webSales.leadFilters.chipExists', { field: fieldLabel });
  if (condition.op === 'is_null') return t('webSales.leadFilters.chipIsNa', { field: fieldLabel });
  const opLabel: Record<string, string> = {
    eq: '=',
    neq: '≠',
    contains: t('webSales.leadFilters.opContains'),
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
    in: t('webSales.leadFilters.opIn'),
  };
  const op = opLabel[condition.op] || condition.op;
  const rawVal = Array.isArray(condition.value)
    ? condition.value.join(', ')
    : String(condition.value ?? '');
  const val =
    condition.field === 'phoneCountry' ? formatCallingCodeLabel(rawVal) : rawVal;
  return `${fieldLabel} ${op} ${val}`;
}

/** formatFilterChipLabel bound to the org's filter catalog. */
export function useFilterChipLabel(): (condition: LeadFilterCondition) => string {
  const { data: catalog } = useLeadFilterCatalog();
  const { t } = useT();
  return useCallback(
    (condition: LeadFilterCondition) => formatFilterChipLabel(condition, catalog, t),
    [catalog, t],
  );
}

/**
 * A saved preset / campaign filter with old JSON keys rewritten to the org Lead Fields they now
 * belong to (canonicalLeadFilterCondition).
 */
export function canonicalFilterSpec(
  spec: AiFilterSpec,
  catalog: LeadFilterCatalog | undefined,
): AiFilterSpec {
  return {
    ...spec,
    filters: (spec.filters || []).map((f) => canonicalLeadFilterCondition(catalog, f)),
  };
}

function filterConditionMatches(
  a: LeadFilterCondition,
  b: LeadFilterCondition,
): boolean {
  return (
    a.field === b.field &&
    a.op === b.op &&
    String(a.value ?? '') === String(b.value ?? '')
  );
}

function toggleWidgetFilter(
  current: AiFilterSpec | null,
  condition: LeadFilterCondition,
  explanation: string,
  customLabel: string,
): AiFilterSpec | null {
  let existing = current?.filters ?? [];
  const matchIdx = existing.findIndex((f) =>
    filterConditionMatches(f, condition),
  );
  if (matchIdx >= 0) {
    const next = existing.filter((_, i) => i !== matchIdx);
    if (next.length === 0) return null;
    return { filters: next, logic: 'AND', explanation: customLabel };
  }
  if (condition.op === 'exists') {
    existing = existing.filter((f) => f.field !== condition.field);
  } else {
    existing = existing.filter(
      (f) => !(f.field === condition.field && f.op === 'exists'),
    );
  }
  return {
    filters: [...existing, condition],
    logic: 'AND',
    explanation,
  };
}

function isWidgetFilterActive(
  spec: AiFilterSpec | null,
  condition: LeadFilterCondition,
): boolean {
  return (spec?.filters ?? []).some((f) =>
    filterConditionMatches(f, condition),
  );
}

function InsightRow({
  label,
  count,
  active,
  onClick,
  displayLabel,
  compact,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
  displayLabel?: string;
  compact?: boolean;
}) {
  return (
    <UnstyledButton
      onClick={onClick}
      style={{
        width: '100%',
        padding: compact ? '4px 6px' : '6px 8px',
        borderRadius: 8,
        background: active ? 'color-mix(in srgb, var(--mantine-color-primary-6) 18%, transparent)' : 'transparent',
        border: active ? '1px solid var(--color-action-primary)' : '1px solid transparent',
        transition: 'background 0.15s, border-color 0.15s',
      }}
      onMouseEnter={(e) => {
        if (!active) e.currentTarget.style.background = 'var(--color-bg-hover)';
      }}
      onMouseLeave={(e) => {
        if (!active) e.currentTarget.style.background = 'transparent';
      }}
    >
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Text
          size="sm"
          truncate
          style={{ flex: 1, minWidth: 0 }}
          fw={active ? 600 : 400}
          title={displayLabel ?? label}
        >
          {displayLabel ?? label}
        </Text>
        <Badge
          size={compact ? 'md' : 'lg'}
          variant={active ? 'filled' : 'light'}
          color={active ? 'primary' : 'neutral'}
          style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums', textTransform: 'none' }}
        >
          {count.toLocaleString()}
        </Badge>
      </Group>
    </UnstyledButton>
  );
}

function InsightWidgetCard({
  widget,
  aiFilterSpec,
  maxValues = 5,
  compact = false,
  matchedResultTotal,
  onFieldFilter,
  onFieldNa,
}: {
  widget: ExtractionInsightWidget;
  aiFilterSpec: AiFilterSpec | null;
  maxValues?: number;
  compact?: boolean;
  /** When set, active chips show this count (gallery/leads filtered total). */
  matchedResultTotal?: number;
  onFieldFilter: (
    fieldKey: string,
    source: string,
    filterOp: 'eq' | 'contains',
    value: string,
    fieldLabel: string,
    aliases?: string[],
  ) => void;
  onFieldNa: (
    fieldKey: string,
    source: string,
    fieldLabel: string,
    aliases?: string[],
  ) => void;
}) {
  const { t } = useT();
  const visibleValues =
    maxValues > 0 ? widget.values.slice(0, maxValues) : widget.values;
  const naCond: LeadFilterCondition = {
    field: widget.fieldKey,
    source: widget.source,
    op: 'is_null',
    aliases: widget.aliases ?? [],
  };
  const naActive = isWidgetFilterActive(aiFilterSpec, naCond);
  const naCount = widget.missingCount ?? 0;
  const rows = (
    <Stack gap={compact ? 2 : 4}>
      {visibleValues.map((row) => {
        const filterValue = row.value ?? row.label;
        const cond: LeadFilterCondition = {
          field: widget.fieldKey,
          source: widget.source,
          op: widget.filterOp,
          value: filterValue,
          aliases: widget.aliases ?? [],
        };
        const active = isWidgetFilterActive(aiFilterSpec, cond);
        return (
          <InsightRow
            key={filterValue}
            label={row.label}
            displayLabel={
              widget.fieldKey === 'phoneCountry' ||
              widget.fieldKey === 'phone_country'
                ? formatCallingCodeLabel(row.value ?? row.label)
                : widget.type === 'enum'
                  ? row.label.replace(/_/g, ' ')
                  : row.label
            }
            count={row.count}
            active={active}
            compact={compact}
            onClick={() =>
              onFieldFilter(
                widget.fieldKey,
                widget.source,
                widget.filterOp,
                filterValue,
                widget.label,
                widget.aliases ?? [],
              )
            }
          />
        );
      })}
      <InsightRow
        label="NA"
        displayLabel="NA"
        count={naCount}
        active={naActive}
        compact={compact}
        onClick={() =>
          onFieldNa(
            widget.fieldKey,
            widget.source,
            widget.label,
            widget.aliases ?? [],
          )
        }
      />
      {!widget.values.length && naCount === 0 && (
        <Text size="xs" c="dimmed">
          {t('webSales.leadFilters.noDataYet')}
        </Text>
      )}
    </Stack>
  );

  return (
    <Card
      padding={compact ? 'xs' : 'sm'}
      radius="md"
      withBorder
      style={{
        background: 'var(--color-bg-subtle)',
        minWidth: compact ? 220 : undefined,
        width: compact ? 220 : '100%',
        flexShrink: 0,
      }}
    >
      <Text
        size="xs"
        c="var(--color-text-secondary)"
        fw={600}
        mb={compact ? 6 : 8}
        lineClamp={1}
        style={{ textTransform: 'uppercase' }}
        title={widget.label}
      >
        {widget.label}
      </Text>
      {compact ? (
        rows
      ) : (
        <ScrollArea.Autosize mah={320} type="hover" offsetScrollbars>
          {rows}
        </ScrollArea.Autosize>
      )}
    </Card>
  );
}

function DataCompletenessCard({
  fillRates,
  total,
  aiFilterSpec,
  onFieldExists,
  unitLabel,
}: {
  fillRates: FillRateRow[];
  total: number;
  aiFilterSpec: AiFilterSpec | null;
  onFieldExists: (fieldKey: string, source: string, fieldLabel: string) => void;
  unitLabel?: string;
}) {
  const { t } = useT();
  const unit = unitLabel ?? t('webSales.leadFilters.leads');
  const colors = seriesColorNames;

  return (
    <Card
      padding="sm"
      radius="md"
      withBorder
      style={{ background: 'var(--color-bg-subtle)' }}
    >
      <Text size="xs" c="dimmed" fw={600} mb={8} tt="uppercase">
        {t('webSales.leadFilters.dataCompleteness')}
      </Text>
      <Text size="xs" c="dimmed" mb={8}>
        {t('webSales.leadFilters.clickToShowFilled', { unit })}
      </Text>
      <Stack gap="sm">
        {fillRates.map((row, idx) => {
          const color = colors[idx % colors.length];
          const cond: LeadFilterCondition = {
            field: row.fieldKey,
            source: row.source,
            op: 'exists',
          };
          const active = isWidgetFilterActive(aiFilterSpec, cond);
          return (
            <UnstyledButton
              key={row.fieldKey}
              onClick={() => onFieldExists(row.fieldKey, row.source, row.label)}
              style={{
                width: '100%',
                padding: '4px 6px',
                borderRadius: 8,
                background: active ? 'color-mix(in srgb, var(--mantine-color-primary-6) 12%, transparent)' : 'transparent',
                border: active
                  ? '1px solid var(--color-action-primary)'
                  : '1px solid transparent',
                transition: 'background 0.15s',
              }}
              onMouseEnter={(e) => {
                if (!active)
                  e.currentTarget.style.background = 'var(--color-bg-hover)';
              }}
              onMouseLeave={(e) => {
                if (!active) e.currentTarget.style.background = 'transparent';
              }}
            >
              <Group justify="space-between" mb={4}>
                <Text size="xs" fw={active ? 700 : 400}>
                  {row.label}
                  {active ? ' ✓' : ''}
                </Text>
                <Text size="xs" fw={600}>
                  {row.fillRate}%
                </Text>
              </Group>
              <Progress value={row.fillRate} color={color} size="sm" />
            </UnstyledButton>
          );
        })}
        {!fillRates.length && (
          <Text size="xs" c="dimmed">
            {t('webSales.leadFilters.noFieldsYet')}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          {t('webSales.leadFilters.basedOn', { total, unit })}
        </Text>
      </Stack>
    </Card>
  );
}

export function AiSmartFilterCard({
  aiFilterSpec,
  onChange,
  canSharePresets = true,
}: {
  aiFilterSpec: AiFilterSpec | null;
  onChange: (spec: AiFilterSpec | null) => void;
  canSharePresets?: boolean;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: filterCatalog } = useLeadFilterCatalog();
  const chipLabel = useFilterChipLabel();
  const [aiFilterQuery, setAiFilterQuery] = useState('');
  const [aiFilterError, setAiFilterError] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [presetShared, setPresetShared] = useState(false);
  const [presetToDelete, setPresetToDelete] = useState<FilterPreset | null>(
    null,
  );
  const [savePresetOpened, { open: openSavePreset, close: closeSavePreset }] =
    useDisclosure(false);

  const { data: filterPresets = [] } = useQuery<FilterPreset[]>({
    queryKey: ['lead-filter-presets'],
    queryFn: () => api.get('/leads/filter-presets'),
  });

  const aiFilterMutation = useMutation({
    mutationFn: (query: string) =>
      api.post<{
        filterSpec: AiFilterSpec;
        valid: boolean;
        validationErrors?: string[];
      }>('/leads/ai-filter', { query }),
    onSuccess: (data) => {
      setAiFilterError(null);
      if (!data.valid || !data.filterSpec?.filters?.length) {
        onChange(null);
        setAiFilterError(
          data.filterSpec?.explanation ||
            data.validationErrors?.join(', ') ||
            t('webSales.leadFilters.notUnderstood'),
        );
        return;
      }
      onChange(data.filterSpec);
    },
    onError: (err: any) => {
      setAiFilterError(err.message || t('webSales.leadFilters.parseFailed'));
    },
  });

  const savePresetMutation = useMutation({
    mutationFn: (payload: {
      name: string;
      filterSpec: AiFilterSpec;
      isShared?: boolean;
    }) => api.post('/leads/filter-presets', payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead-filter-presets'] });
      setPresetName('');
      setPresetShared(false);
      closeSavePreset();
    },
  });

  const deletePresetMutation = useMutation({
    mutationFn: (presetId: string) =>
      api.delete(`/leads/filter-presets/${presetId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead-filter-presets'] });
      setPresetToDelete(null);
    },
  });

  const handleAiFilterSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = aiFilterQuery.trim();
    if (!trimmed || aiFilterMutation.isPending) return;
    aiFilterMutation.mutate(trimmed);
  };

  const clearAiFilter = () => {
    onChange(null);
    setAiFilterQuery('');
    setAiFilterError(null);
  };

  const removeFilterChip = (index: number) => {
    if (!aiFilterSpec) return;
    const nextFilters = aiFilterSpec.filters.filter((_, i) => i !== index);
    if (nextFilters.length === 0) {
      clearAiFilter();
      return;
    }
    onChange({ ...aiFilterSpec, filters: nextFilters });
  };

  const handleSavePreset = () => {
    if (!aiFilterSpec?.filters?.length || !presetName.trim()) return;
    savePresetMutation.mutate({
      name: presetName.trim(),
      filterSpec: aiFilterSpec,
      isShared: canSharePresets ? presetShared : false,
    });
  };

  return (
    <>
      <Card
        padding="md"
        radius="md"
        style={{
          background: 'var(--color-bg-card)',
          border: '1px solid color-mix(in srgb, var(--mantine-color-primary-6) 35%, transparent)',
        }}
      >
        <Stack gap="sm">
          <Group gap="xs">
            <IconSparkles size={18} color="var(--color-action-primary)" />
            <Text
              size="xs"
              fw={700}
              c="var(--color-text-secondary)"
              style={{ letterSpacing: '0.05em', textTransform: 'uppercase' }}
            >
              {t('webSales.leadFilters.aiSmartFilter')}
            </Text>
          </Group>
          <form onSubmit={handleAiFilterSubmit}>
            <Stack gap="sm">
              <TextInput
                placeholder={t('webSales.leadFilters.aiPlaceholder')}
                value={aiFilterQuery}
                onChange={(e) => setAiFilterQuery(e.currentTarget.value)}
                disabled={aiFilterMutation.isPending}
              />
              <Group gap="sm" wrap="wrap">
                <Button
                  type="submit"
                  color="primary"
                  loading={aiFilterMutation.isPending}
                  leftSection={<IconSparkles size={16} />}
                >
                  {t('webSales.leadFilters.applyAi')}
                </Button>
                {aiFilterSpec && (
                  <>
                    <Button
                      variant="light"
                      color="primary"
                      leftSection={<IconBookmark size={16} />}
                      onClick={openSavePreset}
                    >
                      {t('webSales.leadFilters.savePreset')}
                    </Button>
                    <Button variant="subtle" color="neutral" onClick={clearAiFilter}>
                      {t('webSales.leadFilters.clearAll')}
                    </Button>
                  </>
                )}
              </Group>
            </Stack>
          </form>
          {aiFilterError && (
            <Alert color="warning" variant="light" radius="md">
              {aiFilterError}
            </Alert>
          )}
          {filterPresets.length > 0 && (
            <Group gap="xs">
              <Text size="xs" c="dimmed" fw={600}>
                {t('webSales.leadFilters.savedPresets')}
              </Text>
              {filterPresets.map((preset) => (
                <Badge
                  key={preset.id}
                  variant="outline"
                  color="neutral"
                  size="lg"
                  style={{ cursor: 'pointer', paddingRight: 4 }}
                  onClick={() => onChange(canonicalFilterSpec(preset.filterSpec, filterCatalog))}
                  rightSection={
                    <Tooltip label={t('webSales.leadFilters.deletePreset')}>
                      <ActionIcon
                        size="xs"
                        variant="transparent"
                        color="neutral"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPresetToDelete(preset);
                        }}
                      >
                        <IconX size={12} />
                      </ActionIcon>
                    </Tooltip>
                  }
                >
                  {preset.name}
                  {preset.isShared ? ` · ${t('webSales.leadFilters.shared')}` : ''}
                </Badge>
              ))}
            </Group>
          )}
          {aiFilterSpec && (
            <Stack gap={4}>
              {aiFilterSpec.explanation && (
                <Text size="sm" c="dimmed">
                  {aiFilterSpec.explanation}
                </Text>
              )}
              <Group gap="xs">
                {aiFilterSpec.filters.map((f, idx) => (
                  <Badge
                    key={`${f.field}-${idx}`}
                    variant="light"
                    color="primary"
                    size="lg"
                    rightSection={
                      <Tooltip label={t('webSales.leadFilters.removeFilter')}>
                        <ActionIcon
                          size="xs"
                          variant="transparent"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeFilterChip(idx);
                          }}
                        >
                          <IconX size={12} />
                        </ActionIcon>
                      </Tooltip>
                    }
                  >
                    {chipLabel(f)}
                  </Badge>
                ))}
              </Group>
            </Stack>
          )}
        </Stack>
      </Card>

      <Modal
        opened={savePresetOpened}
        onClose={closeSavePreset}
        title={t('webSales.leadFilters.saveFilterPreset')}
        centered
        styles={{
          content: {
            background: 'var(--color-bg-card)',
            color: 'var(--color-text-primary)',
            border: '1px solid var(--color-border-default)',
          },
          header: {
            background: 'var(--color-bg-card)',
            color: 'var(--color-text-primary)',
          },
        }}
      >
        <Stack gap="md">
          <TextInput
            label={t('webSales.leadFilters.presetName')}
            placeholder={t('webSales.leadFilters.presetNamePh')}
            value={presetName}
            onChange={(e) => setPresetName(e.currentTarget.value)}
          />
          {canSharePresets && (
            <Checkbox
              label={t('webSales.leadFilters.shareTeam')}
              checked={presetShared}
              onChange={(e) => setPresetShared(e.currentTarget.checked)}
            />
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={closeSavePreset}>
              {t('app.cancel')}
            </Button>
            <Button
              color="primary"
              loading={savePresetMutation.isPending}
              disabled={!presetName.trim() || !aiFilterSpec?.filters?.length}
              onClick={handleSavePreset}
            >
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!presetToDelete}
        onClose={() => setPresetToDelete(null)}
        title={t('webSales.leadFilters.deletePresetQ')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {t('webSales.leadFilters.deletePresetBody', { name: presetToDelete?.name || '' })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setPresetToDelete(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="danger"
              loading={deletePresetMutation.isPending}
              onClick={() =>
                presetToDelete && deletePresetMutation.mutate(presetToDelete.id)
              }
            >
              {t('app.delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

export function LeadIntelligenceFilters({
  aiFilterSpec,
  onChange,
  canSharePresets = true,
  subjectLabel,
  countMode = 'leads',
  matchedResultTotal,
  showAiCard = true,
  listQuery,
  collapsibleKey,
}: {
  aiFilterSpec: AiFilterSpec | null;
  onChange: (spec: AiFilterSpec | null) => void;
  canSharePresets?: boolean;
  subjectLabel?: string;
  /** Gallery should pass `photos` so badges show photo counts, not lead counts. */
  countMode?: 'leads' | 'photos';
  /** Filtered list total — active insight chips show this so badge matches results. */
  matchedResultTotal?: number;
  /** When false, only the compact intelligence strip is shown (AI card lives elsewhere). */
  showAiCard?: boolean;
  /** Advanced / dropdown filters so widget counts cross-filter. */
  listQuery?: Record<string, any>;
  /** When set, the intelligence strip can fold to one line; the choice is remembered under this key (folded by default). */
  collapsibleKey?: string;
}) {
  const { t } = useT();
  const subject =
    !subjectLabel || subjectLabel === 'photos'
      ? t('webSales.leadFilters.photos')
      : subjectLabel === 'leads'
        ? t('webSales.leadFilters.leads')
        : subjectLabel;
  const [
    insightsModalOpened,
    { open: openInsightsModal, close: closeInsightsModal },
  ] = useDisclosure(false);
  const [stripOpenStored, setStripOpen] = useLocalStorage<boolean>({
    key: collapsibleKey ?? 'vq-lead-intel-open',
    defaultValue: false,
    getInitialValueInEffect: true,
  });
  const stripOpen = collapsibleKey ? stripOpenStored : true;
  const activeWidgetFilters = (aiFilterSpec?.filters ?? []).length;

  const { data: extractionInsights, isLoading: insightsLoading } = useQuery({
    queryKey: [
      countMode === 'photos'
        ? 'photo-gallery-insights'
        : 'leads-extraction-insights',
      listQuery,
    ],
    queryFn: () =>
      countMode === 'photos'
        ? analyticsService.getPhotoGalleryInsights()
        : analyticsService.getLeadsExtractionInsights({
            ...listQuery,
          }),
    staleTime: listQuery ? 15_000 : 5 * 60 * 1000,
  });

  const { data: fullInsights, isLoading: fullInsightsLoading } = useQuery({
    queryKey: [
      countMode === 'photos'
        ? 'photo-gallery-insights-full'
        : 'leads-extraction-insights-full',
      listQuery,
    ],
    queryFn: () =>
      countMode === 'photos'
        ? analyticsService.getPhotoGalleryInsights({ full: true })
        : analyticsService.getLeadsExtractionInsights({
            full: true,
            ...listQuery,
          }),
    staleTime: listQuery ? 15_000 : 5 * 60 * 1000,
    enabled: insightsModalOpened,
  });

  const modalInsights = fullInsights ?? extractionInsights;

  const unitLabel = countMode === 'photos' ? t('webSales.leadFilters.photos') : t('webSales.leadFilters.leads');

  const applyWidgetFilter = (
    condition: LeadFilterCondition,
    explanation: string,
  ) => {
    onChange(toggleWidgetFilter(aiFilterSpec, condition, explanation, t('webSales.leadFilters.customFilters')));
  };

  const applyWidgetFieldFilter = (
    fieldKey: string,
    source: string,
    filterOp: 'eq' | 'contains',
    value: string,
    fieldLabel: string,
    aliases?: string[],
  ) => {
    applyWidgetFilter(
      { field: fieldKey, source, op: filterOp, value, aliases },
      `${fieldLabel}: ${value}`,
    );
  };

  const applyWidgetFieldExists = (
    fieldKey: string,
    source: string,
    fieldLabel: string,
  ) => {
    applyWidgetFilter(
      { field: fieldKey, source, op: 'exists' },
      countMode === 'photos'
        ? t('webSales.leadFilters.photosWithFilled', { field: fieldLabel })
        : t('webSales.leadFilters.leadsWithFilled', { field: fieldLabel }),
    );
  };

  const applyWidgetFieldNa = (
    fieldKey: string,
    source: string,
    fieldLabel: string,
    aliases?: string[],
  ) => {
    applyWidgetFilter(
      { field: fieldKey, source, op: 'is_null', aliases },
      `${fieldLabel}: NA`,
    );
  };

  return (
    <Stack gap="md">
      {showAiCard && (
        <AiSmartFilterCard
          aiFilterSpec={aiFilterSpec}
          onChange={onChange}
          canSharePresets={canSharePresets}
        />
      )}

      <Card
        padding="sm"
        radius="md"
        style={{
          background: 'var(--color-bg-card)',
          border: '1px solid var(--color-border-default)',
        }}
      >
        <Stack gap="xs">
          <Group justify="space-between" align="center" wrap="nowrap">
            <Group
              gap="xs"
              wrap="nowrap"
              style={{ minWidth: 0, cursor: collapsibleKey ? 'pointer' : undefined }}
              onClick={collapsibleKey ? () => setStripOpen((v) => !v) : undefined}
            >
              <IconChartBar size={16} color="var(--color-action-primary)" />
              <Text
                size="xs"
                fw={700}
                c="var(--color-text-secondary)"
                className="vq-leads-eyebrow"
                style={{ letterSpacing: '0.05em', textTransform: 'uppercase' }}
              >
                {t('webSales.leadFilters.leadIntelligence')}
              </Text>
              <Text size="xs" c="dimmed" visibleFrom="sm" truncate>
                {stripOpen
                  ? t('webSales.leadFilters.clickToFilter', { subject })
                  : activeWidgetFilters > 0
                    ? t('webSales.leadFilters.activeFiltersN', { n: activeWidgetFilters })
                    : t('webSales.leadFilters.breakdownHint')}
              </Text>
            </Group>
            <Group gap={4} wrap="nowrap">
            {collapsibleKey && (
              <Button
                variant="subtle"
                size="compact-sm"
                color="primary"
                aria-expanded={stripOpen}
                rightSection={stripOpen ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
                onClick={() => setStripOpen((v) => !v)}
              >
                {stripOpen ? t('webSales.leadFilters.hideStrip') : t('webSales.leadFilters.showStrip')}
              </Button>
            )}
            <Button
              variant="subtle"
              size="compact-xs"
              color="primary"
              leftSection={<IconLayoutGrid size={14} />}
              onClick={openInsightsModal}
              disabled={insightsLoading || !extractionInsights?.widgets?.length}
            >
              {t('webSales.leadFilters.showAll')}
            </Button>
            </Group>
          </Group>

          <Collapse expanded={stripOpen}>
          {insightsLoading ? (
            <Center py="sm">
              <Loader color="primary" size="sm" />
            </Center>
          ) : extractionInsights?.widgets?.length ? (
            <>
              <Box visibleFrom="sm">
                <Box
                  style={{
                    display: 'flex',
                    gap: 10,
                    overflowX: 'auto',
                    paddingBottom: 4,
                    scrollbarWidth: 'thin',
                  }}
                >
                  {(extractionInsights.widgets || []).map((widget) => (
                    <InsightWidgetCard
                      key={widget.fieldKey}
                      widget={widget}
                      aiFilterSpec={aiFilterSpec}
                      maxValues={4}
                      compact
                      matchedResultTotal={matchedResultTotal}
                      onFieldFilter={applyWidgetFieldFilter}
                      onFieldNa={applyWidgetFieldNa}
                    />
                  ))}
                </Box>
              </Box>
              <Text hiddenFrom="sm" size="xs" c="dimmed">
                {t('webSales.leadFilters.tapShowAll')}
              </Text>
            </>
          ) : (
            <Text size="sm" c="dimmed" ta="center" py="xs">
              {t('webSales.leadFilters.noWidgets')}
            </Text>
          )}
          </Collapse>
        </Stack>
      </Card>

      <Modal
        opened={insightsModalOpened}
        onClose={closeInsightsModal}
        fullScreen
        title={
          <Group gap="xs">
            <IconChartBar size={20} color="var(--color-action-primary)" />
            <Text fw={600}>{t('webSales.leadFilters.leadIntelligence')}</Text>
          </Group>
        }
        styles={{
          content: {
            background: 'var(--color-bg-card)',
            color: 'var(--color-text-primary)',
            border: '1px solid var(--color-border-default)',
          },
          header: {
            background: 'var(--color-bg-card)',
            color: 'var(--color-text-primary)',
          },
          body: { paddingTop: 8 },
        }}
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webSales.leadFilters.modalHint', { subject })}
          </Text>
          {insightsLoading || (insightsModalOpened && fullInsightsLoading && !fullInsights) ? (
            <Center p="xl">
              <Loader color="primary" />
            </Center>
          ) : (
            <SimpleGrid cols={{ base: 1, sm: 2, md: 3, lg: 4 }} spacing="md">
              {(modalInsights?.widgets || []).map((widget) => (
                <InsightWidgetCard
                  key={widget.fieldKey}
                  widget={widget}
                  aiFilterSpec={aiFilterSpec}
                  maxValues={0}
                  matchedResultTotal={matchedResultTotal}
                  onFieldFilter={applyWidgetFieldFilter}
                  onFieldNa={applyWidgetFieldNa}
                />
              ))}
              <DataCompletenessCard
                fillRates={modalInsights?.fillRates || []}
                total={modalInsights?.total ?? 0}
                aiFilterSpec={aiFilterSpec}
                onFieldExists={applyWidgetFieldExists}
                unitLabel={unitLabel}
              />
            </SimpleGrid>
          )}
        </Stack>
      </Modal>
    </Stack>
  );
}
