'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Anchor, Button, Card, Collapse, CopyButton, Group, Stack, Text, TextInput, Textarea, Title } from '@mantine/core';
import { IconCheck, IconChevronDown, IconChevronUp, IconCopy, IconSparkles } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

const LIVE_CONNECT_URL = '/dashboard/settings/organization/live-connect';

/** The pitch the prompts are about. Without it the prompts are for a new pitch. */
export interface PitchPromptTarget {
  id: string;
  title: string;
  clientName: string;
  businessType?: string | null;
}

interface PromptFields {
  client: string;
  businessType: string;
  website: string;
  notes: string;
}

// Prompts are pasted into the user's own AI (Claude, ChatGPT…), so they stay in English
// whatever the screen language is: the AI reads them, not the user.
const HEAD = 'You are connected to my Leadhood workspace over MCP. Use its tools.';

function newPitchPrompt(f: PromptFields): string {
  const client = f.client || '<client name>';
  const type = f.businessType || '<business type>';
  const research = f.website
    ? `Read their website ${f.website} (home, about, products or services, projects, contact) and their public pages (Google Maps, IndiaMART, LinkedIn, Instagram) if you can.`
    : 'Search the web for their website and public pages (Google Maps, IndiaMART, LinkedIn, Instagram) and read them.';
  return [
    HEAD,
    `Make a digital pitch for ${client} (${type}).`,
    '',
    `1. Research first. ${research} Note what they sell, who they sell to, their city, size, team roles and how enquiries reach them. Use only facts you found; never invent numbers, clients or years. Write "not found" when you are not sure.`,
    '2. Call get_pitch_guide and follow its HTML rules and suggested outline.',
    `3. Write one complete HTML page made only for ${client}: their words and daily problems, a working interactive demo of the one thing they care about most, an honest "what it needs from you" section and a contact section. It must look good on a phone.`,
    `4. If they are already a lead in Leadhood, find them with search_leads. Save the page with create_pitch (clientName "${client}", businessType "${type}", html, the leadId if you found one, status "draft").`,
    '5. Send me the preview link and a short list of the facts you used and where you found each one. Do not set it live until I say so.',
    ...(f.notes ? ['', `My notes: ${f.notes}`] : []),
  ].join('\n');
}

function improvePrompt(p: PitchPromptTarget, notes: string): string {
  return [
    HEAD,
    `Improve the digital pitch "${p.title}" (pitchId ${p.id}) for ${p.clientName}.`,
    '',
    '1. Call get_pitch_guide, then get_pitch to read the current page.',
    '2. Check it like the client would, on a phone: is the promise clear on the first screen, are the facts about them right, does the demo work, is any part generic or too long.',
    '3. Fix it with update_pitch htmlEdits (small find/replace changes). Send the whole html again only if the page needs a rebuild.',
    '4. Keep the status as it is and tell me what you changed.',
    '',
    `What I want changed: ${notes || '<write your changes here, or let the AI find them>'}`,
  ].join('\n');
}

function followUpPrompt(client: string, p?: PitchPromptTarget): string {
  const find = p
    ? `Call get_pitch_analytics for the pitch "${p.title}" (pitchId ${p.id}).`
    : `Find the pitch for ${client || '<client name>'} with list_pitches, then call get_pitch_analytics for it.`;
  return [
    HEAD,
    find,
    `Tell me in short: did ${p?.clientName || client || 'the client'} open it, how many times, which sections they read longest, what they clicked and what they skipped.`,
    'Then write one short WhatsApp follow-up (2-3 lines, simple words) that picks up from what they read most. Do not send it; show it to me.',
  ].join('\n');
}

function PromptBox({ label, hint, prompt }: { label: string; hint: string; prompt: string }) {
  const { t } = useT();
  return (
    <Stack gap={6}>
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <div>
          <Text fw={600} size="sm">{label}</Text>
          <Text size="xs" c="dimmed">{hint}</Text>
        </div>
        <CopyButton value={prompt}>
          {({ copied, copy }) => (
            <Button size="xs" variant={copied ? 'light' : 'filled'} leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />} onClick={copy}>
              {copied ? t('app.copied') : t('webPitch.prompts.copy')}
            </Button>
          )}
        </CopyButton>
      </Group>
      <Textarea value={prompt} readOnly autosize minRows={3} maxRows={8} styles={{ input: { fontFamily: 'var(--font-mono, monospace)', fontSize: 12 } }} aria-label={label} />
    </Stack>
  );
}

/**
 * Ready-to-copy prompts for making and improving pitches with the user's own AI over MCP.
 * The outside AI does the website research and writing, so no Leadhood AI budget is spent.
 */
export function PitchAiPrompts({ pitch, defaultOpen = false }: { pitch?: PitchPromptTarget; defaultOpen?: boolean }) {
  const { t } = useT();
  const [open, setOpen] = useState(defaultOpen);
  const [f, setF] = useState<PromptFields>({ client: '', businessType: '', website: '', notes: '' });
  const set = (k: keyof PromptFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const v = e.currentTarget.value;
    setF((s) => ({ ...s, [k]: v }));
  };

  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" wrap="nowrap" style={{ cursor: 'pointer' }} onClick={() => setOpen((o) => !o)}>
        <Group gap="xs" wrap="nowrap">
          <IconSparkles size={18} />
          <div>
            <Title order={5}>{t('webPitch.prompts.title')}</Title>
            <Text size="sm" c="dimmed">{t('webPitch.prompts.subtitle')}</Text>
          </div>
        </Group>
        <Button variant="subtle" size="xs" rightSection={open ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}>
          {open ? t('webPitch.prompts.hide') : t('webPitch.prompts.show')}
        </Button>
      </Group>

      <Collapse expanded={open}>
        <Stack gap="md" mt="md">
          <Text size="sm">
            {t('webPitch.prompts.step1')}{' '}
            <Anchor component={Link} href={LIVE_CONNECT_URL} size="sm">{t('webPitch.prompts.connectLink')}</Anchor>
          </Text>
          <Text size="sm">{pitch ? t('webPitch.prompts.step2Edit') : t('webPitch.prompts.step2New')}</Text>

          {pitch ? (
            <>
              <Textarea
                label={t('webPitch.prompts.changesLabel')}
                placeholder={t('webPitch.prompts.changesPlaceholder')}
                value={f.notes}
                onChange={set('notes')}
                autosize
                minRows={2}
              />
              <PromptBox label={t('webPitch.prompts.improve')} hint={t('webPitch.prompts.improveHint')} prompt={improvePrompt(pitch, f.notes.trim())} />
              <PromptBox label={t('webPitch.prompts.followUp')} hint={t('webPitch.prompts.followUpHint')} prompt={followUpPrompt(pitch.clientName, pitch)} />
            </>
          ) : (
            <>
              <Group grow wrap="wrap" align="flex-start">
                <TextInput label={t('webPitch.field.clientName')} placeholder={t('webPitch.field.clientNamePlaceholder')} value={f.client} onChange={set('client')} miw={200} />
                <TextInput label={t('webPitch.field.businessType')} placeholder={t('webPitch.field.businessTypePlaceholder')} value={f.businessType} onChange={set('businessType')} miw={200} />
                <TextInput label={t('webPitch.prompts.website')} placeholder="https://" value={f.website} onChange={set('website')} miw={200} />
              </Group>
              <Textarea
                label={t('webPitch.prompts.notesLabel')}
                placeholder={t('webPitch.prompts.notesPlaceholder')}
                value={f.notes}
                onChange={set('notes')}
                autosize
                minRows={2}
              />
              <PromptBox
                label={t('webPitch.prompts.newPitch')}
                hint={t('webPitch.prompts.newPitchHint')}
                prompt={newPitchPrompt({ client: f.client.trim(), businessType: f.businessType.trim(), website: f.website.trim(), notes: f.notes.trim() })}
              />
              <PromptBox label={t('webPitch.prompts.followUp')} hint={t('webPitch.prompts.followUpHint')} prompt={followUpPrompt(f.client.trim())} />
            </>
          )}
          <Text size="xs" c="dimmed">{t('webPitch.prompts.step3')}</Text>
        </Stack>
      </Collapse>
    </Card>
  );
}
