'use client';

import { EscalationFallbackSection } from '@/components/lead-routing/EscalationFallbackSection';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Collapse,
  Drawer,
  Group,
  Loader,
  Modal,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconChevronRight,
  IconHistory,
  IconPencil,
  IconPlus,
  IconRoute,
  IconTestPipe,
  IconTrash,
} from '@tabler/icons-react';
import Link from 'next/link';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import { RuleEditorModal } from '@/components/lead-routing/RuleEditorModal';
import {
  RULES_QUERY_KEY,
  RoutingExplain,
  RoutingHit,
  RoutingRule,
  RoutingRulesResponse,
  RoutingTrigger,
  RoutingVocab,
  TRIGGER_LABEL,
  describeFilter,
  formatSchedule,
  useRoutingVocab,
} from '@/components/lead-routing/lead-routing';

dayjs.extend(relativeTime);

const MANAGER_ROLES = ['owner', 'admin', 'manager'];

function RuleSentence({
  rule,
  vocab,
}: {
  rule: RoutingRule;
  vocab: RoutingVocab;
}) {
  const { t } = useT();
  const triggers = (rule.triggers || []).map((tr) => TRIGGER_LABEL[tr] ?? tr);
  const when = describeFilter(rule.whenFilter, vocab);
  const unless = describeFilter(rule.unlessFilter, vocab);
  const schedule = formatSchedule(rule.schedule);
  const agents = rule.assign?.agents?.length
    ? rule.assign.agents.map((a) => a.name)
    : (rule.assign?.userIds || []).map((id) => vocab.labelOf('user', id));
  const strategy =
    agents.length > 1
      ? rule.assign.strategy === 'least_loaded'
        ? ` · ${t('webSettings.routing.leastBusy')}`
        : ` · ${t('webSettings.routing.roundRobin')}`
      : '';

  return (
    <Text size="sm">
      {t('webSettings.routing.when')}{' '}
      {triggers.map((tr, i) => (
        <span key={tr}>
          {i > 0 && ` ${t('webSettings.routing.or')} `}
          <b>{tr}</b>
        </span>
      ))}
      {when.length ? ` · ${when.join(' · ')}` : ` · ${t('webSettings.routing.anyLead')}`}
      {unless.length > 0 && ` · ${t('webSettings.routing.unlessList', { list: unless.join(' · ') })}`}
      {schedule && ` · ${schedule}`}
      {' → '}
      <b>{agents.length ? agents.join(', ') : t('webSettings.routing.noAgent')}</b>
      {strategy}
    </Text>
  );
}

function HitsDrawer({
  rule,
  onClose,
}: {
  rule: RoutingRule | null;
  onClose: () => void;
}) {
  const { t } = useT();
  const { data, isLoading, error } = useQuery<{ hits: RoutingHit[] }>({
    queryKey: ['lead-routing-hits', rule?.id],
    queryFn: () =>
      api.get(`/lead-routing-rules/${rule!.id}/hits`, { limit: 20 }),
    enabled: !!rule,
  });

  return (
    <Drawer
      opened={!!rule}
      onClose={onClose}
      position="right"
      title={rule ? t('webSettings.routing.recentTitle', { name: rule.name }) : ''}
      size="md"
    >
      {isLoading ? (
        <Center py="xl">
          <Loader size="sm" />
        </Center>
      ) : error ? (
        <Alert color="danger">{(error as Error).message}</Alert>
      ) : !data?.hits?.length ? (
        <Text size="sm" c="dimmed">
{t('webSettings.routing.noHits')}        </Text>
      ) : (
        <Stack gap="sm">
          {data.hits.map((h, i) => (
            <Card
              key={`${h.leadId}-${h.at}-${i}`}
              withBorder
              radius="sm"
              p="sm"
            >
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Anchor
                  component={Link}
                  href={`/dashboard/leads/${h.leadId}`}
                  size="sm"
                  fw={600}
                >
                  {h.leadName || t('webSettings.routing.unnamedLead')}
                </Anchor>
                <Tooltip label={dayjs(h.at).format('DD MMM YYYY, HH:mm')}>
                  <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                    {dayjs(h.at).fromNow()}
                  </Text>
                </Tooltip>
              </Group>
              {h.description && (
                <Text size="xs" c="dimmed" mt={4}>
                  {h.description}
                </Text>
              )}
            </Card>
          ))}
        </Stack>
      )}
    </Drawer>
  );
}

function TestLeadCard() {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(search, 300);
  const [leadId, setLeadId] = useState<string | null>(null);
  const [leadLabel, setLeadLabel] = useState<string | null>(null);
  const [trigger, setTrigger] = useState<RoutingTrigger>('lead_created');

  const { data: leadsData, isFetching: searching } = useQuery<{
    items: { id: string; name: string; phone: string | null }[];
  }>({
    queryKey: ['lead-routing-test-search', debouncedSearch],
    queryFn: () =>
      api.get('/leads', { search: debouncedSearch, limit: 10, page: 1 }),
    enabled: open && debouncedSearch.trim().length >= 2,
  });

  const leadOptions = useMemo(() => {
    const opts = (leadsData?.items ?? []).map((l) => ({
      value: l.id,
      label: [l.name || t('webSettings.routing.unnamed'), l.phone].filter(Boolean).join(' · '),
    }));
    if (leadId && leadLabel && !opts.some((o) => o.value === leadId))
      opts.unshift({ value: leadId, label: leadLabel });
    return opts;
  }, [leadsData, leadId, leadLabel, t]);

  const {
    data: explain,
    isFetching,
    error,
  } = useQuery<RoutingExplain>({
    queryKey: ['lead-routing-explain', leadId, trigger],
    queryFn: () =>
      api.get(`/lead-routing-rules/explain/${leadId}`, { trigger }),
    enabled: !!leadId,
  });

  return (
    <Card withBorder radius="md" p="md">
      <Group
        justify="space-between"
        style={{ cursor: 'pointer' }}
        onClick={() => setOpen((o) => !o)}
        role="button"
        aria-expanded={open}
      >
        <Group gap="xs">
          <IconTestPipe size={18} />
          <Text fw={600}>{t('webSettings.routing.testTitle')}</Text>
          <Text size="sm" c="dimmed">
{t('webSettings.routing.testHelp')}          </Text>
        </Group>
        {open ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
      </Group>
      <Collapse expanded={open}>
        <Stack gap="sm" mt="md">
          <Group grow align="flex-end">
            <Select
              label={t('webSettings.routing.lead')}
              placeholder={t('webSettings.routing.leadPh')}
              data={leadOptions}
              value={leadId}
              onChange={(v, opt) => {
                setLeadId(v);
                setLeadLabel(opt?.label ?? null);
              }}
              searchable
              searchValue={search}
              onSearchChange={setSearch}
              filter={({ options }) => options}
              nothingFoundMessage={
                searching
                  ? t('webSettings.routing.searching')
                  : debouncedSearch.trim().length >= 2
                    ? t('webSettings.routing.noLeads')
                    : t('webSettings.routing.keepTyping')
              }
              clearable
            />
            <Select
              label={t('webSettings.routing.asIf')}
              data={[
                { value: 'lead_created', label: t('webSettings.routing.newLead') },
                { value: 'escalated', label: t('webSettings.routing.escalated') },
                { value: 'stage_changed', label: t('webSettings.routing.stageChanged') },
                { value: 'ad_hot_lead', label: t('webAdAi.routing.adHot') },
              ]}
              value={trigger}
              onChange={(v) => v && setTrigger(v as RoutingTrigger)}
              allowDeselect={false}
            />
          </Group>
          {leadId &&
            (isFetching && !explain ? (
              <Center py="md">
                <Loader size="sm" />
              </Center>
            ) : error ? (
              <Alert color="danger">{(error as Error).message}</Alert>
            ) : explain ? (
              <Stack gap="xs">
                <Alert
                  color={explain.decision.rule ? 'primary' : 'neutral'}
                  variant="light"
                >
                  <Text size="sm">
                    {explain.decision.rule && (
                      <>
                        {t('webSettings.routing.ruleWord')} <b>“{explain.decision.rule}”</b>:{' '}
                      </>
                    )}
                    <b>{explain.decision.result}</b>
                  </Text>
                </Alert>
                {explain.rules.length > 0 && (
                  <Table.ScrollContainer minWidth={560}>
                    <Table striped withTableBorder fz="xs">
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>{t('webSettings.routing.ruleWord')}</Table.Th>
                          <Table.Th>{t('webSettings.routing.colTrigger')}</Table.Th>
                          <Table.Th>{t('webSettings.routing.colSchedule')}</Table.Th>
                          <Table.Th>{t('webSettings.routing.when')}</Table.Th>
                          <Table.Th>{t('webSettings.routing.colUnless')}</Table.Th>
                          <Table.Th>{t('webSettings.routing.colMatched')}</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {explain.rules.map((r) => (
                          <Table.Tr key={r.ruleId}>
                            <Table.Td fw={600}>{r.rule}</Table.Td>
                            <Table.Td>{r.trigger}</Table.Td>
                            <Table.Td>{r.schedule}</Table.Td>
                            <Table.Td>{r.when}</Table.Td>
                            <Table.Td>{r.unless}</Table.Td>
                            <Table.Td>
                              <Badge
                                size="xs"
                                color={r.matched ? 'primary' : 'neutral'}
                                variant="light"
                              >
                                {r.matched ? t('app.yes') : t('app.no')}
                              </Badge>
                            </Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Table.ScrollContainer>
                )}
              </Stack>
            ) : null)}
        </Stack>
      </Collapse>
    </Card>
  );
}

export default function LeadRoutingSettingsPage() {
  const { hasPermission } = usePermissions();
  // Escalation pool / distribution (moved from Team & Roles) keeps its old permission.
  const canManageSettings = hasPermission(Permission.MANAGE_SETTINGS);
  const queryClient = useQueryClient();
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const allowed =
    !!userProfile?.isSuperAdmin ||
    MANAGER_ROLES.includes(userProfile?.role ?? '');
  const vocab = useRoutingVocab();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<RoutingRule | null>(null);
  const [deleting, setDeleting] = useState<RoutingRule | null>(null);
  const [hitsRule, setHitsRule] = useState<RoutingRule | null>(null);

  const { data, isLoading, error } = useQuery<RoutingRulesResponse>({
    queryKey: RULES_QUERY_KEY,
    queryFn: () => api.get('/lead-routing-rules'),
    enabled: allowed,
  });
  const rules = useMemo(
    () => [...(data?.rules ?? [])].sort((a, b) => a.position - b.position),
    [data],
  );

  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.patch<RoutingRule>(`/lead-routing-rules/${id}`, { enabled }),
    onMutate: async ({ id, enabled }) => {
      await queryClient.cancelQueries({ queryKey: RULES_QUERY_KEY });
      const prev =
        queryClient.getQueryData<RoutingRulesResponse>(RULES_QUERY_KEY);
      if (prev) {
        queryClient.setQueryData<RoutingRulesResponse>(RULES_QUERY_KEY, {
          ...prev,
          rules: prev.rules.map((r) => (r.id === id ? { ...r, enabled } : r)),
        });
      }
      return { prev };
    },
    onError: (err: Error, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(RULES_QUERY_KEY, ctx.prev);
      notifications.show({
        title: t('webSettings.routing.updateFailed'),
        message: err.message,
        color: 'danger',
      });
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: RULES_QUERY_KEY }),
  });

  const reorder = useMutation({
    mutationFn: (ids: string[]) =>
      api.put<RoutingRulesResponse>('/lead-routing-rules/order', { ids }),
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: RULES_QUERY_KEY });
      const prev =
        queryClient.getQueryData<RoutingRulesResponse>(RULES_QUERY_KEY);
      if (prev) {
        const byId = new Map(prev.rules.map((r) => [r.id, r]));
        queryClient.setQueryData<RoutingRulesResponse>(RULES_QUERY_KEY, {
          ...prev,
          rules: ids
            .map((id, position) => ({ ...byId.get(id)!, position }))
            .filter((r) => r.id),
        });
      }
      return { prev };
    },
    onSuccess: (res) => queryClient.setQueryData(RULES_QUERY_KEY, res),
    onError: (err: Error, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(RULES_QUERY_KEY, ctx.prev);
      notifications.show({
        title: t('webSettings.routing.reorderFailed'),
        message: err.message,
        color: 'danger',
      });
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/lead-routing-rules/${id}`),
    onSuccess: () => {
      notifications.show({
        title: t('webSettings.routing.deleted'),
        message: deleting?.name ?? '',
        color: 'success',
      });
      setDeleting(null);
      queryClient.invalidateQueries({ queryKey: RULES_QUERY_KEY });
    },
    onError: (err: Error) =>
      notifications.show({
        title: t('webSettings.routing.deleteFailed'),
        message: err.message,
        color: 'danger',
      }),
  });

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= rules.length) return;
    const ids = rules.map((r) => r.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    reorder.mutate(ids);
  };

  const openNew = () => {
    setEditing(null);
    setEditorOpen(true);
  };

  if (!allowed) {
    return (
      <Alert color="neutral" maw={720}>
{t('webSettings.routing.onlyManagers')}      </Alert>
    );
  }

  return (
    <Stack gap="lg" maw={980}>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div>
          <Group gap="xs">
            <IconRoute size={22} />
            <Title order={3}>{t('webSettings.nav.leadRouting')}</Title>
          </Group>
          <Text size="sm" c="dimmed" mt={4}>
            {t('webSettings.routing.subtitle')}
          </Text>
        </div>
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={openNew}
          style={{ flexShrink: 0 }}
        >
{t('webSettings.routing.newRule')}        </Button>
      </Group>

      {isLoading ? (
        <Center py="xl">
          <Loader />
        </Center>
      ) : error ? (
        <Alert color="danger">{(error as Error).message}</Alert>
      ) : rules.length === 0 ? (
        <Card withBorder radius="md" p="xl">
          <Stack gap="sm" align="flex-start">
            <Text fw={600}>{t('webSettings.routing.emptyTitle')}</Text>
            <Text size="sm" c="dimmed">
              {t('webSettings.routing.emptyBody')}
            </Text>
            <Stack gap={4} pl="sm">
              <Text size="sm">
                • <b>{t('webSettings.routing.ex1')}</b>
              </Text>
              <Text size="sm">
                • <b>{t('webSettings.routing.ex2a')}</b>, {t('webSettings.routing.ex2and')}{' '}
                <b>{t('webSettings.routing.ex2b')}</b>
              </Text>
            </Stack>
            <Button
              leftSection={<IconPlus size={16} />}
              onClick={openNew}
              mt="xs"
            >
              {t('webSettings.routing.newRule')}
            </Button>
          </Stack>
        </Card>
      ) : (
        <Stack gap="sm">
          {rules.map((rule, index) => (
            <Card
              key={rule.id}
              withBorder
              radius="md"
              p="md"
              style={{ opacity: rule.enabled === false ? 0.6 : 1 }}
            >
              <Group align="flex-start" wrap="nowrap" gap="sm">
                <Stack gap={2} align="center">
                  <Text size="xs" c="dimmed" fw={700}>
                    {index + 1}
                  </Text>
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    aria-label={t('webSettings.productFields.moveUp')}
                    disabled={index === 0 || reorder.isPending}
                    onClick={() => move(index, -1)}
                  >
                    <IconArrowUp size={14} />
                  </ActionIcon>
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    aria-label={t('webSettings.productFields.moveDown')}
                    disabled={index === rules.length - 1 || reorder.isPending}
                    onClick={() => move(index, 1)}
                  >
                    <IconArrowDown size={14} />
                  </ActionIcon>
                </Stack>
                <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
                  <Group justify="space-between" wrap="nowrap">
                    <Group gap="xs" wrap="wrap">
                      <Text fw={600}>{rule.name}</Text>
                      {rule.overrideOwner && (
                        <Badge size="sm" color="warning" variant="light">
{t('webSettings.routing.overrideBadge')}                        </Badge>
                      )}
                    </Group>
                    <Switch
                      checked={rule.enabled !== false}
                      onChange={(e) =>
                        toggle.mutate({
                          id: rule.id,
                          enabled: e.currentTarget.checked,
                        })
                      }
                      aria-label={
                        rule.enabled === false
                          ? t('webSettings.routing.turnOn')
                          : t('webSettings.routing.turnOff')
                      }
                      label={rule.enabled === false ? t('webSettings.escalations.off') : t('webSettings.escalations.on')}
                    />
                  </Group>
                  <RuleSentence rule={rule} vocab={vocab} />
                  <Group justify="space-between" wrap="wrap" gap="xs">
                    <Group gap="sm">
                      <Text size="xs" c="dimmed">
                        {t('webSettings.routing.routedN', { n: rule.hitCount ?? 0 })}
                        {rule.lastHitAt
                          ? ` · ${t('webSettings.routing.lastUsed', { when: dayjs(rule.lastHitAt).fromNow() })}`
                          : ` · ${t('webSettings.routing.neverUsed')}`}
                      </Text>
                      <Anchor
                        component="button"
                        type="button"
                        size="xs"
                        onClick={() => setHitsRule(rule)}
                      >
                        <Group gap={2}>
                          <IconHistory size={12} />
                          {t('webSettings.routing.recent')}
                        </Group>
                      </Anchor>
                    </Group>
                    <Group gap={4}>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        leftSection={<IconPencil size={12} />}
                        onClick={() => {
                          setEditing(rule);
                          setEditorOpen(true);
                        }}
                      >
                        {t('app.edit')}
                      </Button>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        color="danger"
                        leftSection={<IconTrash size={12} />}
                        onClick={() => setDeleting(rule)}
                      >
                        {t('app.delete')}
                      </Button>
                    </Group>
                  </Group>
                </Stack>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      <TestLeadCard />

      <RuleEditorModal
        opened={editorOpen}
        onClose={() => setEditorOpen(false)}
        rule={editing}
        vocab={vocab}
      />

      {canManageSettings && <EscalationFallbackSection />}

      <HitsDrawer rule={hitsRule} onClose={() => setHitsRule(null)} />

      <Modal
        opened={!!deleting}
        onClose={() => setDeleting(null)}
        title={t('webSettings.routing.deleteTitle')}
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm">
            {t('webSettings.routing.deleteBody', { name: deleting?.name })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleting(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="danger"
              loading={remove.isPending}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              {t('app.delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
