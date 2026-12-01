'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Divider,
  Group,
  NumberInput,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMinus, IconPlus, IconScale } from '@tabler/icons-react';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppKey } from '@/i18n/app';
import {
  POLICY_KEYS,
  PolicyService,
  type NegotiationPolicyInput,
  type PolicyOverview,
  type PreviewAction,
} from '@/services/policy.service';
import { SalesLimitOverrides } from './SalesLimitOverrides';

type Draft = {
  discountLimitPercent: number;
  floorMinPrice: number | null;
  floorUnit: string;
  floorMaxPercentBelowList: number | null;
  steps: number[];
  fullLimitNeedsTrade: boolean;
  pushesPastLimit: number;
  belowFloorAsk: boolean;
};

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const money = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const numOrNull = (v: string | number) => (v === '' || v === null || v === undefined ? null : Number(v));

function fromOverview(o: PolicyOverview): Draft {
  const v = o.effective.values;
  return {
    discountLimitPercent: v.discount_limit.maxPercent,
    floorMinPrice: v.price_floor.minPrice,
    floorUnit: v.price_floor.unit ?? '',
    floorMaxPercentBelowList: v.price_floor.maxPercentBelowList,
    steps: [...v.concession_schedule.steps],
    fullLimitNeedsTrade: v.concession_schedule.fullLimitNeedsTrade,
    pushesPastLimit: v.handover_conditions.pushesPastLimit,
    belowFloorAsk: v.handover_conditions.belowFloorAsk,
  };
}

/** Only what changed, so a save never rewrites another kind someone else just changed. */
function diff(saved: Draft, d: Draft): NegotiationPolicyInput {
  const p: NegotiationPolicyInput = {};
  if (saved.discountLimitPercent !== d.discountLimitPercent) p.discountLimitPercent = d.discountLimitPercent;
  if (saved.floorMinPrice !== d.floorMinPrice) p.floorMinPrice = d.floorMinPrice;
  if (saved.floorUnit !== d.floorUnit) p.floorUnit = d.floorUnit || null;
  if (saved.floorMaxPercentBelowList !== d.floorMaxPercentBelowList) p.floorMaxPercentBelowList = d.floorMaxPercentBelowList;
  if (JSON.stringify(saved.steps) !== JSON.stringify(d.steps)) p.steps = d.steps;
  if (saved.fullLimitNeedsTrade !== d.fullLimitNeedsTrade) p.fullLimitNeedsTrade = d.fullLimitNeedsTrade;
  if (saved.pushesPastLimit !== d.pushesPastLimit) p.pushesPastLimit = d.pushesPastLimit;
  if (saved.belowFloorAsk !== d.belowFloorAsk) p.belowFloorAsk = d.belowFloorAsk;
  return p;
}

const ACTION_COLOR: Record<PreviewAction, string> = { hold: 'gray', offer: 'primary', accept: 'success', hand_over: 'warning' };

/**
 * Settings → AI → Negotiation → Sales limits (chat brain v3 P3, backend modules/policy). The owner sets the
 * discount limit, floor, concession steps and hand-over rule in plain words and sees what the AI would offer
 * before saving. Owner / admin change; managers read; agents do not see the numbers.
 */
export function SalesLimitsCard() {
  const { t } = useT();
  const qc = useQueryClient();
  const { userProfile } = useAuthStore();
  const role = userProfile?.role ?? '';
  const canChange = !!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(role);
  const canRead = canChange || role === 'manager';

  const q = useQuery({ queryKey: POLICY_KEYS.overview, queryFn: () => PolicyService.overview(), retry: false, enabled: canRead });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [listPrice, setListPrice] = useState<number>(200);
  useEffect(() => {
    if (q.data) setDraft(fromOverview(q.data));
  }, [q.data]);

  const saved = useMemo(() => (q.data ? fromOverview(q.data) : null), [q.data]);
  const patch = saved && draft ? diff(saved, draft) : {};
  const dirty = Object.keys(patch).length > 0;
  const stepsOk = !!draft && draft.steps.every((s, i) => i === 0 || s >= draft.steps[i - 1]);

  const previewBody = useMemo(
    () => (draft && stepsOk && listPrice > 0 ? { ...draft, floorUnit: undefined, listPrice } : null),
    [draft, stepsOk, listPrice],
  );
  const [debounced] = useDebouncedValue(previewBody, 350);
  const preview = useQuery({
    queryKey: POLICY_KEYS.preview(debounced),
    queryFn: () => PolicyService.preview({ ...(debounced as NonNullable<typeof previewBody>) }),
    enabled: !!debounced,
    retry: false,
  });

  const save = useMutation({
    mutationFn: (p: NegotiationPolicyInput) => PolicyService.saveNegotiation(p),
    onSuccess: (next) => {
      qc.setQueryData(POLICY_KEYS.overview, { policies: next.policies, effective: next.effective, promptSummary: next.promptSummary });
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webPolicy.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });
  const importOld = useMutation({
    mutationFn: () => PolicyService.importLegacy(),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: POLICY_KEYS.overview });
      notifications.show({ color: 'success', title: t('app.saved'), message: r.created.length ? t('webPolicy.imported') : t('webPolicy.nothingToImport') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const head = (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <IconScale size={18} style={{ marginTop: 2, flexShrink: 0 }} />
      <Box>
        <Text fw={700}>{t('webPolicy.title')}</Text>
        <Text size="sm" c="dimmed">
          {t('webPolicy.help')}
        </Text>
      </Box>
    </Group>
  );

  if (!canRead) {
    return (
      <Card withBorder radius="md" padding="lg" mb="xl">
        <Stack gap="sm">
          {head}
          <Text size="sm" c="dimmed">
            {t('webPolicy.noAccess')}
          </Text>
        </Stack>
      </Card>
    );
  }
  if (q.isLoading || (!q.isError && !draft)) {
    return (
      <Card withBorder radius="md" padding="lg" mb="xl">
        <Stack gap="sm">
          {head}
          <Skeleton height={36} width={260} />
          <Skeleton height={120} />
        </Stack>
      </Card>
    );
  }
  if (q.isError || !q.data || !draft || !saved) {
    return (
      <Card withBorder radius="md" padding="lg" mb="xl">
        <Stack gap="sm">
          {head}
          <Alert color="danger" variant="light" title={t('webPolicy.loadError')}>
            {errText(q.error)}
          </Alert>
        </Stack>
      </Card>
    );
  }

  const set = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const src = q.data.effective.sources.discount_limit;
  const orgLimit = q.data.policies.find((p) => p.kind === 'discount_limit' && !p.productId && !p.productFamily && !p.customerType);
  const disabled = !canChange;

  return (
    <Card withBorder radius="md" padding="lg" mb="xl">
      <Stack gap="md">
        {head}

        {src.from !== 'policy' && (
          <Alert color="info" variant="light">
            <Group justify="space-between" gap="sm">
              <Text size="sm">{src.from === 'legacy' ? t('webPolicy.fromLegacy') : t('webPolicy.fromDefault')}</Text>
              {canChange && src.from === 'legacy' && (
                <Button size="xs" variant="light" loading={importOld.isPending} onClick={() => importOld.mutate()}>
                  {t('webPolicy.import')}
                </Button>
              )}
            </Group>
          </Alert>
        )}
        {orgLimit?.version && orgLimit.changedAt && (
          <Text size="xs" c="dimmed">
            {t('webPolicy.lastChange', {
              version: orgLimit.version,
              when: new Date(orgLimit.changedAt).toLocaleString(),
              via: t(`webPolicy.via.${orgLimit.authorKind ?? 'system'}` as AppKey),
            })}
          </Text>
        )}
        {!canChange && (
          <Text size="xs" c="dimmed">
            {t('webPolicy.readOnly')}
          </Text>
        )}

        <NumberInput
          label={t('webPolicy.limit.businessLabel')}
          description={t('webPolicy.limit.help')}
          min={0}
          max={90}
          step={0.5}
          decimalScale={2}
          suffix="%"
          w={{ base: '100%', sm: 320 }}
          disabled={disabled}
          value={draft.discountLimitPercent}
          onChange={(v) => set({ discountLimitPercent: Math.max(0, Math.min(90, Number(v) || 0)) })}
        />

        <Divider label={t('webPolicy.floor.title')} labelPosition="left" />
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <NumberInput
            label={t('webPolicy.floor.min')}
            description={t('webPolicy.floor.minHelp')}
            prefix="₹"
            thousandSeparator=","
            min={0}
            disabled={disabled}
            value={draft.floorMinPrice ?? ''}
            onChange={(v) => set({ floorMinPrice: numOrNull(v) })}
          />
          <TextInput
            label={t('webPolicy.floor.unit')}
            placeholder={t('webPolicy.floor.unitPlaceholder')}
            maxLength={32}
            disabled={disabled}
            value={draft.floorUnit}
            onChange={(e) => set({ floorUnit: e.currentTarget.value })}
          />
          <NumberInput
            label={t('webPolicy.floor.pct')}
            description={t('webPolicy.floor.pctHelp')}
            suffix="%"
            min={0}
            max={100}
            disabled={disabled}
            value={draft.floorMaxPercentBelowList ?? ''}
            onChange={(v) => set({ floorMaxPercentBelowList: numOrNull(v) })}
          />
        </SimpleGrid>

        <Divider label={t('webPolicy.steps.title')} labelPosition="left" />
        <Text size="sm" c="dimmed">
          {t('webPolicy.steps.help')}
        </Text>
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
          {draft.steps.map((s, i) => (
            <NumberInput
              key={i}
              label={t('webPolicy.steps.ask', { n: i + 1 })}
              description={t('webPolicy.steps.equals', {
                pct: Math.round(draft.discountLimitPercent * s) / 100,
              })}
              suffix="%"
              min={0}
              max={100}
              disabled={disabled}
              value={s}
              error={i > 0 && s < draft.steps[i - 1] ? t('webPolicy.steps.order') : undefined}
              onChange={(v) => {
                const steps = [...draft.steps];
                steps[i] = Math.max(0, Math.min(100, Number(v) || 0));
                set({ steps });
              }}
            />
          ))}
        </SimpleGrid>
        {canChange && (
          <Group gap="xs">
            <Tooltip label={t('webPolicy.steps.add')}>
              <ActionIcon
                variant="light"
                aria-label={t('webPolicy.steps.add')}
                disabled={draft.steps.length >= 8}
                onClick={() => set({ steps: [...draft.steps, 100] })}
              >
                <IconPlus size={16} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t('webPolicy.steps.remove')}>
              <ActionIcon
                variant="light"
                aria-label={t('webPolicy.steps.remove')}
                disabled={draft.steps.length <= 1}
                onClick={() => set({ steps: draft.steps.slice(0, -1) })}
              >
                <IconMinus size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>
        )}
        <Switch
          disabled={disabled}
          checked={draft.fullLimitNeedsTrade}
          onChange={(e) => set({ fullLimitNeedsTrade: e.currentTarget.checked })}
          label={t('webPolicy.steps.trade')}
          description={t('webPolicy.steps.tradeHelp')}
        />

        <Divider label={t('webPolicy.handover.title')} labelPosition="left" />
        <Text size="sm" c="dimmed">
          {t('webPolicy.handover.help')}
        </Text>
        <NumberInput
          label={t('webPolicy.handover.pushes')}
          suffix={` ${t('webPolicy.handover.pushesSuffix')}`}
          min={1}
          max={5}
          allowDecimal={false}
          w={{ base: '100%', sm: 320 }}
          disabled={disabled}
          value={draft.pushesPastLimit}
          onChange={(v) => set({ pushesPastLimit: Math.max(1, Math.min(5, Math.round(Number(v) || 1))) })}
        />
        <Switch
          disabled={disabled}
          checked={draft.belowFloorAsk}
          onChange={(e) => set({ belowFloorAsk: e.currentTarget.checked })}
          label={t('webPolicy.handover.floor')}
        />

        <Divider label={t('webPolicy.preview.title')} labelPosition="left" />
        <Group align="flex-end" gap="md" wrap="wrap">
          <NumberInput
            label={t('webPolicy.preview.listPrice')}
            prefix="₹"
            thousandSeparator=","
            min={1}
            w={180}
            value={listPrice}
            onChange={(v) => setListPrice(Math.max(1, Number(v) || 1))}
          />
          {preview.data && (
            <Text size="sm" c="dimmed">
              {t('webPolicy.preview.lowest', { price: money(preview.data.lowestAllowed) })}
            </Text>
          )}
        </Group>
        {dirty && (
          <Text size="xs" c="dimmed">
            {t('webPolicy.preview.unsaved')}
          </Text>
        )}
        {preview.isError ? (
          <Text size="sm" c="danger">
            {t('webPolicy.preview.error')}
          </Text>
        ) : preview.isLoading || !preview.data ? (
          <Skeleton height={120} />
        ) : (
          <Table.ScrollContainer minWidth={420}>
            <Table verticalSpacing="xs" striped={false}>
              <Table.Tbody>
                {preview.data.steps.map((s) => (
                  <Table.Tr key={s.askNumber}>
                    <Table.Td>
                      <Text size="sm">{t('webPolicy.preview.ask', { pct: s.askPercent })}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={ACTION_COLOR[s.action]} radius="sm">
                        {t(`webPolicy.action.${s.action}` as AppKey, { price: money(s.price), pct: s.percentOff })}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {t(`webPolicy.reason.${s.reason}` as AppKey)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}

        {canChange && (
          <Group>
            <Button size="sm" disabled={!dirty || !stepsOk} loading={save.isPending} onClick={() => save.mutate(patch)}>
              {t('app.save')}
            </Button>
            <Button size="sm" variant="subtle" disabled={!dirty || save.isPending} onClick={() => setDraft({ ...saved })}>
              {t('webPolicy.reset')}
            </Button>
          </Group>
        )}

        <SalesLimitOverrides data={q.data} canChange={canChange} />
      </Stack>
    </Card>
  );
}
