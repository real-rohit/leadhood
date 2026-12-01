'use client';

import { ActionIcon, Box, Button, Card, Group, Skeleton, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n/app';
import { ASSISTANT_KEYS, AssistantService } from '@/services/assistant.service';
import { AGENT_SETTINGS_KEYS, AgentSettingsService } from '@/services/assistant-settings.service';
import { SetBy } from '@/components/assistant/settings/AgentSettingsCard';

export const COPILOT_RULES_MAX = 10;
export const COPILOT_RULE_CHARS = 240;

/** Trim, drop empties and repeats (case-insensitive), keep order — same as the server. */
export function cleanRules(rules: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rules) {
    const text = r.replace(/\s+/g, ' ').trim().slice(0, COPILOT_RULE_CHARS);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push(text);
  }
  return out.slice(0, COPILOT_RULES_MAX);
}

/**
 * "Rules for every member's AI" (addendum B1 org rules): ≤10 × 240 characters, ordered, saved as
 * the whole list (`assistantWatch.copilotRules`, replace semantics). Owner / admin.
 */
export function CopilotRulesCard() {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ASSISTANT_KEYS.watchSettings,
    queryFn: () => AssistantService.watchSettings(),
    retry: false,
  });
  const { data: setBy } = useQuery({
    queryKey: AGENT_SETTINGS_KEYS.meta,
    queryFn: () => AgentSettingsService.meta(),
    retry: false,
  });
  const saved = data?.copilotRules ?? [];
  const [rules, setRules] = useState<string[]>(saved);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (data) setRules(data.copilotRules ?? []);
  }, [data]);

  const cleaned = cleanRules(rules);
  const changed = JSON.stringify(cleaned) !== JSON.stringify(saved);

  const move = (i: number, by: -1 | 1) =>
    setRules((prev) => {
      const next = [...prev];
      const j = i + by;
      if (j < 0 || j >= next.length) return prev;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const save = async () => {
    setSaving(true);
    try {
      const next = await AssistantService.updateWatchSettings({ copilotRules: cleaned });
      queryClient.setQueryData(ASSISTANT_KEYS.watchSettings, next);
      void queryClient.invalidateQueries({ queryKey: AGENT_SETTINGS_KEYS.meta });
      notifications.show({ color: 'success', message: t('webAgentSettings.rules.saved'), autoClose: 2500 });
    } catch (err) {
      notifications.show({
        color: 'danger',
        message: t('webAgentSettings.saveFailed', { reason: err instanceof Error ? err.message : String(err) }),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card withBorder radius="lg" p="lg">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Box>
            <Text fw={700}>{t('webAgent.settings.copilotRules')}</Text>
            <Text size="sm" c="dimmed">
              {t('webAgent.settings.copilotRules.help')}
            </Text>
          </Box>
          <Text size="xs" c="dimmed">
            {t('webAgentSettings.rules.count', { n: cleaned.length, max: COPILOT_RULES_MAX })}
          </Text>
        </Group>
        {isLoading ? (
          <Skeleton h={80} radius="md" />
        ) : (
          <Stack gap="xs" component="ol" m={0} p={0} style={{ listStyle: 'none' }}>
            {rules.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t('webAgentSettings.rules.empty')}
              </Text>
            ) : null}
            {rules.map((rule, i) => (
              <Group key={i} gap="xs" wrap="nowrap" component="li">
                <TextInput
                  style={{ flex: 1 }}
                  value={rule}
                  maxLength={COPILOT_RULE_CHARS}
                  placeholder={t('webAgentSettings.rules.placeholder')}
                  aria-label={t('webAgentSettings.rules.placeholder')}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setRules((prev) => prev.map((r, j) => (j === i ? v : r)));
                  }}
                />
                <Tooltip label={t('webAgentSettings.rules.up')}>
                  <ActionIcon variant="subtle" aria-label={t('webAgentSettings.rules.up')} disabled={i === 0} onClick={() => move(i, -1)}>
                    <IconArrowUp size={16} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={t('webAgentSettings.rules.down')}>
                  <ActionIcon
                    variant="subtle"
                    aria-label={t('webAgentSettings.rules.down')}
                    disabled={i === rules.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <IconArrowDown size={16} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={t('webAgentSettings.rules.remove')}>
                  <ActionIcon
                    variant="subtle"
                    color="danger"
                    aria-label={t('webAgentSettings.rules.remove')}
                    onClick={() => setRules((prev) => prev.filter((_, j) => j !== i))}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            ))}
          </Stack>
        )}
        <SetBy setBy={setBy} fields={['copilotRules']} locale={locale} />
        <Group justify="space-between">
          <Button
            variant="light"
            leftSection={<IconPlus size={16} />}
            disabled={rules.length >= COPILOT_RULES_MAX}
            onClick={() => setRules((prev) => [...prev, ''])}
          >
            {t('webAgent.settings.copilotRules.add')}
          </Button>
          <Group gap="xs">
            <Button variant="default" disabled={!changed || saving} onClick={() => setRules(saved)}>
              {t('webAgentSettings.reset')}
            </Button>
            <Button disabled={!changed} loading={saving} onClick={() => void save()}>
              {t('webAgentSettings.save')}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Card>
  );
}
