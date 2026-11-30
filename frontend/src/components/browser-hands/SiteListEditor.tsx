'use client';

import React, { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Spoiler, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { IconLock, IconPlus, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

/**
 * `scheme://host[:port]` the way the backend keeps it (device-settings.util normalizeOrigin): http(s)
 * only, a real domain name, no path. A bare host means https. null when it cannot be read.
 */
export function normalizeOrigin(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/]+:\d+(\/|$)/.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) return null;
  if (host.endsWith('.localhost') || host.endsWith('.local')) return null;
  return `${url.protocol}//${host}${url.port ? `:${url.port}` : ''}`;
}

/**
 * An org site list (allowed, approve-every-step or never-touch additions): add a site, remove one.
 * `builtIn` shows Leadhood's own list for the same rule, read-only (it cannot be edited or removed).
 */
export function SiteListEditor({
  label,
  description,
  value,
  onChange,
  max,
  builtIn,
  builtInLabel,
  disabled,
}: {
  label: string;
  description?: string;
  value: string[];
  onChange: (next: string[]) => void;
  max: number;
  builtIn?: string[];
  builtInLabel?: string;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const o = normalizeOrigin(draft);
    if (!o) return setError(t('webBrowserHands.sites.bad'));
    if (value.includes(o)) return setError(t('webBrowserHands.sites.already'));
    if (value.length >= max) return setError(t('webBrowserHands.sites.full', { n: max }));
    onChange([...value, o]);
    setDraft('');
    setError(null);
  };

  return (
    <Stack gap={6}>
      <div>
        <Text size="sm" fw={500}>
          {label}
        </Text>
        {description && (
          <Text size="xs" c="dimmed">
            {description}
          </Text>
        )}
      </div>
      {builtIn && builtIn.length > 0 && (
        <Stack gap={4}>
          <Text size="xs" c="dimmed">
            <IconLock size={12} /> {builtInLabel ?? t('webBrowserHands.sites.builtIn')}
          </Text>
          <Spoiler maxHeight={56} showLabel={t('webBrowserHands.sites.showAll', { n: builtIn.length })} hideLabel={t('webBrowserHands.sites.showLess')}>
            <Group gap={4}>
              {builtIn.map((s) => (
                <Badge key={s} variant="outline" color="neutral" size="sm" tt="none">
                  {s}
                </Badge>
              ))}
            </Group>
          </Spoiler>
        </Stack>
      )}
      <Group gap={4}>
        {value.length === 0 ? (
          <Text size="xs" c="dimmed">
            {t('webBrowserHands.sites.empty')}
          </Text>
        ) : (
          value.map((s) => (
            <Badge
              key={s}
              variant="light"
              color="primary"
              size="md"
              tt="none"
              rightSection={
                disabled ? null : (
                  <Tooltip label={t('webBrowserHands.sites.remove')}>
                    <ActionIcon
                      size="xs"
                      variant="transparent"
                      color="primary"
                      aria-label={t('webBrowserHands.sites.remove')}
                      onClick={() => onChange(value.filter((x) => x !== s))}
                    >
                      <IconX size={12} />
                    </ActionIcon>
                  </Tooltip>
                )
              }
            >
              {s}
            </Badge>
          ))
        )}
      </Group>
      {!disabled && (
        <Group gap="xs" align="flex-start">
          <TextInput
            placeholder={t('webBrowserHands.sites.placeholder')}
            value={draft}
            onChange={(e) => {
              setDraft(e.currentTarget.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            error={error}
            w={300}
          />
          <Button variant="light" leftSection={<IconPlus size={14} />} onClick={add} disabled={!draft.trim()}>
            {t('webBrowserHands.sites.add')}
          </Button>
        </Group>
      )}
      <Text size="xs" c="dimmed">
        {t('webBrowserHands.sites.count', { n: value.length, max })}
      </Text>
    </Stack>
  );
}
