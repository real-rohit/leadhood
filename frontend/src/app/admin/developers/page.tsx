'use client';

/**
 * System Console → Developers (platform owner / CTO only). Who can reach Leadhood prod (SSH keys
 * synced to the host every minute, Coolify, dev tokens, passkeys), Freeze / Unfreeze / Delete for
 * any user in any workspace, and the audit log of every change. Every change asks for the CTO's
 * passkey. Desktop first: wide dense tables; still usable on a phone (tables scroll sideways).
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Menu,
  Modal,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconChevronDown,
  IconExternalLink,
  IconFingerprint,
  IconKey,
  IconSearch,
  IconSnowflake,
  IconTrash,
  IconUserCheck,
  IconUserOff,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import {
  developersService,
  passkeysService,
  type CoolifyStatus,
  type DeveloperRow,
  type PlatformUserRow,
  type PasskeyProof,
} from '@/services/dev-access.service';
import { addPasskey, ctoPasskeyProof, passkeyCancelled, passkeysSupported } from '@/utils/passkey';

const KEY = ['platform-owner', 'developers'];
const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

const COOLIFY_LABEL = {
  none: 'webDevAccess.admin.coolify.none',
  requested: 'webDevAccess.admin.coolify.requested',
  invited: 'webDevAccess.admin.coolify.invited',
  active: 'webDevAccess.admin.coolify.active',
  remove_pending: 'webDevAccess.admin.coolify.remove_pending',
  removed: 'webDevAccess.admin.coolify.removed',
} as const satisfies Record<CoolifyStatus, AppKey>;
const COOLIFY_COLOR: Record<CoolifyStatus, string> = {
  none: 'gray',
  requested: 'caution',
  invited: 'info',
  active: 'success',
  remove_pending: 'danger',
  removed: 'gray',
};
const STATUS_LABEL = {
  active: 'webDevAccess.cto.status.active',
  frozen: 'webDevAccess.cto.status.frozen',
  deleted: 'webDevAccess.cto.status.deleted',
} as const satisfies Record<PlatformUserRow['status'], AppKey>;
const STATUS_COLOR: Record<PlatformUserRow['status'], string> = { active: 'success', frozen: 'info', deleted: 'danger' };

type Pending =
  | { kind: 'freeze' | 'delete'; user: { id: string; name: string } }
  | null;

/** Runs a change after the CTO's passkey answers; shows the result or the error. */
function useCtoAction() {
  const { t } = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (fn: (p: PasskeyProof) => Promise<{ next?: string | null } & Record<string, unknown>>) => fn(await ctoPasskeyProof()),
    onSuccess: (r) => {
      notifications.show({
        color: 'success',
        autoClose: r?.next ? false : 5000,
        message: [t('webDevAccess.cto.done'), typeof r?.next === 'string' ? r.next : ''].filter(Boolean).join(' '),
      });
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) =>
      notifications.show({
        color: passkeyCancelled(e) ? 'gray' : 'danger',
        message: passkeyCancelled(e) ? t('webDevAccess.passkeys.cancelled') : errMsg(e),
      }),
  });
}

function DevelopersTab() {
  const { t } = useT();
  const [showAll, setShowAll] = useState(false);
  const list = useQuery({ queryKey: [...KEY, 'list'], queryFn: developersService.list });
  const act = useCtoAction();
  if (list.isLoading) return <Center py="xl"><Loader /></Center>;
  if (list.error) return <Alert color="danger">{errMsg(list.error)}</Alert>;
  const data = list.data!;
  const rows = data.developers.filter((d) => showAll || d.isDeveloper || d.removedAt || d.sshKeys.length);
  const ask = (text: string, fn: (p: PasskeyProof) => Promise<any>) => {
    if (window.confirm(text)) act.mutate(fn);
  };

  return (
    <Stack>
      {!data.ventaiqOrganizationId ? <Alert color="danger">{t('webDevAccess.admin.noOrg')}</Alert> : null}
      {!data.hostSyncConfigured ? <Alert color="caution">{t('webDevAccess.admin.hostSyncOff')}</Alert> : null}
      <Alert color="info">
        <Stack gap={4}>
          <Text size="sm">{t('webDevAccess.admin.coolifyManual')}</Text>
          <Anchor href={data.coolifyMembersUrl} target="_blank" rel="noreferrer" size="sm">
            {t('webDevAccess.admin.openCoolify')} <IconExternalLink size={12} />
          </Anchor>
          {data.coolifyApi.error ? <Text size="xs" c="danger">{t('webDevAccess.admin.coolifyApiError', { error: data.coolifyApi.error })}</Text> : null}
          <Text size="xs" c="dimmed">{t('webDevAccess.admin.setupHelp')}</Text>
        </Stack>
      </Alert>
      <Switch label={t('webDevAccess.admin.showAll')} checked={showAll} onChange={(e) => setShowAll(e.currentTarget.checked)} />
      {!rows.length ? (
        <Text c="dimmed">{t('webDevAccess.admin.empty')}</Text>
      ) : (
        <Card withBorder padding={0}>
          <Table.ScrollContainer minWidth={1100}>
            <Table verticalSpacing="sm" striped highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webDevAccess.admin.col.person')}</Table.Th>
                  <Table.Th>{t('webDevAccess.admin.col.passkeys')}</Table.Th>
                  <Table.Th>{t('webDevAccess.admin.col.ssh')}</Table.Th>
                  <Table.Th>{t('webDevAccess.admin.col.coolify')}</Table.Th>
                  <Table.Th>{t('webDevAccess.admin.col.actions')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((d: DeveloperRow) => (
                  <Table.Tr key={d.userId}>
                    <Table.Td>
                      <Group gap={6}>
                        <Text fw={600} size="sm">{d.name}</Text>
                        {d.isDeveloper ? <Badge size="sm" color="success">{t('webDevAccess.admin.developer')}</Badge> : null}
                        {d.blocked ? <Badge size="sm" color="danger">{t('webDevAccess.admin.blocked')}</Badge> : null}
                      </Group>
                      <Text size="xs" c="dimmed">{d.email}{d.role ? ` · ${d.role}` : ''}</Text>
                      {!d.member ? <Text size="xs" c="danger">{t('webDevAccess.admin.notMember')}</Text> : null}
                      {!d.isDeveloper && d.removedAt ? <Text size="xs" c="dimmed">{t('webDevAccess.admin.removedOn', { date: fmt(d.removedAt) })}</Text> : null}
                      {d.isDeveloper ? <Text size="xs" c="dimmed">{t('webDevAccess.admin.tokens', { n: d.activeDevTokens, m: d.mcpConnections })}</Text> : null}
                    </Table.Td>
                    <Table.Td>
                      {d.passkeys.length
                        ? d.passkeys.map((p) => <Text key={p.id} size="xs">{p.name} · {p.rpId}</Text>)
                        : <Text size="xs" c="dimmed">{t('webDevAccess.admin.none')}</Text>}
                    </Table.Td>
                    <Table.Td>
                      {d.sshKeys.length ? (
                        <Stack gap={4}>
                          {d.sshKeys.map((k) => (
                            <Group key={k.id} gap={4} wrap="nowrap">
                              <IconKey size={14} />
                              <div>
                                <Text size="xs" ff="monospace">{k.fingerprint}</Text>
                                <Text size="xs" c="dimmed">
                                  {fmt(k.createdAt)} · {k.lastSeenByHostAt ? t('webDevAccess.admin.seen', { date: fmt(k.lastSeenByHostAt) }) : t('webDevAccess.admin.notSeen')}
                                </Text>
                              </div>
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                color="danger"
                                title={t('webDevAccess.admin.removeKey')}
                                onClick={() => ask(t('webDevAccess.admin.removeKeyConfirm', { fp: k.fingerprint }), (p) => developersService.removeSshKey(k.id, p))}
                              >
                                <IconTrash size={14} />
                              </Button>
                            </Group>
                          ))}
                        </Stack>
                      ) : (
                        <Text size="xs" c="dimmed">{t('webDevAccess.admin.none')}</Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Stack gap={4}>
                        <Badge size="sm" variant="light" color={COOLIFY_COLOR[d.coolify.status]}>{t(COOLIFY_LABEL[d.coolify.status])}</Badge>
                        {d.coolify.inCoolifyTeam !== null ? (
                          <Text size="xs" c="dimmed">{d.coolify.inCoolifyTeam ? t('webDevAccess.admin.coolify.inTeam') : t('webDevAccess.admin.coolify.notInTeam')}</Text>
                        ) : null}
                        {d.isDeveloper || d.coolify.status === 'remove_pending' ? (
                          <Menu position="bottom-start">
                            <Menu.Target>
                              <Button size="compact-xs" variant="default" rightSection={<IconChevronDown size={12} />}>{t('webDevAccess.admin.col.coolify')}</Button>
                            </Menu.Target>
                            <Menu.Dropdown>
                              <Menu.Item onClick={() => act.mutate((p) => developersService.setCoolify(d.userId, 'invited', p))}>{t('webDevAccess.admin.coolify.markInvited')}</Menu.Item>
                              <Menu.Item onClick={() => act.mutate((p) => developersService.setCoolify(d.userId, 'active', p))}>{t('webDevAccess.admin.coolify.markActive')}</Menu.Item>
                              <Menu.Item color="danger" onClick={() => act.mutate((p) => developersService.setCoolify(d.userId, 'removed', p))}>{t('webDevAccess.admin.coolify.markRemoved')}</Menu.Item>
                            </Menu.Dropdown>
                          </Menu>
                        ) : null}
                      </Stack>
                    </Table.Td>
                    <Table.Td>
                      <Stack gap={6} align="flex-start">
                        {!d.isDeveloper && d.member ? (
                          <Button size="xs" variant="light" leftSection={<IconUserCheck size={14} />} loading={act.isPending}
                            onClick={() => ask(t('webDevAccess.admin.markConfirm', { name: d.name }), (p) => developersService.mark(d.userId, p))}>
                            {t('webDevAccess.admin.mark')}
                          </Button>
                        ) : null}
                        {d.isDeveloper || d.sshKeys.length || d.activeDevTokens ? (
                          <Button size="xs" color="danger" leftSection={<IconUserOff size={14} />} loading={act.isPending}
                            onClick={() => ask(t('webDevAccess.admin.removeAllConfirm', { name: d.name }), (p) => developersService.removeAll(d.userId, p))}>
                            {t('webDevAccess.admin.removeAll')}
                          </Button>
                        ) : null}
                      </Stack>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
    </Stack>
  );
}

function UsersTab() {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [pending, setPending] = useState<Pending>(null);
  const [reason, setReason] = useState('');
  const users = useQuery({ queryKey: [...KEY, 'users', search, status], queryFn: () => developersService.users(search, status) });
  const act = useCtoAction();

  const run = () => {
    if (!pending) return;
    const { kind, user } = pending;
    act.mutate((p) => (kind === 'freeze' ? developersService.freeze(user.id, reason, p) : developersService.remove(user.id, reason, p)), {
      onSuccess: () => {
        setPending(null);
        setReason('');
      },
    });
  };

  return (
    <Stack>
      <Group align="flex-end" wrap="wrap">
        <TextInput
          style={{ flex: 1, minWidth: 240 }}
          leftSection={<IconSearch size={16} />}
          placeholder={t('webDevAccess.cto.search')}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') setSearch(q.trim()); }}
        />
        <Button variant="default" onClick={() => setSearch(q.trim())}>{t('webDevAccess.cto.searchBtn')}</Button>
        <SegmentedControl
          value={status}
          onChange={setStatus}
          data={[
            { value: 'all', label: t('webDevAccess.cto.filter.all') },
            { value: 'active', label: t('webDevAccess.cto.status.active') },
            { value: 'frozen', label: t('webDevAccess.cto.status.frozen') },
            { value: 'deleted', label: t('webDevAccess.cto.status.deleted') },
          ]}
        />
      </Group>
      <Text size="xs" c="dimmed">{t('webDevAccess.cto.usersHelp')}</Text>
      {users.isLoading ? <Center py="xl"><Loader /></Center> : null}
      {users.error ? <Alert color="danger">{errMsg(users.error)}</Alert> : null}
      {users.data ? (
        <Card withBorder padding={0}>
          <Table.ScrollContainer minWidth={1200}>
            <Table verticalSpacing="xs" striped highlightOnHover stickyHeader>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webDevAccess.admin.col.person')}</Table.Th>
                  <Table.Th>{t('webDevAccess.cto.col.status')}</Table.Th>
                  <Table.Th>{t('webDevAccess.cto.col.workspaces')}</Table.Th>
                  <Table.Th>{t('webDevAccess.cto.col.access')}</Table.Th>
                  <Table.Th>{t('webDevAccess.admin.col.coolify')}</Table.Th>
                  <Table.Th>{t('webDevAccess.cto.col.lastSignIn')}</Table.Th>
                  <Table.Th>{t('webDevAccess.admin.col.actions')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {users.data.users.map((u) => (
                  <Table.Tr key={u.id}>
                    <Table.Td>
                      <Group gap={6}>
                        <Text fw={600} size="sm">{u.name}</Text>
                        {u.isPlatformOwner ? <Badge size="xs" color="cyan">{t('webDevAccess.cto.owner')}</Badge> : null}
                        {u.isSuperAdmin ? <Badge size="xs" variant="light">{t('webDevAccess.cto.superAdmin')}</Badge> : null}
                        {u.isDeveloper ? <Badge size="xs" color="success">{t('webDevAccess.admin.developer')}</Badge> : null}
                      </Group>
                      <Text size="xs" c="dimmed">{u.email}{u.phone ? ` · ${u.phone}` : ''}</Text>
                    </Table.Td>
                    <Table.Td><Badge size="sm" variant="light" color={STATUS_COLOR[u.status]}>{t(STATUS_LABEL[u.status])}</Badge></Table.Td>
                    <Table.Td>
                      {u.orgs.length
                        ? u.orgs.slice(0, 4).map((o, i) => <Text key={i} size="xs">{o.name} · {o.role}{o.blocked ? ` (${t('webDevAccess.admin.blocked')})` : ''}</Text>)
                        : <Text size="xs" c="dimmed">{t('webDevAccess.admin.none')}</Text>}
                      {u.orgs.length > 4 ? <Text size="xs" c="dimmed">+{u.orgs.length - 4}</Text> : null}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{t('webDevAccess.cto.accessLine', { passkeys: u.passkeys, ssh: u.sshKeys, tokens: u.devTokens })}</Text>
                    </Table.Td>
                    <Table.Td><Badge size="xs" variant="light" color={COOLIFY_COLOR[u.coolifyStatus]}>{t(COOLIFY_LABEL[u.coolifyStatus])}</Badge></Table.Td>
                    <Table.Td><Text size="xs">{fmt(u.lastSignInAt)}</Text></Table.Td>
                    <Table.Td>
                      {u.isPlatformOwner || u.status === 'deleted' ? null : (
                        <Group gap={6} wrap="nowrap">
                          {u.status === 'frozen' ? (
                            <Button size="compact-xs" variant="light" loading={act.isPending}
                              onClick={() => { if (window.confirm(t('webDevAccess.cto.unfreezeConfirm', { name: u.name }))) act.mutate((p) => developersService.unfreeze(u.id, p)); }}>
                              {t('webDevAccess.cto.unfreeze')}
                            </Button>
                          ) : (
                            <Button size="compact-xs" variant="light" color="info" leftSection={<IconSnowflake size={12} />}
                              onClick={() => setPending({ kind: 'freeze', user: u })}>
                              {t('webDevAccess.cto.freeze')}
                            </Button>
                          )}
                          <Button size="compact-xs" variant="light" color="danger" leftSection={<IconTrash size={12} />}
                            onClick={() => setPending({ kind: 'delete', user: u })}>
                            {t('webDevAccess.cto.delete')}
                          </Button>
                        </Group>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      ) : null}
      <Modal
        opened={!!pending}
        onClose={() => setPending(null)}
        title={pending ? t(pending.kind === 'freeze' ? 'webDevAccess.cto.freeze' : 'webDevAccess.cto.delete') : ''}
      >
        {pending ? (
          <Stack>
            <Text size="sm">
              {t(pending.kind === 'freeze' ? 'webDevAccess.cto.freezeConfirm' : 'webDevAccess.cto.deleteConfirm', { name: pending.user.name })}
            </Text>
            <Textarea label={t('webDevAccess.cto.reason')} autosize minRows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPending(null)}>{t('webDevAccess.cancel')}</Button>
              <Button color={pending.kind === 'delete' ? 'danger' : 'info'} leftSection={<IconFingerprint size={16} />} loading={act.isPending} onClick={run}>
                {t('webDevAccess.cto.confirmPasskey')}
              </Button>
            </Group>
          </Stack>
        ) : null}
      </Modal>
    </Stack>
  );
}

const AUDIT_ACTIONS = [
  'developer_marked',
  'access_removed',
  'ssh_key_added',
  'ssh_key_removed',
  'coolify_status',
  'coolify_requested',
  'device_approved',
  'user_frozen',
  'user_unfrozen',
  'user_deleted',
];

function AuditTab() {
  const { t } = useT();
  const [action, setAction] = useState<string | null>(null);
  const log = useQuery({ queryKey: [...KEY, 'audit', action], queryFn: () => developersService.audit(action ?? undefined) });
  const options = useMemo(() => AUDIT_ACTIONS.map((a) => ({ value: a, label: a.replace(/_/g, ' ') })), []);
  return (
    <Stack>
      <Select w={280} clearable placeholder={t('webDevAccess.cto.filter.action')} data={options} value={action} onChange={setAction} />
      {log.isLoading ? <Center py="xl"><Loader /></Center> : null}
      {log.error ? <Alert color="danger">{errMsg(log.error)}</Alert> : null}
      {log.data ? (
        log.data.entries.length ? (
          <Card withBorder padding={0}>
            <Table.ScrollContainer minWidth={1000}>
              <Table verticalSpacing="xs" striped stickyHeader>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webDevAccess.cto.col.when')}</Table.Th>
                    <Table.Th>{t('webDevAccess.cto.col.action')}</Table.Th>
                    <Table.Th>{t('webDevAccess.cto.col.by')}</Table.Th>
                    <Table.Th>{t('webDevAccess.cto.col.who')}</Table.Th>
                    <Table.Th>{t('webDevAccess.cto.col.details')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {log.data.entries.map((e) => (
                    <Table.Tr key={e.id}>
                      <Table.Td><Text size="xs">{fmt(e.at)}</Text></Table.Td>
                      <Table.Td><Badge size="sm" variant="light">{e.action.replace(/_/g, ' ')}</Badge></Table.Td>
                      <Table.Td><Text size="xs">{e.actor ?? '—'}</Text></Table.Td>
                      <Table.Td><Text size="xs">{e.target ?? '—'}{e.targetEmail ? ` · ${e.targetEmail}` : ''}</Text></Table.Td>
                      <Table.Td><Text size="xs" ff="monospace" style={{ wordBreak: 'break-all' }}>{JSON.stringify(e.details)}</Text></Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        ) : (
          <Text c="dimmed">{t('webDevAccess.cto.auditEmpty')}</Text>
        )
      ) : null}
    </Stack>
  );
}

/** The CTO's own passkeys (made on this domain); every change above asks for one. */
function MyPasskeysTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['passkeys'], queryFn: passkeysService.list });
  const add = useMutation({
    mutationFn: () => addPasskey('CTO'),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webDevAccess.passkeys.added') });
      qc.invalidateQueries({ queryKey: ['passkeys'] });
    },
    onError: (e) => notifications.show({ color: passkeyCancelled(e) ? 'gray' : 'danger', message: passkeyCancelled(e) ? t('webDevAccess.passkeys.cancelled') : errMsg(e) }),
  });
  return (
    <Stack maw={720}>
      <Text size="sm" c="dimmed">{t('webDevAccess.cto.passkeysHelp')}</Text>
      <Button w="fit-content" leftSection={<IconFingerprint size={18} />} disabled={!passkeysSupported()} loading={add.isPending} onClick={() => add.mutate()}>
        {t('webDevAccess.passkeys.add')}
      </Button>
      {list.data?.length ? (
        list.data.map((p) => (
          <Card key={p.id} withBorder padding="sm">
            <Text fw={600} size="sm">{p.name} · {p.rpId}</Text>
            <Text size="xs" c="dimmed">
              {t('webDevAccess.passkeys.created', { date: fmt(p.createdAt) })} ·{' '}
              {p.lastUsedAt ? t('webDevAccess.passkeys.lastUsed', { date: fmt(p.lastUsedAt) }) : t('webDevAccess.passkeys.never')}
            </Text>
          </Card>
        ))
      ) : list.isLoading ? <Loader size="sm" /> : <Alert color="caution">{t('webDevAccess.cto.noPasskey')}</Alert>}
    </Stack>
  );
}

export default function DevelopersConsolePage() {
  const { t } = useT();
  // Guarded server side (platform owner only); a refusal here means this account is not the CTO.
  const access = useQuery({ queryKey: [...KEY, 'list'], queryFn: developersService.list, retry: false });
  if (access.isLoading) return <Center py="xl"><Loader /></Center>;
  if (access.error) return <Alert color="danger" m="md">{t('webDevAccess.cto.noAccess')}</Alert>;
  return (
    <Stack p="md">
      <div>
        <Title order={2}>{t('webDevAccess.admin.title')}</Title>
        <Text c="dimmed" size="sm">{t('webDevAccess.cto.subtitle')}</Text>
      </div>
      <Tabs defaultValue="developers" keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="developers">{t('webDevAccess.cto.tab.developers')}</Tabs.Tab>
          <Tabs.Tab value="users">{t('webDevAccess.cto.tab.users')}</Tabs.Tab>
          <Tabs.Tab value="audit">{t('webDevAccess.cto.tab.audit')}</Tabs.Tab>
          <Tabs.Tab value="passkeys">{t('webDevAccess.cto.tab.passkeys')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="developers" pt="md"><DevelopersTab /></Tabs.Panel>
        <Tabs.Panel value="users" pt="md"><UsersTab /></Tabs.Panel>
        <Tabs.Panel value="audit" pt="md"><AuditTab /></Tabs.Panel>
        <Tabs.Panel value="passkeys" pt="md"><MyPasskeysTab /></Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
