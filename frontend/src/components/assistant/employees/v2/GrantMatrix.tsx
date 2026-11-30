'use client';

import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Group, Loader, NumberInput, SegmentedControl, Stack, Table, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconLock, IconTrash } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { AiEmployeesV2Service, V2_KEYS, type GrantLimits, type GrantMode, type PresetKey } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';
import { toolLabel } from './v2Util';

type Draft = { mode: GrantMode; perDay?: number; rowCap?: number };

/**
 * Powers (plan §2 "Tabs → Powers"): one row per tier with Off / Suggest / Ask me / Do it, limits in
 * plain words, and the reason a row is locked. Tool rows (a preset exception or an "always allow")
 * are listed under it and can be removed.
 */
export function GrantMatrix({ employeeId, isOwner, canManage }: { employeeId: string; isOwner: boolean; canManage: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: V2_KEYS.grants(employeeId), queryFn: () => AiEmployeesV2Service.grants(employeeId) });
  const presets = useQuery({ queryKey: V2_KEYS.presets, queryFn: () => AiEmployeesV2Service.presets(), staleTime: 10 * 60_000, enabled: canManage });
  const [draft, setDraft] = useState<Record<number, Draft>>({});

  const saved = useMemo(() => {
    const out: Record<number, Draft> = {};
    for (const tier of q.data?.tiers ?? []) {
      const g = q.data?.grants.find((x) => x.tier === tier.tier && !x.tool);
      out[tier.tier] = { mode: g?.mode ?? 'off', perDay: g?.limits.perDay, rowCap: g?.limits.rowCap };
    }
    return out;
  }, [q.data]);
  useEffect(() => setDraft(saved), [saved]);

  const onSaved = () => {
    notifications.show({ color: 'success', message: t('webEmployees.saved') });
    void qc.invalidateQueries({ queryKey: V2_KEYS.grants(employeeId) });
    void qc.invalidateQueries({ queryKey: V2_KEYS.summaries });
  };
  const fail = (err: unknown) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
  const save = useMutation({
    mutationFn: () => {
      const rows = Object.entries(draft)
        .filter(([tier, d]) => JSON.stringify(d) !== JSON.stringify(saved[Number(tier)]))
        .map(([tier, d]) => {
          const limits: GrantLimits = {};
          if (d.perDay != null) limits.perDay = d.perDay;
          if (d.rowCap != null) limits.rowCap = d.rowCap;
          return { tier: Number(tier), mode: d.mode, limits };
        });
      return AiEmployeesV2Service.updateGrants(employeeId, { rows });
    },
    onSuccess: onSaved,
    onError: fail,
  });
  const preset = useMutation({ mutationFn: (p: PresetKey) => AiEmployeesV2Service.updateGrants(employeeId, { preset: p }), onSuccess: onSaved, onError: fail });
  const revoke = useMutation({ mutationFn: (grantId: string) => AiEmployeesV2Service.revokeGrant(employeeId, grantId), onSuccess: onSaved, onError: fail });

  if (q.isLoading)
    return (
      <Group justify="center" py="md">
        <Loader size="sm" type="dots" />
      </Group>
    );
  if (q.isError || !q.data) return <Alert color="danger">{readableApiErrorMessage(q.error)}</Alert>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const toolRows = q.data.grants.filter((g) => g.tool);

  return (
    <Stack gap="md">
      {canManage ? (
        <Group gap="xs">
          <Text size="sm" fw={600}>
            {t('webEmployeesV2.powers.preset')}
          </Text>
          {(presets.data?.presets ?? []).map((p) => (
            <Tooltip key={p.key} label={t('webEmployeesV2.preset.locked')} disabled={!p.locked}>
              <Button
                size="compact-sm"
                variant={q.data?.preset === p.key ? 'filled' : 'default'}
                disabled={p.locked || (p.ownerOnly && !isOwner)}
                leftSection={p.locked ? <IconLock size={12} /> : null}
                loading={preset.isPending && preset.variables === p.key}
                onClick={() => preset.mutate(p.key)}
              >
                {t(`webEmployeesV2.preset.${p.key}` as AppKey)}
              </Button>
            </Tooltip>
          ))}
        </Group>
      ) : null}

      <Table verticalSpacing="xs" striped={false}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webEmployeesV2.powers.tier')}</Table.Th>
            <Table.Th>{t('webEmployeesV2.powers.mode')}</Table.Th>
            <Table.Th>{t('webEmployeesV2.powers.limits')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {q.data.tiers.map((tier) => {
            const d = draft[tier.tier] ?? { mode: 'off' as GrantMode };
            const locked = tier.tier === 8 ? 'never' : tier.ownerOnly && !isOwner ? 'owner_only' : !canManage ? 'owner_only' : null;
            return (
              <Table.Tr key={tier.tier}>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    T{tier.tier} · {t(`webEmployeesV2.tier.${tier.tier}` as AppKey)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t(`webEmployeesV2.tier.${tier.tier}.help` as AppKey)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {locked ? (
                    <Group gap={4}>
                      <IconLock size={14} />
                      <Text size="xs" c="dimmed">
                        {t(`webEmployeesText.locked.${locked}` as AppKey)}
                        {tier.tier !== 8 ? ` · ${t(`webEmployeesV2.mode.${d.mode}` as AppKey)}` : ''}
                      </Text>
                    </Group>
                  ) : (
                    <SegmentedControl
                      size="xs"
                      value={d.mode}
                      onChange={(v) => setDraft((prev) => ({ ...prev, [tier.tier]: { ...d, mode: v as GrantMode } }))}
                      data={tier.modes.map((mode) => ({ value: mode, label: t(`webEmployeesV2.mode.${mode}` as AppKey) }))}
                    />
                  )}
                </Table.Td>
                <Table.Td>
                  {tier.tier >= 1 && tier.tier <= 3 && d.mode !== 'off' && !locked ? (
                    <Group gap="xs" wrap="nowrap">
                      <NumberInput
                        size="xs"
                        w={90}
                        min={0}
                        max={10000}
                        placeholder={t('webEmployeesV2.powers.noLimit')}
                        aria-label={t('webEmployeesV2.powers.perDay')}
                        label={t('webEmployeesV2.powers.perDay')}
                        value={d.perDay ?? ''}
                        onChange={(v) => setDraft((prev) => ({ ...prev, [tier.tier]: { ...d, perDay: v === '' ? undefined : Number(v) } }))}
                      />
                      {tier.tier === 2 ? (
                        <NumberInput
                          size="xs"
                          w={90}
                          min={0}
                          max={1000}
                          placeholder="25"
                          label={t('webEmployeesV2.powers.rowCap')}
                          value={d.rowCap ?? ''}
                          onChange={(v) => setDraft((prev) => ({ ...prev, [tier.tier]: { ...d, rowCap: v === '' ? undefined : Number(v) } }))}
                        />
                      ) : null}
                    </Group>
                  ) : (
                    <Text size="xs" c="dimmed">
                      {limitLine(t, d)}
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
      {canManage ? (
        <Group justify="flex-end">
          <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
            {t('webEmployeesV2.powers.save')}
          </Button>
        </Group>
      ) : null}

      <Stack gap={4}>
        <Text size="sm" fw={600}>
          {t('webEmployeesV2.powers.toolRows')}
        </Text>
        {!toolRows.length ? (
          <Text size="xs" c="dimmed">
            {t('webEmployeesV2.powers.noToolRows')}
          </Text>
        ) : (
          toolRows.map((g) => (
            <Group key={g.id} justify="space-between" className="vq-emp-list" wrap="nowrap">
              <div>
                <Text size="sm">
                  {toolLabel(g.tool)} · T{g.tier} · {t(`webEmployeesV2.mode.${g.mode}` as AppKey)}
                </Text>
                <Text size="xs" c="dimmed">
                  {t(`webEmployeesV2.source.${g.source}` as AppKey)}
                  {g.limits.perDay != null ? ` · ${t('webEmployeesV2.powers.perDayN', { n: g.limits.perDay })}` : ''}
                  {g.expiresAt ? ` · ${t('webEmployeesV2.powers.until', { when: new Date(g.expiresAt).toLocaleDateString() })}` : ''}
                </Text>
              </div>
              {canManage && !(g.tier >= 5 && !isOwner) ? (
                <Button size="compact-xs" variant="subtle" color="danger" leftSection={<IconTrash size={12} />} loading={revoke.isPending && revoke.variables === g.id} onClick={() => revoke.mutate(g.id)}>
                  {t('webEmployeesV2.powers.remove')}
                </Button>
              ) : (
                <Badge variant="light" color="neutral">
                  {t(`webEmployeesV2.source.${g.source}` as AppKey)}
                </Badge>
              )}
            </Group>
          ))
        )}
      </Stack>
    </Stack>
  );
}

function limitLine(t: ReturnType<typeof useT>['t'], d: Draft): string {
  const parts: string[] = [];
  if (d.perDay != null) parts.push(t('webEmployeesV2.powers.perDayN', { n: d.perDay }));
  if (d.rowCap != null) parts.push(t('webEmployeesV2.powers.rowCapN', { n: d.rowCap }));
  return parts.join(' · ') || '';
}
