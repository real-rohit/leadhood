'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  CloseButton,
  Group,
  Image,
  MultiSelect,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { TimePicker } from '@mantine/dates';
import '@mantine/dates/styles.css';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAlertTriangle, IconBrandWhatsapp, IconCheck, IconPlayerPlayFilled, IconPlus, IconRefresh } from '@tabler/icons-react';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { MarketingMaterialsService } from '@/services/marketing-materials.service';
import { getSocket } from '@/utils/socket';

/** "19:27" → "7:27 PM" (plans keep 24-hour "HH:mm"; people read 12-hour). */
function to12h(hm: string): string {
  const [h, m] = hm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return hm;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

type Plan = {
  id: string | null;
  enabled: boolean;
  times: string[];
  days: number[];
  timezone: string | null;
  materialTags: string[];
  mediaTypes: Array<'image' | 'video'>;
  captionMode: 'none' | 'name' | 'description';
  prioritizeHeygen: boolean;
  alsoInstagramStory: boolean;
  alsoFacebookStory: boolean;
  alsoReels: boolean;
  autoNewStock: boolean;
  newStockCategoryIds: string[];
  newStockCaption: string | null;
};

type SocialAccount = {
  channel: 'instagram' | 'facebook';
  instanceId: string;
  name: string;
  connected: boolean;
  /** Meta refused the last post for a missing permission; nothing goes there until reconnected. */
  blockedReason?: string | null;
};

type NumberRow = {
  id: string;
  name: string;
  phoneNumber: string | null;
  status: string;
  purpose?: 'full' | 'status_only';
  plan: Plan;
  last7Days: { posted: number; failed: number; replies: number };
  /** Read-only: the next status and how many library items the plan rotates through. */
  preview?: {
    contentCount: number;
    nextAt: string | null;
    nextMaterial: { id: string; name: string; mediaType: 'image' | 'video'; url: string | null; caption: string | null } | null;
  } | null;
};

type Category = { id: string; name: string };

type Overview = {
  orgTimezone: string;
  materialTags: string[];
  numbers: NumberRow[];
  socialAccounts?: SocialAccount[];
  categories?: Category[];
};

export type StatusPost = {
  id: string;
  whatsappInstanceId: string;
  source: 'plan' | 'manual';
  materialId: string | null;
  type: 'image' | 'video' | 'text' | null;
  text: string | null;
  scheduledAt: string;
  status: 'scheduled' | 'posting' | 'posted' | 'failed' | 'skipped' | 'cancelled';
  error: string | null;
  replyCount: number;
  /** A status to every contact goes out 1,000 people at a time. */
  audienceTotal: number | null;
  audienceSent: number | null;
  materialName: string | null;
  materialType?: 'image' | 'video' | 'text' | null;
  materialUrl?: string | null;
  numberName: string | null;
  numberPurpose?: 'full' | 'status_only' | null;
};

type StatusReply = {
  id: string;
  customerPhone: string;
  customerName: string | null;
  content: string | null;
  conversationId: string | null;
  materialName: string | null;
  numberName: string | null;
  createdAt: string;
};

const KEY = ['whatsapp-status'];
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const STATUS_COLOR: Record<StatusPost['status'], string> = {
  scheduled: 'info',
  posting: 'info',
  posted: 'success',
  failed: 'danger',
  skipped: 'neutral',
  cancelled: 'neutral',
};

const errMsg = (e: unknown) => (e as Error)?.message || '';

export function WhatsAppStatusPlanner() {
  const { t } = useT();
  const { data, isLoading } = useQuery({ queryKey: KEY, queryFn: () => api.get<Overview>('whatsapp-status') });
  const { data: materials } = useQuery({
    queryKey: ['marketing-materials'],
    queryFn: () => MarketingMaterialsService.list(),
  });
  const activeMaterials = useMemo(() => (materials || []).filter((m) => m.isActive), [materials]);
  const materialOptions = activeMaterials.map((m) => ({
    value: m.id,
    label: `${m.name} · ${m.mediaType === 'video' ? t('webMore.status.video') : t('webMore.status.photo')}`,
  }));

  if (isLoading) return <Text c="dimmed">{t('webMore.status.loading')}</Text>;
  const numbers = data?.numbers || [];

  return (
    <Stack gap="lg" maw={980}>
      <div>
        <Title order={3}>{t('webMore.status.title')}</Title>
        <Text size="sm" c="dimmed">{t('webMore.status.subtitle')}</Text>
        <Text size="xs" c="dimmed" mt={4}>{t('webMore.status.contactsNote')}</Text>
      </div>
      {numbers.length === 0 && (
        <Card withBorder>
          <Text size="sm">{t('webMore.status.noNumbers')}</Text>
        </Card>
      )}
      {numbers.length > 0 && (
        <>
          <PostsCard upcoming materialOptions={materialOptions} />
          <AddStatusCard numbers={numbers} materialOptions={materialOptions} />
          {numbers.map((n) => (
            <PlanCard
              key={n.id}
              number={n}
              tags={data?.materialTags || []}
              orgTimezone={data?.orgTimezone || ''}
              socialAccounts={data?.socialAccounts || []}
              categories={data?.categories || []}
            />
          ))}
          <PostsCard upcoming={false} materialOptions={materialOptions} />
          <RepliesCard />
        </>
      )}
    </Stack>
  );
}

function PlanCard({
  number: n,
  tags,
  orgTimezone,
  socialAccounts,
  categories,
}: {
  number: NumberRow;
  tags: string[];
  orgTimezone: string;
  socialAccounts: SocialAccount[];
  categories: Category[];
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [plan, setPlan] = useState<Plan>(n.plan);
  const [newTime, setNewTime] = useState('');
  useEffect(() => setPlan(n.plan), [n.plan]);

  const save = useMutation({
    // Only plan fields go to the API (the row id and timestamps are not accepted).
    mutationFn: (p: Plan) =>
      api.put(`whatsapp-status/plans/${n.id}`, {
        enabled: p.enabled,
        times: p.times,
        days: p.days,
        timezone: p.timezone,
        materialTags: p.materialTags,
        mediaTypes: p.mediaTypes,
        captionMode: p.captionMode,
        prioritizeHeygen: p.prioritizeHeygen,
        alsoInstagramStory: p.alsoInstagramStory,
        alsoFacebookStory: p.alsoFacebookStory,
        alsoReels: p.alsoReels,
        autoNewStock: p.autoNewStock,
        newStockCategoryIds: p.newStockCategoryIds ?? [],
        newStockCaption: p.newStockCaption?.trim() || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
      notifications.show({ color: 'success', message: t('webMore.status.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  const addTime = () => {
    // The picker gives "HH:mm:ss"; plans store "HH:mm".
    const hm = newTime.slice(0, 5);
    if (!/^\d{2}:\d{2}$/.test(hm) || plan.times.includes(hm)) return;
    setPlan((p) => ({ ...p, times: [...p.times, hm].sort() }));
    setNewTime('');
  };
  const connected = n.status === 'CONNECTED';
  const igName = socialAccounts
    .filter((a) => a.channel === 'instagram' && a.connected)
    .map((a) => a.name)
    .join(', ');
  const fbNames = socialAccounts
    .filter((a) => a.channel === 'facebook' && a.connected)
    .map((a) => a.name)
    .join(', ');

  return (
    <Card withBorder>
      <Group justify="space-between" align="flex-start">
        <div>
          <Group gap="xs">
            <Title order={4}>{n.name}</Title>
            <Badge variant="light" color={connected ? 'success' : 'warning'}>
              {connected ? t('webMore.status.connected') : t('webMore.status.notConnected')}
            </Badge>
            {n.purpose === 'status_only' && (
              <Badge variant="light" color="info">{t('webMore.whatsapp.statusOnlyBadge')}</Badge>
            )}
          </Group>
          {n.phoneNumber && <Text size="sm" c="dimmed">{n.phoneNumber}</Text>}
          <Text size="xs" c="dimmed" mt={4}>
            {n.purpose === 'status_only'
              ? t('webMore.status.last7NoReplies', { posted: n.last7Days.posted, failed: n.last7Days.failed })
              : t('webMore.status.last7', { posted: n.last7Days.posted, failed: n.last7Days.failed, replies: n.last7Days.replies })}
          </Text>
        </div>
        <Switch
          label={t('webMore.status.planOn')}
          checked={plan.enabled}
          disabled={save.isPending}
          onChange={(e) => {
            const enabled = e.currentTarget.checked;
            const prev = plan.enabled;
            setPlan((p) => ({ ...p, enabled }));
            // Put the switch back if the server refused (e.g. no times or days yet).
            save.mutate({ ...plan, enabled }, { onError: () => setPlan((p) => ({ ...p, enabled: prev })) });
          }}
        />
      </Group>

      {/* Setup at a glance + what goes out next (read-only preview). */}
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mt="md">
        <Card withBorder radius="sm" p="sm">
          <Text size="sm" fw={600} mb={6}>{t('webMore.status.setup.title')}</Text>
          <Stack gap={4}>
            {[
              { ok: connected, text: connected ? t('webMore.status.setup.connected') : t('webMore.status.setup.notConnected') },
              { ok: plan.times.length > 0 && plan.days.length > 0, text: t('webMore.status.setup.times', { n: plan.times.length, days: plan.days.length }) },
              {
                ok: (n.preview?.contentCount ?? 0) > 0,
                text: n.preview
                  ? t('webMore.status.setup.content', { n: n.preview.contentCount })
                  : t('webMore.status.setup.contentUnsaved'),
              },
              { ok: plan.enabled, text: plan.enabled ? t('webMore.status.setup.on') : t('webMore.status.setup.off') },
            ].map((row, i) => (
              <Group key={i} gap={6} wrap="nowrap" align="flex-start">
                <ThemeIcon size={18} radius="xl" variant="light" color={row.ok ? 'success' : 'warning'}>
                  {row.ok ? <IconCheck size={12} /> : <IconAlertTriangle size={12} />}
                </ThemeIcon>
                <Text size="sm">{row.text}</Text>
              </Group>
            ))}
          </Stack>
        </Card>
        <Card withBorder radius="sm" p="sm">
          <Text size="sm" fw={600} mb={6}>{t('webMore.status.next.title')}</Text>
          {n.preview?.nextMaterial ? (
            <Group gap="sm" wrap="nowrap" align="flex-start">
              {n.preview.nextMaterial.url && n.preview.nextMaterial.mediaType === 'video' ? (
                <video src={resolvePublicMediaUrl(n.preview.nextMaterial.url)} muted playsInline preload="metadata" style={{ width: 72, height: 96, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }} />
              ) : n.preview.nextMaterial.url ? (
                <Image src={resolvePublicMediaUrl(n.preview.nextMaterial.url)} w={72} h={96} radius="sm" fit="cover" alt="" style={{ flexShrink: 0 }} />
              ) : null}
              <Stack gap={2} style={{ minWidth: 0 }}>
                {n.preview.nextAt && (
                  <Text size="xs" c="dimmed">
                    {new Date(n.preview.nextAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })}
                  </Text>
                )}
                <Text size="sm" fw={500} lineClamp={1}>{n.preview.nextMaterial.name}</Text>
                <Text size="xs" c="dimmed" lineClamp={3}>
                  {n.preview.nextMaterial.caption || t('webMore.status.next.noCaption')}
                </Text>
              </Stack>
            </Group>
          ) : (
            <Text size="sm" c="dimmed">
              {!n.preview ? t('webMore.status.next.saveFirst') : plan.enabled ? t('webMore.status.next.nothing') : t('webMore.status.next.planOff')}
            </Text>
          )}
        </Card>
      </SimpleGrid>

      <Stack gap="sm" mt="md">
        <div>
          <Text size="sm" fw={500}>{t('webMore.status.times', { count: plan.times.length })}</Text>
          <Text size="xs" c="dimmed">{t('webMore.status.timesHelp', { zone: plan.timezone || orgTimezone })}</Text>
          <Group gap={6} mt={6}>
            {plan.times.map((time) => (
              <Badge
                key={time}
                variant="light"
                size="lg"
                rightSection={
                  <CloseButton
                    size="xs"
                    aria-label={t('webMore.status.removeTime')}
                    onClick={() => setPlan((p) => ({ ...p, times: p.times.filter((x) => x !== time) }))}
                  />
                }
              >
                {to12h(time)}
              </Badge>
            ))}
            <TimePicker
              size="xs"
              w={130}
              format="12h"
              withDropdown
              value={newTime}
              onChange={setNewTime}
              aria-label={t('webMore.status.addTime')}
            />
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={addTime}>
              {t('webMore.status.addTime')}
            </Button>
          </Group>
        </div>

        <div>
          <Text size="sm" fw={500}>{t('webMore.status.days')}</Text>
          <Chip.Group
            multiple
            value={plan.days.map(String)}
            onChange={(v) => setPlan((p) => ({ ...p, days: v.map(Number).sort() }))}
          >
            <Group gap={6} mt={6}>
              {DAY_KEYS.map((d, i) => (
                <Chip key={d} value={String(i)} size="xs">
                  {t(`webMore.status.day.${d}` as any)}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
        </div>

        <MultiSelect
          label={t('webMore.status.tags')}
          description={t('webMore.status.tagsHelp')}
          placeholder={plan.materialTags.length ? undefined : t('webMore.status.allMaterials')}
          data={tags}
          value={plan.materialTags}
          onChange={(v) => setPlan((p) => ({ ...p, materialTags: v }))}
          searchable
          clearable
        />

        <Group gap="xl" align="flex-end">
          <Checkbox.Group
            label={t('webMore.status.mediaTypes')}
            value={plan.mediaTypes}
            onChange={(v) => setPlan((p) => ({ ...p, mediaTypes: v as Array<'image' | 'video'> }))}
          >
            <Group gap="md" mt={6}>
              <Checkbox value="image" label={t('webMore.status.photos')} />
              <Checkbox value="video" label={t('webMore.status.videos')} />
            </Group>
          </Checkbox.Group>
          <Select
            label={t('webMore.status.caption')}
            w={220}
            allowDeselect={false}
            value={plan.captionMode}
            onChange={(v) => v && setPlan((p) => ({ ...p, captionMode: v as Plan['captionMode'] }))}
            data={[
              { value: 'description', label: t('webMore.status.captionDescription') },
              { value: 'name', label: t('webMore.status.captionName') },
              { value: 'none', label: t('webMore.status.captionNone') },
            ]}
          />
        </Group>

        <Switch
          label={t('webMore.status.heygenFirst')}
          description={t('webMore.status.heygenFirstHelp')}
          checked={plan.prioritizeHeygen !== false}
          onChange={(e) => {
            const prioritizeHeygen = e.currentTarget.checked;
            setPlan((p) => ({ ...p, prioritizeHeygen }));
          }}
        />

        <div>
          <Switch
            label={t('webMore.status.newStockFirst')}
            description={t('webMore.status.newStockFirstHelp')}
            checked={!!plan.autoNewStock}
            onChange={(e) => {
              const autoNewStock = e.currentTarget.checked;
              setPlan((p) => ({ ...p, autoNewStock }));
            }}
          />
          {plan.autoNewStock && (
            <Stack gap="xs" mt="xs" pl={54}>
              <MultiSelect
                label={t('webMore.status.newStockCategories')}
                placeholder={plan.newStockCategoryIds?.length ? undefined : t('webMore.status.newStockAllCategories')}
                data={categories.map((c) => ({ value: c.id, label: c.name }))}
                value={plan.newStockCategoryIds ?? []}
                onChange={(v) => setPlan((p) => ({ ...p, newStockCategoryIds: v }))}
                searchable
                clearable
              />
              <TextInput
                label={t('webMore.status.newStockCaption')}
                description={t('webMore.status.newStockCaptionHelp')}
                placeholder={t('webMore.status.newStockCaptionPlaceholder')}
                maxLength={255}
                value={plan.newStockCaption ?? ''}
                onChange={(e) => {
                  const newStockCaption = e.currentTarget.value;
                  setPlan((p) => ({ ...p, newStockCaption }));
                }}
              />
            </Stack>
          )}
        </div>

        <div>
          <Text size="sm" fw={500}>{t('webMore.status.alsoTitle')}</Text>
          <Text size="xs" c="dimmed">{t('webMore.status.alsoHelp')}</Text>
          {socialAccounts
            .filter((a) => a.blockedReason)
            .map((a) => (
              <Alert key={a.instanceId} color="danger" mt={8} p="xs" title={t('webMore.status.blockedTitle', { name: a.name })}>
                <Text size="xs">{a.channel === 'facebook' ? t('webMore.status.blockedFbHelp') : t('webMore.status.blockedIgHelp')}</Text>
                <Anchor component={Link} href="/dashboard/settings/connections" size="xs" fw={600}>
                  {t('webMore.status.blockedFix')}
                </Anchor>
              </Alert>
            ))}
          <Stack gap={6} mt={6}>
            <Switch
              label={t('webMore.status.alsoIgStory')}
              description={igName ? igName : t('webMore.status.notLinkedIg')}
              disabled={!igName}
              checked={!!plan.alsoInstagramStory}
              onChange={(e) => {
                const v = e.currentTarget.checked;
                setPlan((p) => ({ ...p, alsoInstagramStory: v }));
              }}
            />
            <Switch
              label={t('webMore.status.alsoFbStory')}
              description={fbNames || t('webMore.status.notLinkedFb')}
              disabled={!fbNames}
              checked={!!plan.alsoFacebookStory}
              onChange={(e) => {
                const v = e.currentTarget.checked;
                setPlan((p) => ({ ...p, alsoFacebookStory: v }));
              }}
            />
            <Switch
              label={t('webMore.status.alsoReels')}
              description={t('webMore.status.alsoReelsHelp')}
              disabled={!igName && !fbNames}
              checked={!!plan.alsoReels}
              onChange={(e) => {
                const v = e.currentTarget.checked;
                setPlan((p) => ({ ...p, alsoReels: v }));
              }}
            />
          </Stack>
        </div>

        <Group justify="flex-end">
          <Button loading={save.isPending} onClick={() => save.mutate(plan)}>
            {t('webMore.status.savePlan')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function AddStatusCard({
  numbers,
  materialOptions,
}: {
  numbers: NumberRow[];
  materialOptions: Array<{ value: string; label: string }>;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [instanceId, setInstanceId] = useState<string | null>(numbers[0]?.id ?? null);
  const [kind, setKind] = useState<'media' | 'text'>('media');
  const [materialId, setMaterialId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [when, setWhen] = useState('');

  const add = useMutation({
    mutationFn: () =>
      api.post('whatsapp-status/posts', {
        whatsappInstanceId: instanceId,
        ...(kind === 'media' ? { materialId } : { type: 'text' }),
        text: text.trim() || null,
        ...(when ? { scheduledAt: new Date(when).toISOString() } : {}),
      }),
    onSuccess: () => {
      setMaterialId(null);
      setText('');
      setWhen('');
      qc.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
      notifications.show({ color: 'success', message: t('webMore.status.added') });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  return (
    <Card withBorder>
      <Title order={4} mb="xs">{t('webMore.status.addTitle')}</Title>
      <Stack gap="sm">
        <Group grow align="flex-end">
          <Select
            label={t('webMore.status.number')}
            data={numbers.map((n) => ({ value: n.id, label: n.name }))}
            value={instanceId}
            onChange={setInstanceId}
            allowDeselect={false}
          />
          <TextInput
            type="datetime-local"
            label={t('webMore.status.when')}
            description={t('webMore.status.whenHelp')}
            value={when}
            onChange={(e) => setWhen(e.currentTarget.value)}
          />
        </Group>
        <SegmentedControl
          value={kind}
          onChange={(v) => setKind(v as 'media' | 'text')}
          data={[
            { value: 'media', label: t('webMore.status.kindMedia') },
            { value: 'text', label: t('webMore.status.kindText') },
          ]}
        />
        {kind === 'media' && (
          <Select
            label={t('webMore.status.material')}
            placeholder={t('webMore.status.pickMaterial')}
            data={materialOptions}
            value={materialId}
            onChange={setMaterialId}
            searchable
          />
        )}
        <Textarea
          label={kind === 'media' ? t('webMore.status.captionOptional') : t('webMore.status.statusText')}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          maxLength={700}
          autosize
          minRows={2}
        />
        <Group justify="flex-end">
          <Button
            loading={add.isPending}
            disabled={!instanceId || (kind === 'media' ? !materialId : !text.trim())}
            onClick={() => add.mutate()}
          >
            {when ? t('webMore.status.schedule') : t('webMore.status.postNow')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function PostsCard({
  upcoming,
  materialOptions,
}: {
  upcoming: boolean;
  materialOptions: Array<{ value: string; label: string }>;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['whatsapp-status-posts', upcoming],
    queryFn: () => api.get<StatusPost[]>(`whatsapp-status/posts?upcoming=${upcoming}&limit=40`),
    refetchInterval: upcoming ? 10_000 : 60_000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onStatus = () => {
      refresh();
    };
    socket.on('social:status:updated', onStatus);
    return () => {
      socket.off('social:status:updated', onStatus);
    };
  }, [qc]);
  const fail = (e: unknown) => notifications.show({ color: 'danger', message: errMsg(e) });
  const pick = useMutation({
    mutationFn: ({ id, materialId }: { id: string; materialId: string | null }) =>
      api.patch(`whatsapp-status/posts/${id}`, { materialId }),
    onSuccess: refresh,
    onError: fail,
  });
  const skip = useMutation({
    mutationFn: (id: string) => api.post(`whatsapp-status/posts/${id}/skip`),
    onSuccess: refresh,
    onError: fail,
  });
  const postNow = useMutation({
    mutationFn: (id: string) => api.post(`whatsapp-status/posts/${id}/post-now`),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'success', message: 'Status is posting now!' });
    },
    onError: fail,
  });

  return (
    <Card withBorder>
      <Group justify="space-between" mb="xs">
        <Group gap="xs">
          <Title order={4}>{upcoming ? 'WhatsApp Status Queue' : t('webMore.status.history')}</Title>
          {upcoming && Boolean(data?.length) && (
            <Badge size="sm" variant="filled" color={data?.some((p) => p.status === 'posting') ? 'green' : 'blue'}>
              {data?.length} {data?.length === 1 ? 'status waiting' : 'statuses waiting'}
            </Badge>
          )}
        </Group>
        {upcoming && (
          <Button size="xs" variant="subtle" leftSection={<IconRefresh size={14} />} onClick={refresh}>
            {t('app.refresh')}
          </Button>
        )}
      </Group>
      {!data?.length ? (
        <Text size="sm" c="dimmed">{upcoming ? t('webMore.status.noneUpcoming') : t('webMore.status.noneHistory')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={640}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webMore.status.colWhen')}</Table.Th>
                <Table.Th>{t('webMore.status.number')}</Table.Th>
                <Table.Th>{t('webMore.status.colContent')}</Table.Th>
                <Table.Th>{upcoming ? '' : t('webMore.status.colResult')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.map((p) => (
                <Table.Tr key={p.id}>
                  <Table.Td>
                    {p.status === 'posting' ? (
                      <Badge size="sm" color="green" variant="filled">
                        Posting now...
                      </Badge>
                    ) : (
                      new Date(p.scheduledAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', hour12: true })
                    )}
                  </Table.Td>
                  <Table.Td>{p.numberName}</Table.Td>
                  <Table.Td>
                    <Group gap="xs" wrap="nowrap" align="center">
                      {p.materialUrl ? (
                        <Image
                          src={resolvePublicMediaUrl(p.materialUrl)}
                          w={44}
                          h={44}
                          radius="sm"
                          fit="cover"
                          alt=""
                          fallbackSrc="https://placehold.co/44x44?text=Media"
                        />
                      ) : (
                        <ThemeIcon size={44} radius="sm" variant="light" color="green">
                          <IconBrandWhatsapp size={20} />
                        </ThemeIcon>
                      )}
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap={6} wrap="nowrap">
                          <Badge size="xs" variant="light" color={p.source === 'plan' ? 'indigo' : 'teal'}>
                            {p.source === 'plan' ? 'Auto Schedule' : 'Custom Post'}
                          </Badge>
                          {p.materialName && (
                            <Text size="xs" fw={600} lineClamp={1}>
                              {p.materialName}
                            </Text>
                          )}
                        </Group>
                        <Text size="xs" c="dimmed" lineClamp={2} mt={2}>
                          {p.text || (p.source === 'plan' ? 'Auto-selected daily media rotation' : '—')}
                        </Text>
                      </Box>
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    {upcoming ? (
                      p.status === 'posting' ? (
                        <Badge size="sm" variant="filled" color="green">
                          Posting now...
                        </Badge>
                      ) : p.status === 'scheduled' ? (
                        <Group gap="xs">
                          <Button
                            size="xs"
                            color="green"
                            leftSection={<IconPlayerPlayFilled size={12} />}
                            loading={postNow.isPending && (postNow.variables as string) === p.id}
                            onClick={() => postNow.mutate(p.id)}
                          >
                            Post now
                          </Button>
                          <Button size="xs" variant="subtle" color="neutral" onClick={() => skip.mutate(p.id)}>
                            {t('webMore.status.skip')}
                          </Button>
                        </Group>
                      ) : (
                        <Badge size="sm" variant="light" color={STATUS_COLOR[p.status]}>
                          {p.status}
                        </Badge>
                      )
                    ) : (
                      <Stack gap={2}>
                        <Group gap={6}>
                          <Badge size="sm" variant="light" color={STATUS_COLOR[p.status]}>
                            {t(`webMore.status.state.${p.status}` as any)}
                          </Badge>
                          {p.status === 'posted' && (
                            <Text size="xs" c="dimmed">
                              {p.numberPurpose === 'status_only'
                                ? t('webMore.status.repliesNotTracked')
                                : p.replyCount === 1
                                  ? t('webMore.status.replyOne')
                                  : t('webMore.status.replies', { count: p.replyCount })}
                            </Text>
                          )}
                        </Group>
                        {p.status === 'posted' && p.audienceTotal ? (
                          <Text size="xs" c="dimmed">
                            {t(
                              (p.audienceSent ?? 0) < p.audienceTotal ? 'webMore.status.audienceSending' : 'webMore.status.audienceDone',
                              { sent: (p.audienceSent ?? 0).toLocaleString(), total: p.audienceTotal.toLocaleString() },
                            )}
                          </Text>
                        ) : null}
                        {p.error && <Text size="xs" c="dimmed" lineClamp={2}>{p.error}</Text>}
                      </Stack>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Card>
  );
}

function RepliesCard() {
  const { t } = useT();
  const { data } = useQuery({
    queryKey: ['whatsapp-status-replies'],
    queryFn: () => api.get<StatusReply[]>('whatsapp-status/replies?limit=50'),
    refetchInterval: 60_000,
  });
  // WhatsApp sometimes hides the number behind a private id (14+ digits, not a phone).
  const shownPhone = (phone: string) =>
    /^\+?\d{6,13}$/.test((phone || '').replace(/[\s-]/g, '')) ? phone : t('webMore.status.hiddenNumber');

  return (
    <Card withBorder>
      <Title order={4} mb="xs">{t('webMore.status.repliesTitle')}</Title>
      {!data?.length ? (
        <Text size="sm" c="dimmed">{t('webMore.status.noReplies')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={640}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webMore.status.colWhen')}</Table.Th>
                <Table.Th>{t('webMore.status.colWho')}</Table.Th>
                <Table.Th>{t('webMore.status.colMessage')}</Table.Th>
                <Table.Th>{t('webMore.status.colStatus')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>{new Date(r.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', hour12: true })}</Table.Td>
                  <Table.Td>
                    {r.conversationId ? (
                      <Anchor component={Link} href={`/dashboard/inbox?conversationId=${r.conversationId}`} size="sm">
                        {r.customerName || shownPhone(r.customerPhone)}
                      </Anchor>
                    ) : (
                      r.customerName || shownPhone(r.customerPhone)
                    )}
                    <Text size="xs" c="dimmed">{r.numberName}</Text>
                  </Table.Td>
                  <Table.Td><Text size="sm" lineClamp={2}>{r.content || '—'}</Text></Table.Td>
                  <Table.Td><Text size="sm">{r.materialName || t('webMore.status.fromPhone')}</Text></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Card>
  );
}
