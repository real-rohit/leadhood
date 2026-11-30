'use client';

import React, { useState } from 'react';
import { Alert, Button, Group, Modal, MultiSelect, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TaskEngineAdmin, type BulkSwitch } from '@/services/task-engine.service';
import { groupOptions, useWorkGroups } from './groups';
import { memberOptions, useTeamMembers } from './settings/useTaskEngineRefs';
import { useTe } from '@/i18n/task-engine';

const fail = (t: ReturnType<typeof useTe>['t'], err: any) =>
  notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });

/** G5: switch every chain of a group on / off — the effect first, then confirm. */
export function SwitchGroupChains({ groupId, onDone }: { groupId: string; onDone: () => void }) {
  const { t } = useTe();
  const [preview, setPreview] = useState<BulkSwitch | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async (on: boolean) => {
    try {
      setPreview(await TaskEngineAdmin.switchGroupChains(groupId, on, true));
    } catch (err) {
      fail(t, err);
    }
  };
  const run = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      await TaskEngineAdmin.switchGroupChains(groupId, preview.on, false);
      notifications.show({ color: 'success', message: t('bulk.switched', { n: preview.chains.length }) });
      setPreview(null);
      onDone();
    } catch (err) {
      fail(t, err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Group gap="xs">
        <Button size="xs" variant="light" onClick={() => void ask(true)}>
          {t('bulk.allOn')}
        </Button>
        <Button size="xs" variant="light" color="warning" onClick={() => void ask(false)}>
          {t('bulk.allOff')}
        </Button>
      </Group>
      <Modal opened={!!preview} onClose={() => setPreview(null)} title={preview?.on ? t('bulk.allOn') : t('bulk.allOff')}>
        {preview && (
          <Stack>
            {!preview.chains.length ? (
              <Text size="sm">{t('bulk.nothing')}</Text>
            ) : (
              <>
                <Text size="sm">
                  {t(preview.on ? 'bulk.onEffect' : 'bulk.offEffect', {
                    n: preview.chains.length,
                    running: preview.running,
                    open: preview.open,
                  })}
                </Text>
                <Table>
                  <Table.Tbody>
                    {preview.chains.map((c) => (
                      <Table.Tr key={c.id}>
                        <Table.Td>{c.name}</Table.Td>
                        <Table.Td>{t('bulk.runningOpen', { running: c.running, open: c.open })}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPreview(null)}>
                {t('common.back')}
              </Button>
              <Button loading={busy} disabled={!preview.chains.length} onClick={() => void run()}>
                {t('bulk.confirm')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}

/** Old person → new person for a copy; empty = choose later. */
function PeopleMapEditor({
  target,
  value,
  onChange,
}: {
  target: { templateId?: string; groupId?: string };
  value: Record<string, string | null>;
  onChange: (v: Record<string, string | null>) => void;
}) {
  const { t } = useTe();
  const { data: people } = useQuery({
    queryKey: ['task-engine-copy-people', target],
    queryFn: () => TaskEngineAdmin.copyPeople(target),
  });
  const { data: members } = useTeamMembers();
  if (!people?.length) return null;
  return (
    <Stack gap={6}>
      <Text size="sm" fw={600}>
        {t('bulk.people')}
      </Text>
      <Text size="xs" c="dimmed">
        {t('bulk.peopleHint')}
      </Text>
      {people.map((p) => (
        <Group key={p.userId} grow align="flex-end" wrap="nowrap">
          <Stack gap={0}>
            <Text size="sm">{p.name ?? '—'}</Text>
            <Text size="xs" c="dimmed" lineClamp={1}>
              {p.usedIn.join(', ')}
            </Text>
          </Stack>
          <Select
            data={[{ value: '__later', label: t('bulk.chooseLater') }, ...memberOptions(members)]}
            value={value[p.userId] === undefined ? p.userId : value[p.userId] === null ? '__later' : value[p.userId]}
            onChange={(v) => onChange({ ...value, [p.userId]: v === '__later' ? null : v })}
            searchable
          />
        </Group>
      ))}
    </Stack>
  );
}

/** G5: copy a whole group ("make Plant 2 like Plant 1") — everything starts off. */
export function CopyGroupButton({ groupId, groupName, onDone }: { groupId: string; groupName: string; onDone: (newId?: string) => void }) {
  const { t } = useTe();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [map, setMap] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await TaskEngineAdmin.copyGroup(groupId, { name: name.trim(), peopleMap: map, dryRun: false });
      notifications.show({ color: 'success', message: t('bulk.copied') });
      setOpen(false);
      onDone(res.groupId);
    } catch (err) {
      fail(t, err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="xs" variant="light" onClick={() => setOpen(true)}>
        {t('bulk.copyGroup')}
      </Button>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('bulk.copyGroupOf', { name: groupName })} size="lg">
        <Stack>
          <TextInput label={t('bulk.newName')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
          <Alert color="info" variant="light">
            {t('bulk.copyGroupHint')}
          </Alert>
          {open && <PeopleMapEditor target={{ groupId }} value={map} onChange={setMap} />}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setOpen(false)}>
              {t('common.back')}
            </Button>
            <Button loading={busy} disabled={!name.trim()} onClick={() => void run()}>
              {t('bulk.copy')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

/** G5: copy one chain — steps, rules, decisions, its settings; same forms; starts off. */
export function CopyChainButton({ templateId, chainName, groupIds, onDone }: { templateId: string; chainName: string; groupIds: string[]; onDone: (id: string) => void }) {
  const { t } = useTe();
  const { data: groups } = useWorkGroups();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(`${chainName} (copy)`);
  const [gids, setGids] = useState<string[]>(groupIds);
  const [map, setMap] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await TaskEngineAdmin.copyChain(templateId, { name: name.trim(), groupIds: gids, peopleMap: map });
      notifications.show({ color: 'success', message: t('bulk.copied') });
      setOpen(false);
      onDone(res.templateId);
    } catch (err) {
      fail(t, err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="light" size="xs" onClick={() => setOpen(true)}>
        {t('bulk.copyChain')}
      </Button>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('bulk.copyChain')} size="lg">
        <Stack>
          <TextInput label={t('bulk.newName')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
          {(groups?.length ?? 0) > 0 && (
            <MultiSelect label={t('chain.groups')} data={groupOptions(groups)} value={gids} onChange={setGids} searchable clearable />
          )}
          <Alert color="info" variant="light">
            {t('bulk.copyChainHint')}
          </Alert>
          {open && <PeopleMapEditor target={{ templateId }} value={map} onChange={setMap} />}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setOpen(false)}>
              {t('common.back')}
            </Button>
            <Button loading={busy} disabled={!name.trim()} onClick={() => void run()}>
              {t('bulk.copy')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

/** G5: move the chosen chains into / out of groups. */
export function MoveChainsButton({ chainIds, onDone }: { chainIds: string[]; onDone: () => void }) {
  const { t } = useTe();
  const { data: groups } = useWorkGroups();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await TaskEngineAdmin.moveChains({ templateIds: chainIds, addGroupIds: add, removeGroupIds: remove });
      notifications.show({ color: 'success', message: t('bulk.moved', { n: res.moved }) });
      void qc.invalidateQueries({ queryKey: ['task-engine-templates'] });
      setOpen(false);
      onDone();
    } catch (err) {
      fail(t, err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="xs" variant="light" disabled={!chainIds.length} onClick={() => setOpen(true)}>
        {t('bulk.moveChains', { n: chainIds.length })}
      </Button>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('bulk.moveChains', { n: chainIds.length })}>
        <Stack>
          <MultiSelect label={t('bulk.addTo')} data={groupOptions(groups)} value={add} onChange={setAdd} searchable clearable />
          <MultiSelect label={t('bulk.removeFrom')} data={groupOptions(groups)} value={remove} onChange={setRemove} searchable clearable />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setOpen(false)}>
              {t('common.back')}
            </Button>
            <Button loading={busy} disabled={!add.length && !remove.length} onClick={() => void run()}>
              {t('common.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
