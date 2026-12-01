'use client';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  CopyButton,
  Group,
  Modal,
  PasswordInput,
  Select,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconBrandWhatsapp, IconCopy, IconPlus, IconRefresh, IconTrash } from '@tabler/icons-react';
import { useEffect, useMemo, useState } from 'react';
import type { TeamMember } from '@/components/team/member-config/types';
import { useT } from '@/i18n/app';
import api from '@/utils/api';

/** Server cap per request (organizations.service BULK_ADD_MAX). */
const MAX_ROWS = 50;

type Row = { key: number; name: string; phone: string; designation: string; reportsTo: string | null };
type Result = {
  added: { name: string; phone: string; userId: string; existingAccount: boolean }[];
  failed: { name: string; phone: string; error: string }[];
};

let nextKey = 1;
const emptyRow = (): Row => ({ key: nextKey++, name: '', phone: '', designation: '', reportsTo: null });

/** Easy to read out on a call: no 0/O or 1/l. */
function makePassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint32Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

/** Lines of "name, number, designation" (comma or tab, as pasted from Excel / Sheets). */
export function parsePastedPeople(text: string): { name: string; phone: string; designation: string }[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.split(/\t|,/).map((p) => p.trim()))
    .filter((parts) => parts.some(Boolean))
    .map((parts) => {
      // The number is the part with most digits; the first other part is the name.
      const phoneIdx = parts.reduce(
        (best, p, i) => ((p.match(/\d/g)?.length ?? 0) > (parts[best]?.match(/\d/g)?.length ?? 0) ? i : best),
        0,
      );
      const hasPhone = (parts[phoneIdx]?.match(/\d/g)?.length ?? 0) >= 10;
      const rest = parts.filter((_, i) => !hasPhone || i !== phoneIdx);
      return { name: rest[0] ?? '', phone: hasPhone ? parts[phoneIdx] : '', designation: rest[1] ?? '' };
    });
}

/**
 * Settings → Team & Roles → Quick add: many people at once from name + number (designation and
 * manager optional). They all get the chosen role and one password; each logs in with their
 * phone number + that password.
 */
export function QuickAddMembersModal({
  opened,
  onClose,
  members,
  canPickAdmin,
}: {
  opened: boolean;
  onClose: () => void;
  members: TeamMember[];
  /** Owner: a new manager may report to an admin. */
  canPickAdmin: boolean;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Row[]>(() => [emptyRow(), emptyRow(), emptyRow()]);
  const [role, setRole] = useState('agent');
  const [password, setPassword] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (opened && !password) setPassword(makePassword());
  }, [opened, password]);

  const managerOptions = useMemo(() => {
    const parentRole = role === 'agent' ? 'manager' : role === 'manager' && canPickAdmin ? 'admin' : null;
    return parentRole
      ? members.filter((m) => m.role === parentRole).map((m) => ({ value: m.id, label: m.name }))
      : [];
  }, [members, role, canPickAdmin]);

  const filled = rows.filter((r) => r.name.trim() || r.phone.trim());
  const ready = filled.length > 0 && filled.every((r) => r.name.trim() && r.phone.replace(/\D/g, '').length >= 10);

  const reset = () => {
    setRows([emptyRow(), emptyRow(), emptyRow()]);
    setRole('agent');
    setPassword('');
    setPasteText('');
    setPasteOpen(false);
    setResult(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const setRow = (key: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const addPasted = () => {
    const people = parsePastedPeople(pasteText);
    if (!people.length) return;
    setRows((rs) => {
      const kept = rs.filter((r) => r.name.trim() || r.phone.trim());
      return [...kept, ...people.map((p) => ({ ...emptyRow(), ...p }))].slice(0, MAX_ROWS);
    });
    setPasteText('');
    setPasteOpen(false);
  };

  const save = useMutation({
    mutationFn: () =>
      api.post<Result>('/organizations/members/bulk', {
        role,
        password,
        members: filled.map((r) => ({
          name: r.name.trim(),
          phone: r.phone.trim(),
          designation: r.designation.trim() || undefined,
          reportsToUserId: r.reportsTo || undefined,
        })),
      }),
    onSuccess: (res) => {
      setResult(res);
      void queryClient.invalidateQueries({ queryKey: ['organization-members'] });
      void queryClient.invalidateQueries({ queryKey: ['plan-limits'] });
      notifications.show({
        title: t('webSettings.team.quickAdded', { n: res.added.length }),
        message: res.failed.length ? t('webSettings.team.quickFailedN', { n: res.failed.length }) : '',
        color: res.failed.length ? 'caution' : 'success',
      });
    },
    onError: (e: Error) =>
      notifications.show({ title: t('app.failed'), message: e?.message || t('app.tryAgain'), color: 'danger' }),
  });

  const loginText = (name: string, phone: string) =>
    t('webSettings.team.quickLoginText', { name, phone: `+${phone}`, password, url: window.location.origin });
  const newLogins = result?.added.filter((a) => !a.existingAccount) ?? [];

  return (
    <Modal opened={opened} onClose={close} title={t('webSettings.team.quickAdd')} size="xl">
      {result ? (
        <Stack gap="md">
          {result.added.length ? (
            <>
              <Text size="sm">{t('webSettings.team.quickDoneHelp')}</Text>
              <Table.ScrollContainer minWidth={520}>
                <Table verticalSpacing="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('app.name')}</Table.Th>
                      <Table.Th>{t('webSettings.team.quickLogin')}</Table.Th>
                      <Table.Th />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {result.added.map((a) => (
                      <Table.Tr key={a.userId}>
                        <Table.Td>{a.name}</Table.Td>
                        <Table.Td>
                          {a.existingAccount ? (
                            <Badge variant="light" color="gray">
                              {t('webSettings.team.quickExisting')}
                            </Badge>
                          ) : (
                            <Text size="sm" ff="monospace">
                              +{a.phone} · {password}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td align="right">
                          {!a.existingAccount && (
                            <Tooltip label={t('webSettings.team.quickSendWa')}>
                              <ActionIcon
                                variant="subtle"
                                color="success"
                                component="a"
                                target="_blank"
                                rel="noreferrer"
                                href={`https://wa.me/${a.phone}?text=${encodeURIComponent(loginText(a.name, a.phone))}`}
                                aria-label={t('webSettings.team.quickSendWa')}
                              >
                                <IconBrandWhatsapp size={16} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            </>
          ) : null}
          {result.failed.length ? (
            <Alert color="danger" variant="light" title={t('webSettings.team.quickFailedN', { n: result.failed.length })}>
              <Stack gap={4}>
                {result.failed.map((f, i) => (
                  <Text key={i} size="sm">
                    {f.name || '—'} {f.phone ? `(${f.phone})` : ''}: {f.error}
                  </Text>
                ))}
              </Stack>
            </Alert>
          ) : null}
          <Group justify="flex-end">
            {newLogins.length ? (
              <CopyButton value={newLogins.map((a) => loginText(a.name, a.phone)).join('\n\n')}>
                {({ copied, copy }) => (
                  <Button variant="light" leftSection={<IconCopy size={16} />} onClick={copy}>
                    {copied ? t('app.copied') : t('webSettings.team.quickCopyAll')}
                  </Button>
                )}
              </CopyButton>
            ) : null}
            <Button variant="light" onClick={reset}>
              {t('webSettings.team.quickMore')}
            </Button>
            <Button onClick={close}>{t('app.done')}</Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webSettings.team.quickHelp')}
          </Text>
          <Group grow align="flex-start">
            <Select
              label={t('webSettings.phoneNumbers.role')}
              allowDeselect={false}
              data={[
                { value: 'agent', label: t('webSettings.role.agent') },
                { value: 'manager', label: t('webSettings.role.manager') },
                { value: 'admin', label: t('webSettings.role.admin') },
              ]}
              value={role}
              onChange={(v) => {
                setRole(v || 'agent');
                setRows((rs) => rs.map((r) => ({ ...r, reportsTo: null })));
              }}
            />
            <PasswordInput
              label={t('webSettings.team.quickPassword')}
              description={t('webSettings.team.quickPasswordHelp')}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              visible
              rightSection={
                <Tooltip label={t('webSettings.team.quickNewPassword')}>
                  <ActionIcon variant="subtle" onClick={() => setPassword(makePassword())} aria-label={t('webSettings.team.quickNewPassword')}>
                    <IconRefresh size={16} />
                  </ActionIcon>
                </Tooltip>
              }
            />
          </Group>

          <Table.ScrollContainer minWidth={720}>
            <Table verticalSpacing={6} withRowBorders={false}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSettings.team.fullName')} *</Table.Th>
                  <Table.Th>{t('webSettings.team.quickNumber')} *</Table.Th>
                  <Table.Th>{t('webSettings.team.designation')}</Table.Th>
                  {managerOptions.length ? (
                    <Table.Th>
                      {role === 'agent' ? t('webSettings.team.reportsManager') : t('webSettings.team.reportsAdmin')}
                    </Table.Th>
                  ) : null}
                  <Table.Th w={36} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r, i) => (
                  <Table.Tr key={r.key}>
                    <Table.Td>
                      <TextInput
                        size="sm"
                        value={r.name}
                        onChange={(e) => setRow(r.key, { name: e.currentTarget.value })}
                        aria-label={`${t('webSettings.team.fullName')} ${i + 1}`}
                        autoFocus={i === 0}
                      />
                    </Table.Td>
                    <Table.Td>
                      <TextInput
                        size="sm"
                        placeholder="+91…"
                        inputMode="tel"
                        value={r.phone}
                        onChange={(e) => setRow(r.key, { phone: e.currentTarget.value })}
                        aria-label={`${t('webSettings.team.quickNumber')} ${i + 1}`}
                      />
                    </Table.Td>
                    <Table.Td>
                      <TextInput
                        size="sm"
                        placeholder={t('webSettings.team.designationPh')}
                        maxLength={80}
                        value={r.designation}
                        onChange={(e) => setRow(r.key, { designation: e.currentTarget.value })}
                        aria-label={`${t('webSettings.team.designation')} ${i + 1}`}
                      />
                    </Table.Td>
                    {managerOptions.length ? (
                      <Table.Td>
                        <Select
                          size="sm"
                          clearable
                          searchable
                          placeholder={t('app.none')}
                          data={managerOptions}
                          value={r.reportsTo}
                          onChange={(v) => setRow(r.key, { reportsTo: v })}
                          aria-label={`${t('webSettings.team.reportsManager')} ${i + 1}`}
                        />
                      </Table.Td>
                    ) : null}
                    <Table.Td>
                      <ActionIcon
                        variant="subtle"
                        color="gray"
                        disabled={rows.length === 1}
                        onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                        aria-label={t('webSettings.team.quickRemoveRow')}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>

          <Group gap="xs">
            <Button
              variant="subtle"
              size="xs"
              leftSection={<IconPlus size={14} />}
              disabled={rows.length >= MAX_ROWS}
              onClick={() => setRows((rs) => [...rs, emptyRow()])}
            >
              {t('webSettings.team.quickAddRow')}
            </Button>
            <Anchor component="button" type="button" size="xs" onClick={() => setPasteOpen((o) => !o)}>
              {t('webSettings.team.quickPaste')}
            </Anchor>
          </Group>
          {pasteOpen ? (
            <Stack gap="xs">
              <Textarea
                autosize
                minRows={3}
                maxRows={10}
                placeholder={t('webSettings.team.quickPastePh')}
                value={pasteText}
                onChange={(e) => setPasteText(e.currentTarget.value)}
              />
              <Group justify="flex-end">
                <Button size="xs" variant="light" onClick={addPasted} disabled={!pasteText.trim()}>
                  {t('webSettings.team.quickPasteAdd')}
                </Button>
              </Group>
            </Stack>
          ) : null}

          <Group justify="space-between" mt="sm">
            <Text size="xs" c="dimmed">
              {t('webSettings.team.quickCount', { n: filled.length, max: MAX_ROWS })}
            </Text>
            <Group gap="xs">
              <Button variant="light" onClick={close}>
                {t('app.cancel')}
              </Button>
              <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!ready || password.length < 6}>
                {t('webSettings.team.quickSave', { n: filled.length })}
              </Button>
            </Group>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
