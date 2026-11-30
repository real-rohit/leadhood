'use client';

import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Collapse,
  Group,
  Menu,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { IconChevronDown, IconSparkles, IconWand } from '@tabler/icons-react';
import { AiDraft, SocialService } from '@/services/social.service';
import { useT, type AppT } from '@/i18n/app';

/** The instruction goes to the AI as is (English); only the label is shown. */
const REWRITES = (t: AppT) => [
  { label: t('webMore.social.rwShorter'), instruction: 'Make it shorter, about half the length' },
  { label: t('webMore.social.rwWarmer'), instruction: 'Make it warmer and more personal, like the owner talking' },
  { label: t('webMore.social.rwProfessional'), instruction: 'Make it more professional and precise' },
  { label: t('webMore.social.rwNextStep'), instruction: 'End with one clear, low-pressure next step for the customer' },
];

type Props = {
  caption: string;
  onDraft: (draft: AiDraft) => void;
  onCaption: (caption: string) => void;
  /** Opens "Write with AI" with this brief (e.g. a post idea from customer questions). */
  initialBrief?: string;
};

/** "Write with AI" + one-click rewrites inside the post composer. */
export function SocialAiAssist({ caption, onDraft, onCaption, initialBrief }: Props) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [brief, setBrief] = useState('');
  useEffect(() => {
    if (initialBrief) {
      setBrief(initialBrief);
      setOpen(true);
    }
  }, [initialBrief]);
  const [format, setFormat] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [basis, setBasis] = useState<string[]>([]);
  const [issues, setIssues] = useState<string[]>([]);

  const { data: profile } = useQuery({
    queryKey: ['social-ai-profile'],
    queryFn: () => SocialService.ai.profile(),
    enabled: open,
  });

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message || t('webMore.social.aiFailed'));
    } finally {
      setBusy(null);
    }
  };

  const generate = () =>
    run('draft', async () => {
      const draft = await SocialService.ai.draft({ brief: brief.trim() || undefined, format: format || undefined });
      setBasis(draft.factLabels);
      setIssues(draft.issues);
      onDraft(draft);
    });

  const rewrite = (instruction: string) =>
    run('rewrite', async () => {
      const out = await SocialService.ai.rewrite({ caption, instruction });
      setIssues(out.issues);
      onCaption(out.caption);
    });

  return (
    <Card withBorder radius="md" p="sm" bg="var(--mantine-color-primary-light)">
      <Group justify="space-between">
        <Button
          variant="subtle"
          size="compact-sm"
          leftSection={<IconSparkles size={16} />}
          onClick={() => setOpen((o) => !o)}
        >
          {t('webMore.categories.writeWithAi')}
        </Button>
        <Menu withinPortal position="bottom-end">
          <Menu.Target>
            <Button
              variant="subtle"
              size="compact-sm"
              leftSection={<IconWand size={14} />}
              rightSection={<IconChevronDown size={12} />}
              disabled={!caption.trim() || busy !== null}
              loading={busy === 'rewrite'}
            >
              {t('webMore.social.rewrite')}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            {REWRITES(t).map((r) => (
              <Menu.Item key={r.label} onClick={() => rewrite(r.instruction)}>
                {r.label}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </Group>

      <Collapse expanded={open}>
        <Stack gap="xs" mt="xs">
          <TextInput
            size="xs"
            label={t('webMore.social.aboutLabel')}
            placeholder={t('webMore.social.aboutPh')}
            value={brief}
            onChange={(e) => setBrief(e.currentTarget.value)}
          />
          <Group align="flex-end" gap="xs">
            <Select
              size="xs"
              label={t('webMore.social.format')}
              placeholder={t('webMore.social.aiPicks')}
              clearable
              value={format}
              onChange={setFormat}
              data={(profile?.formats || [])
                .filter((f) => f.available)
                .map((f) => ({ value: f.id, label: f.label }))}
              style={{ flex: 1 }}
            />
            <Button size="xs" onClick={generate} loading={busy === 'draft'} disabled={busy !== null}>
              {t('webMore.social.generate')}
            </Button>
          </Group>
          <Text size="xs" c="dimmed">
            {t('webMore.social.writtenFrom')}
          </Text>
        </Stack>
      </Collapse>

      {basis.length > 0 && (
        <Group gap={4} mt="xs">
          <Text size="xs" c="dimmed">
            {t('webMore.social.basedOn')}
          </Text>
          {basis.map((b) => (
            <Badge key={b} size="xs" variant="light" color="primary" style={{ textTransform: 'none' }}>
              {b}
            </Badge>
          ))}
        </Group>
      )}
      {issues.length > 0 && (
        <Text size="xs" c="orange" mt={4}>
          {issues.join(' · ')}
        </Text>
      )}
      {error && (
        <Alert color="red" mt="xs" p="xs">
          <Text size="xs">{error}</Text>
        </Alert>
      )}
    </Card>
  );
}
