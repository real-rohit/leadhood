'use client';

import React, { useEffect, useState } from 'react';
import {
  Modal,
  Stack,
  TextInput,
  Textarea,
  MultiSelect,
  SegmentedControl,
  Switch,
  Tabs,
  FileInput,
  Button,
  Group,
  Text,
  Alert,
  Popover,
  ActionIcon,
  SimpleGrid,
  Tooltip,
} from '@mantine/core';
import { IconUpload, IconCode, IconInfoCircle } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import {
  dashboardsApi,
  type CustomDashboard,
  type DashboardInput,
  type DashboardSource,
} from './api';
import { DashboardIcon, DASHBOARD_ICON_NAMES } from './icons';
import { useTeamMembers } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useT } from '@/i18n/app';

const MAX_HTML = 3 * 1024 * 1024;

/** Who sees it: everyone, some roles, or chosen people. */
type Audience = 'all' | 'roles' | 'people';

function audienceOf(roles: string[], memberIds: string[]): Audience {
  if (memberIds.length) return 'people';
  return roles.length ? 'roles' : 'all';
}

type Props = {
  opened: boolean;
  onClose: () => void;
  /** null = create a new dashboard */
  dashboard: CustomDashboard | null;
  onSaved: (d: CustomDashboard) => void;
};

function guessSource(html: string): DashboardSource {
  if (/window\.claude/.test(html)) return 'claude';
  if (/window\.openai/.test(html)) return 'chatgpt';
  return 'other';
}

function titleFromHtml(html: string) {
  const m = html.match(/<title>([^<]{1,160})<\/title>/i);
  return m ? m[1].split(/\s[—–|-]\s/)[0].trim() : '';
}

export function DashboardEditorModal({ opened, onClose, dashboard, onSaved }: Props) {
  const { t } = useT();
  const editing = !!dashboard;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  /** null = automatic (emoji in the name, else the default). */
  const [icon, setIcon] = useState<string | null>(null);
  const [iconOpen, setIconOpen] = useState(false);
  const [source, setSource] = useState<DashboardSource>('other');
  const [roles, setRoles] = useState<string[]>([]);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [audience, setAudience] = useState<Audience>('all');
  const { data: members = [] } = useTeamMembers();
  const [pinned, setPinned] = useState(false);
  const [showInApp, setShowInApp] = useState(false);
  const [html, setHtml] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [tab, setTab] = useState<string | null>('upload');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setName(dashboard?.name || '');
    setDescription(dashboard?.description || '');
    setIcon(dashboard?.icon || null);
    setIconOpen(false);
    setSource(dashboard?.source || 'other');
    setRoles(dashboard?.visibleToRoles || []);
    setMemberIds(dashboard?.visibleToUserIds || []);
    setAudience(
      audienceOf(dashboard?.visibleToRoles || [], dashboard?.visibleToUserIds || []),
    );
    setPinned(dashboard?.pinned ?? false);
    setShowInApp(dashboard?.showInApp ?? false);
    setHtml('');
    setNote('');
    setFile(null);
    setTab('upload');
  }, [opened, dashboard]);

  const takeHtml = (text: string) => {
    setHtml(text);
    if (!text) return;
    // Only a label for the list; read from the page itself.
    setSource(guessSource(text));
    if (!name.trim()) setName(titleFromHtml(text));
  };

  const onFile = async (f: File | null) => {
    setFile(f);
    if (!f) return takeHtml('');
    if (f.size > MAX_HTML) {
      notifications.show({ color: 'danger', message: t('webMore.dashboards.tooLarge') });
      return;
    }
    takeHtml(await f.text());
  };

  const save = async () => {
    if (!name.trim()) {
      notifications.show({ color: 'danger', message: t('webMore.dashboards.enterName') });
      return;
    }
    if (!editing && !html.trim()) {
      notifications.show({ color: 'danger', message: t('webMore.dashboards.needHtml') });
      return;
    }
    if (audience === 'roles' && !roles.length) {
      notifications.show({ color: 'danger', message: t('webMore.dashboards.pickRole') });
      return;
    }
    if (audience === 'people' && !memberIds.length) {
      notifications.show({ color: 'danger', message: t('webMore.dashboards.pickPeople') });
      return;
    }
    const body: DashboardInput = {
      name: name.trim(),
      description: description.trim(),
      source,
      // Sent only when set or changed, so an untouched old dashboard keeps its emoji name.
      ...(icon || dashboard?.icon ? { icon } : {}),
      // Only the chosen way counts; an older dashboard with both keeps both.
      visibleToRoles: audience === 'all' ? [] : audience === 'people' && !roles.length ? [] : roles,
      visibleToUserIds: audience === 'people' ? memberIds : [],
      pinned,
      showInApp,
    };
    if (html.trim()) {
      body.html = html;
      if (editing && note.trim()) body.note = note.trim();
    }
    setSaving(true);
    try {
      const saved = editing
        ? await dashboardsApi.update(dashboard!.id, body)
        : await dashboardsApi.create(body);
      notifications.show({ color: 'success', message: editing ? t('webMore.dashboards.updatedToast') : t('webMore.dashboards.savedToast') });
      onSaved(saved);
      onClose();
    } catch (e: any) {
      notifications.show({ color: 'danger', message: e?.message || t('app.notSaved') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={editing ? t('webMore.dashboards.editTitle') : t('webMore.dashboards.new')}
      size="lg"
      centered
    >
      <Stack gap="sm">
        <Group gap="xs" align="flex-end" wrap="nowrap">
          <Popover opened={iconOpen} onChange={setIconOpen} position="bottom-start" shadow="md" withinPortal>
            <Popover.Target>
              <Tooltip label={t('webMore.dashboards.icon')}>
                <ActionIcon
                  variant="light"
                  size={36}
                  onClick={() => setIconOpen((o) => !o)}
                  aria-label={t('webMore.dashboards.icon')}
                >
                  <DashboardIcon name={icon || dashboard?.displayIcon} size={20} />
                </ActionIcon>
              </Tooltip>
            </Popover.Target>
            <Popover.Dropdown maw={340}>
              <Stack gap="xs">
                <Button
                  size="xs"
                  variant={icon ? 'default' : 'light'}
                  onClick={() => {
                    setIcon(null);
                    setIconOpen(false);
                  }}
                >
                  {t('webMore.dashboards.iconAuto')}
                </Button>
                <SimpleGrid cols={8} spacing={4} verticalSpacing={4}>
                  {DASHBOARD_ICON_NAMES.map((n) => (
                    <ActionIcon
                      key={n}
                      variant={icon === n ? 'filled' : 'subtle'}
                      color={icon === n ? undefined : 'neutral'}
                      size={34}
                      onClick={() => {
                        setIcon(n);
                        setIconOpen(false);
                      }}
                      aria-label={n}
                    >
                      <DashboardIcon name={n} size={18} />
                    </ActionIcon>
                  ))}
                </SimpleGrid>
                <Text size="xs" c="dimmed">
                  {t('webMore.dashboards.iconHint')}
                </Text>
              </Stack>
            </Popover.Dropdown>
          </Popover>
          <TextInput
            style={{ flex: 1 }}
            label={t('app.name')}
            placeholder={t('webMore.dashboards.namePh')}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            maxLength={160}
            required
          />
        </Group>
        <TextInput
          label={t('webMore.dashboards.whatShows')}
          placeholder={t('webMore.dashboards.whatShowsPh')}
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
          maxLength={2000}
        />

        <Tabs value={tab} onChange={setTab} keepMounted={false}>
          <Tabs.List>
            <Tabs.Tab value="upload" leftSection={<IconUpload size={14} />}>
              {t('webMore.dashboards.htmlFile')}
            </Tabs.Tab>
            <Tabs.Tab value="paste" leftSection={<IconCode size={14} />}>
              {t('webMore.dashboards.pasteCode')}
            </Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="upload" pt="sm">
            <FileInput
              placeholder={editing ? t('webMore.dashboards.uploadNewVersion') : t('webMore.dashboards.chooseHtml')}
              accept=".html,.htm,text/html"
              value={file}
              onChange={onFile}
              clearable
            />
          </Tabs.Panel>
          <Tabs.Panel value="paste" pt="sm">
            <Textarea
              placeholder="<!doctype html> ..."
              value={html}
              onChange={(e) => takeHtml(e.currentTarget.value)}
              autosize
              minRows={6}
              maxRows={14}
              styles={{ input: { fontFamily: 'monospace', fontSize: 12 } }}
            />
          </Tabs.Panel>
        </Tabs>
        {editing && (
          <Text size="xs" c="dimmed">
            {t('webMore.dashboards.leaveEmpty', { v: `v${dashboard!.version + 1}` })}
          </Text>
        )}
        {editing && html.trim() && (
          <TextInput
            label={t('webMore.dashboards.whatChanged')}
            placeholder={t('webMore.dashboards.whatChangedPh')}
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
            maxLength={255}
          />
        )}

        <Stack gap={6} mt="xs">
          <Text size="sm" fw={600}>
            {t('webMore.dashboards.whoSees')}
          </Text>
          <SegmentedControl
            fullWidth
            value={audience}
            onChange={(v) => setAudience(v as Audience)}
            data={[
              { value: 'all', label: t('webMore.dashboards.audienceAll') },
              { value: 'roles', label: t('webMore.dashboards.audienceRoles') },
              { value: 'people', label: t('webMore.dashboards.audiencePeople') },
            ]}
          />
          {audience === 'all' ? (
            <Text size="xs" c="dimmed">
              {t('webMore.dashboards.audienceAllHelp')}
            </Text>
          ) : null}
          {audience === 'roles' || (audience === 'people' && roles.length > 0) ? (
            <MultiSelect
              label={audience === 'people' ? t('webMore.dashboards.alsoRoles') : undefined}
              placeholder={roles.length ? undefined : t('webMore.dashboards.pickRole')}
              data={[
                { value: 'manager', label: t('webMore.dashboards.managers') },
                { value: 'agent', label: t('webMore.dashboards.agents') },
              ]}
              value={roles}
              onChange={setRoles}
              clearable
            />
          ) : null}
          {audience === 'people' ? (
            <MultiSelect
              description={t('webMore.dashboards.chosenMembersHelp')}
              placeholder={memberIds.length ? undefined : t('webMore.dashboards.pickPeople')}
              data={members
                .filter((m) => m.role !== 'owner' && m.role !== 'admin')
                .map((m) => ({ value: m.id, label: m.name }))}
              value={memberIds}
              onChange={setMemberIds}
              searchable
              clearable
            />
          ) : null}
          {audience !== 'all' ? (
            <Text size="xs" c="dimmed">
              {t('webMore.dashboards.givenHelp')}
            </Text>
          ) : null}
          <Text size="xs" c="dimmed">
            {t('webMore.dashboards.ownersAlways')}
          </Text>
        </Stack>

        <Stack gap={6} mt="xs">
          <Text size="sm" fw={600}>
            {t('webMore.dashboards.whereShows')}
          </Text>
          <Switch
            label={t('webMore.dashboards.pinWeb')}
            checked={pinned}
            onChange={(e) => setPinned(e.currentTarget.checked)}
          />
          <Switch
            label={t('webMore.dashboards.showInApp')}
            description={t('webMore.dashboards.showInAppHelp')}
            checked={showInApp}
            onChange={(e) => setShowInApp(e.currentTarget.checked)}
          />
        </Stack>

        {!editing && (
          <Alert variant="light" icon={<IconInfoCircle size={16} />} p="xs">
            <Text size="xs">
              {t('webMore.dashboards.runAsIs')}
            </Text>
          </Alert>
        )}

        <Group justify="flex-end" mt="xs">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button onClick={save} loading={saving}>
            {editing ? t('app.save') : t('webMore.dashboards.create')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
