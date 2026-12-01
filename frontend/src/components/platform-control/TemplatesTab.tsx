'use client';

import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Drawer,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { Badge } from './Tag';
import { useHotkeys } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconArrowBackUp, IconPlus, IconRefresh, IconSend, IconTemplate, IconUnlink, IconUsers } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { PC_KEYS, platformControlApi, type PlatformTemplate, type TemplateArea, type TemplateDetail } from './api';
import { AREA_GROUPS, areaLabel, groupLabel } from './labels';
import { TemplateEditor } from './TemplateEditor';
import { PushModal } from './PushModal';
import { DryRunModal } from './DryRunModal';
import { ErrorState, LoadingRows, Shortcut, StateBlock } from './states';
import classes from './platform.module.css';
import { fieldList, PayloadView, plural } from './fields';

const fmtDate = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

type Confirm = { kind: 'sync' } | { kind: 'rollback'; version: number } | null;

function TemplateDrawer({ id, areas, onClose }: { id: string | null; areas: TemplateArea[]; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [detachArm, setDetachArm] = useState<string | null>(null);
  const q = useQuery({ queryKey: PC_KEYS.template(id ?? ''), queryFn: () => platformControlApi.template(id!), enabled: !!id });
  const d: TemplateDetail | undefined = q.data;
  const refresh = () => void qc.invalidateQueries({ queryKey: PC_KEYS.all });
  const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const detach = useMutation({
    mutationFn: (a: string) => platformControlApi.detach(a),
    onSuccess: () => {
      setDetachArm(null);
      refresh();
    },
    onError,
  });
  const check = useMutation({ mutationFn: (a: string) => platformControlApi.refresh(a), onSuccess: refresh, onError });
  const current = d?.versions.find((v) => v.version === d.template.currentVersion);
  const linked = d?.assignments.filter((a) => a.mode === 'linked' && a.status !== 'detached').length ?? 0;

  // P = push, E = new version (only while the drawer is open and no dialog is up).
  useHotkeys(
    [
      ['p', () => d && !editing && !confirm && setPushing(true)],
      ['e', () => d && !pushing && !confirm && setEditing(true)],
    ],
    // default: ignored while typing in inputs and text areas
  );

  return (
    <Drawer opened={!!id} onClose={onClose} position="right" size="xl" title={<Text fw={600}>{d?.template.name ?? ''}</Text>} data-testid="template-drawer">
      {q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : !d ? (
        <LoadingRows rows={5} height={52} />
      ) : (
        <Stack gap="lg">
          <Stack gap="xs">
            <Group gap="xs">
              <Badge variant="light">{areaLabel(t, d.template.area)}</Badge>
              <Badge variant="outline">{t('webPlatform.detail.currentVersion', { v: d.template.currentVersion })}</Badge>
            </Group>
            {d.template.description ? <Text size="sm">{d.template.description}</Text> : null}
            <Group gap="xs" wrap="wrap">
              <Button leftSection={<IconSend size={14} />} onClick={() => setPushing(true)} data-testid="template-push" rightSection={<Shortcut keys={['P']} />}>
                {t('webPlatform.detail.push')}
              </Button>
              <Button variant="default" onClick={() => setEditing(true)} rightSection={<Shortcut keys={['E']} />}>
                {t('webPlatform.detail.edit')}
              </Button>
              <Tooltip label={t('webPlatform.detail.syncHelp')} multiline w={260} withArrow>
                <Button variant="default" leftSection={<IconRefresh size={14} />} disabled={!linked} onClick={() => setConfirm({ kind: 'sync' })} data-testid="template-sync">
                  {t('webPlatform.detail.sync')}
                </Button>
              </Tooltip>
            </Group>
          </Stack>

          <div>
            <Title order={5} mb={6}>
              {t('webPlatform.detail.tenants')}
            </Title>
            {!d.assignments.length ? (
              <StateBlock
                icon={<IconUsers size={20} />}
                title={t('webPlatform.detail.noTenants')}
                text={t('webPlatform.detail.noTenantsHelp')}
                action={
                  <Button size="xs" onClick={() => setPushing(true)}>
                    {t('webPlatform.detail.push')}
                  </Button>
                }
              />
            ) : (
              <Table.ScrollContainer minWidth={620}>
                <Table data-testid="template-assignments" verticalSpacing="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webPlatform.col.tenant')}</Table.Th>
                      <Table.Th>{t('webPlatform.col.mode')}</Table.Th>
                      <Table.Th>{t('webPlatform.col.version')}</Table.Th>
                      <Table.Th>{t('webPlatform.col.overrides')}</Table.Th>
                      <Table.Th />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {d.assignments.map((a) => (
                      <Table.Tr key={a.id}>
                        <Table.Td>
                          <Text size="sm">{a.organizationName}</Text>
                          {a.status === 'failed' ? (
                            <Text size="xs" c="danger" style={{ overflowWrap: 'anywhere' }}>
                              {a.error}
                            </Text>
                          ) : (
                            <Text size="xs" c="dimmed">
                              {fmtDate(a.lastAppliedAt)}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Badge size="sm" variant="light" color={a.status === 'failed' ? 'danger' : a.mode === 'linked' ? 'primary' : 'neutral'}>
                            {t(
                              a.status === 'failed'
                                ? 'webPlatform.status.failed'
                                : a.status === 'detached'
                                  ? 'webPlatform.status.detached'
                                  : a.mode === 'linked'
                                    ? 'webPlatform.mode.linked'
                                    : 'webPlatform.mode.copy',
                            )}
                          </Badge>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">v{a.version}</Text>
                          {a.version !== d.template.currentVersion ? (
                            <Text size="xs" c="warning">
                              {t('webPlatform.behind', { v: d.template.currentVersion })}
                            </Text>
                          ) : null}
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                            {a.overrides.length ? fieldList(t, a.overrides) : '—'}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Group gap={4} justify="flex-end" wrap="nowrap">
                            <Button size="compact-xs" variant="subtle" loading={check.isPending && check.variables === a.id} onClick={() => check.mutate(a.id)}>
                              {t('webPlatform.detail.check')}
                            </Button>
                            {a.status !== 'detached' ? (
                              <Button
                                size="compact-xs"
                                variant={detachArm === a.id ? 'filled' : 'subtle'}
                                color="danger"
                                leftSection={<IconUnlink size={12} />}
                                loading={detach.isPending && detach.variables === a.id}
                                onClick={() => (detachArm === a.id ? detach.mutate(a.id) : setDetachArm(a.id))}
                                onBlur={() => setDetachArm((v) => (v === a.id ? null : v))}
                                data-testid={`detach-${a.id}`}
                              >
                                {detachArm === a.id ? t('webPlatform.detail.detachConfirm') : t('webPlatform.detail.detach')}
                              </Button>
                            ) : null}
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </div>

          <div>
            <Title order={5}>{t('webPlatform.detail.versions')}</Title>
            <Text size="xs" c="dimmed" mb={6}>
              {t('webPlatform.detail.versionsHelp')}
            </Text>
            <Stack gap="xs" data-testid="template-versions">
              {d.versions.map((v) => (
                <Card key={v.id} withBorder padding="sm" radius="md">
                  <Group justify="space-between" wrap="wrap" gap="xs">
                    <Group gap="xs" wrap="wrap">
                      <Badge variant={v.version === d.template.currentVersion ? 'filled' : 'outline'}>v{v.version}</Badge>
                      <Text size="sm">{v.note || t('webPlatform.detail.noNote')}</Text>
                      <Text size="xs" c="dimmed">
                        {fmtDate(v.createdAt)}
                      </Text>
                    </Group>
                    {v.version !== d.template.currentVersion ? (
                      <Button
                        size="compact-sm"
                        variant="default"
                        leftSection={<IconArrowBackUp size={14} />}
                        onClick={() => setConfirm({ kind: 'rollback', version: v.version })}
                        data-testid={`rollback-${v.version}`}
                      >
                        {t('webPlatform.detail.rollback')}
                      </Button>
                    ) : (
                      <Badge variant="dot" color="success">
                        {t('webPlatform.detail.current')}
                      </Badge>
                    )}
                  </Group>
                  <PayloadView t={t} payload={v.payload} />
                </Card>
              ))}
            </Stack>
          </div>
          <TemplateEditor
            opened={editing}
            onClose={() => setEditing(false)}
            areas={areas}
            templateId={d.template.id}
            initial={{ area: d.template.area, name: d.template.name, description: d.template.description, payload: current?.payload ?? {} }}
          />
          <PushModal detail={d} opened={pushing} onClose={() => setPushing(false)} />
          <DryRunModal
            opened={!!confirm}
            onClose={() => {
              setConfirm(null);
              refresh();
            }}
            title={confirm?.kind === 'rollback' ? t('webPlatform.dry.rollbackTitle', { v: confirm.version }) : t('webPlatform.dry.syncTitle')}
            help={confirm?.kind === 'rollback' ? t('webPlatform.dry.rollbackHelp', { v: confirm.version }) : t('webPlatform.dry.syncHelp')}
            confirmLabel={confirm?.kind === 'rollback' ? t('webPlatform.dry.rollbackConfirm', { v: confirm.version }) : t('webPlatform.dry.syncConfirm')}
            dryRun={async () =>
              confirm?.kind === 'rollback'
                ? (await platformControlApi.rollback(d.template.id, confirm.version, true)).sync.results
                : (await platformControlApi.sync(d.template.id, true)).results
            }
            run={async () => {
              if (confirm?.kind === 'rollback') {
                const r = await platformControlApi.rollback(d.template.id, confirm.version);
                return r.sync;
              }
              return platformControlApi.sync(d.template.id);
            }}
          />
        </Stack>
      )}
    </Drawer>
  );
}

function TemplateCard({ tpl, onOpen }: { tpl: PlatformTemplate; onOpen: () => void }) {
  const { t } = useT();
  return (
    <UnstyledButton onClick={onOpen} data-testid={`template-card-${tpl.id}`} className={classes.cardButton} style={{ display: 'block', height: '100%' }} aria-label={tpl.name}>
      <Card withBorder radius="lg" padding="md" h="100%" className={classes.card}>
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
          <div style={{ minWidth: 0 }}>
            <Text fw={600} style={{ overflowWrap: 'anywhere' }}>
              {tpl.name}
            </Text>
            <Text size="xs" c="dimmed">
              {areaLabel(t, tpl.area)} · v{tpl.currentVersion}
            </Text>
          </div>
          {tpl.failed ? (
            <Badge color="danger" variant="light" size="sm" style={{ flexShrink: 0 }}>
              {t('webPlatform.card.failed', { n: tpl.failed })}
            </Badge>
          ) : null}
        </Group>
        {tpl.description ? (
          <Text size="sm" mt={6} c="dimmed" style={{ overflowWrap: 'anywhere' }}>
            {tpl.description}
          </Text>
        ) : null}
        <Group gap={6} mt="sm" wrap="wrap">
          <Badge variant="light" color="neutral" size="sm">
            {plural(t, 'webPlatform.card.tenants', tpl.tenants)}
          </Badge>
          <Badge variant="light" color="primary" size="sm">
            {t('webPlatform.card.linked', { n: tpl.linked })}
          </Badge>
          {tpl.behind ? (
            <Badge variant="light" color="warning" size="sm">
              {t('webPlatform.card.behind', { n: tpl.behind })}
            </Badge>
          ) : null}
        </Group>
      </Card>
    </UnstyledButton>
  );
}

export function TemplatesTab() {
  const { t } = useT();
  const [area, setArea] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const areasQ = useQuery({ queryKey: PC_KEYS.areas, queryFn: () => platformControlApi.areas(), staleTime: 10 * 60_000 });
  const listQ = useQuery({ queryKey: PC_KEYS.templates(area ?? undefined), queryFn: () => platformControlApi.templates(area ?? undefined) });
  const areas = useMemo(() => areasQ.data?.areas ?? [], [areasQ.data]);
  const areaOptions = useMemo(
    () =>
      AREA_GROUPS.map((g) => ({
        group: groupLabel(t, g),
        items: areas.filter((a) => a.group === g).map((a) => ({ value: a.key, label: areaLabel(t, a.key) })),
      })).filter((g) => g.items.length),
    [areas, t],
  );
  const templates = listQ.data?.templates ?? [];

  // N = new template, / = filter by area (not while a drawer or dialog is open).
  useHotkeys(
    [
      ['n', () => !openId && !creating && setCreating(true)],
      ['/', () => !openId && !creating && filterRef.current?.focus()],
    ],
    // default: ignored while typing in inputs and text areas
  );

  return (
    <Stack gap="md" data-testid="platform-templates">
      <Group justify="space-between" wrap="wrap" gap="sm">
        <Select
          ref={filterRef}
          placeholder={t('webPlatform.templates.allAreas')}
          data={areaOptions}
          value={area}
          onChange={setArea}
          clearable
          searchable
          w={{ base: '100%', sm: 320 }}
          rightSectionPointerEvents="none"
          aria-label={t('webPlatform.templates.allAreas')}
          data-testid="templates-area-filter"
        />
        <Button leftSection={<IconPlus size={16} />} rightSection={<Shortcut keys={['N']} />} onClick={() => setCreating(true)} data-testid="template-new">
          {t('webPlatform.templates.new')}
        </Button>
      </Group>
      <Text size="sm" c="dimmed">
        {plural(t, 'webPlatform.templates.help', areas.length)}
      </Text>
      {listQ.isError ? (
        <ErrorState onRetry={() => void listQ.refetch()} />
      ) : listQ.isLoading ? (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          <LoadingRows rows={1} height={124} />
          <LoadingRows rows={1} height={124} />
          <LoadingRows rows={1} height={124} />
        </SimpleGrid>
      ) : !templates.length ? (
        <StateBlock
          testId="templates-empty"
          tone="primary"
          icon={<IconTemplate size={22} />}
          title={area ? t('webPlatform.templates.emptyArea', { area: areaLabel(t, area) }) : t('webPlatform.templates.emptyTitle')}
          text={t('webPlatform.templates.empty')}
          action={
            <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setCreating(true)}>
              {t('webPlatform.templates.new')}
            </Button>
          }
        />
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          {templates.map((tpl) => (
            <TemplateCard key={tpl.id} tpl={tpl} onOpen={() => setOpenId(tpl.id)} />
          ))}
        </SimpleGrid>
      )}
      <TemplateEditor opened={creating} onClose={() => setCreating(false)} areas={areas} initial={area ? { area, name: '', payload: {} } : undefined} onSaved={setOpenId} />
      <TemplateDrawer id={openId} areas={areas} onClose={() => setOpenId(null)} />
    </Stack>
  );
}
