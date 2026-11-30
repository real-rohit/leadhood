'use client';

import { useState } from 'react';
import { ActionIcon, Box, Button, Collapse, Group, Paper, Stack, Text, ThemeIcon, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconCheck, IconChevronDown, IconChevronRight, IconCopy, IconExclamationCircle } from '@tabler/icons-react';
import { APP_MESSAGES, useT, type AppKey, type AppT } from '@/i18n/app';
import type { StudioIssue, StudioProjectDetail } from '@/services/video-studio.service';
import { wizardLanguageOf, type WizardLanguage, type WizardStep } from './wizard.util';

/** What a fix button can do; the step screen that shows the card supplies these. */
export interface StudioIssueActions {
  /** Run the AI edit again (from a pipeline step). */
  rerun: (fromStep?: string) => void;
  /** Switch the video language, then run the AI edit again. */
  setLanguage: (lang: WizardLanguage) => void;
  playTake: (takeId: string) => void;
  deleteTake: (takeId: string) => void;
  keepTake: (takeId: string, what: 'landscape' | 'low_audio') => void;
  /** Make one AI scene again. */
  remakeScene: (slotId: string) => void;
  /** Put a product photo on one scene. */
  productPhoto: (slotId: string) => void;
  /** AI clips from Leadhood (Veo) instead of Flow, then make the scene again. */
  useVentaiq: (slotId?: string) => void;
  /** Put the video together again (a preview render; no credits again). */
  render: () => void;
  goStep: (step: WizardStep) => void;
  /** "Record now": open the camera and start a take (falls back to the Record step). */
  record?: () => void;
  /** "Upload a video": open the file picker (falls back to the Record step). */
  upload?: () => void;
  /** The 3 checks before recording are not done yet: Record now says so and leads to them. */
  recordNeedsChecks?: boolean;
  /** Open the chat with a prefilled question. */
  ask: (prefill: string) => void;
  refresh: () => void;
  /** Which fix is running (its label key). */
  busy?: string | null;
}

/** t() with a key built at run time (the card keys follow the issue code). */
export type LooseT = (key: string, params?: Record<string, string | number>) => string;
export const loose = (t: AppT): LooseT => (key, params) => t(key as AppKey, params);
const known = (key: string) => key in APP_MESSAGES;

interface Fix {
  key: string;
  label: string;
  run: () => void;
}

const LANG_NAME: Record<WizardLanguage, string> = { hinglish: 'webStudioWizard.lang.hinglish', hi: 'webStudioWizard.lang.hi', en: 'webStudioWizard.lang.en' };

/** The fix buttons of one card, the most likely fix first. */
function fixesFor(t: LooseT, issue: StudioIssue, a: StudioIssueActions, askName: string): Fix[] {
  const take = issue.takeId;
  const slot = issue.slotId;
  const f = (key: string, run: () => void, params?: Record<string, string>): Fix => ({ key, label: t(`webStudioWizard.fix.${key}`, params), run });
  const ask = f('ask', () => a.ask(t(`webStudioWizard.issue.${issue.code}.title`, paramsOf(t, issue))), { name: askName });
  switch (issue.code) {
    case 'STT_EMPTY_TRANSCRIPT':
      return [
        f('rerun', () => a.rerun('transcribe')),
        ...(take ? [f('playTake', () => a.playTake(take))] : []),
        f('newTake', () => a.goStep('present')),
        f('changeLanguage', () => a.goStep('script')),
      ];
    case 'STT_LANG_MISMATCH': {
      const spoken = wizardLanguageOf(String(issue.detail.scriptLanguage ?? ''));
      return [f('setLanguage', () => a.setLanguage(spoken), { lang: t(LANG_NAME[spoken]) }), f('changeLanguage', () => a.goStep('script'))];
    }
    case 'STT_PROVIDER_ERROR':
      return [f('rerun', () => a.rerun('transcribe')), ask];
    case 'TAKE_LANDSCAPE':
      return take ? [f('recordAgain', () => a.deleteTake(take)), f('keep', () => a.keepTake(take, 'landscape'))] : [];
    case 'TAKE_LOW_AUDIO':
      return take ? [f('recordAgain', () => a.deleteTake(take)), f('keep', () => a.keepTake(take, 'low_audio'))] : [];
    case 'NO_TAKES':
      return [
        a.recordNeedsChecks ? f('checksFirst', () => (a.record ?? (() => a.goStep('present')))()) : f('record', () => (a.record ?? (() => a.goStep('present')))()),
        f('upload', () => (a.upload ?? (() => a.goStep('present')))()),
      ];
    case 'BROLL_PROVIDER_TIMEOUT':
      return slot ? [f('remake', () => a.remakeScene(slot)), f('productPhoto', () => a.productPhoto(slot))] : [f('rerun', () => a.rerun('generate'))];
    case 'AI_CAP_REACHED':
      return [f('cheaper', () => a.goStep('scenes'))];
    case 'LOW_BALANCE':
      return [f('addCredits', () => window.open('/dashboard/settings/billing#ai-credits', '_blank', 'noopener')), f('cheaper', () => a.goStep('scenes'))];
    case 'AVATAR_NOT_READY':
      return [f('usePresenter', () => a.goStep('present')), f('checkAgain', () => a.refresh())];
    case 'VOICE_NOT_CONNECTED':
      return [f('otherVoice', () => a.goStep('present')), f('connect', () => window.open('/dashboard/settings/organization/ai', '_blank', 'noopener'))];
    case 'FLOW_OFFLINE':
      return [f('useVentaiq', () => a.useVentaiq(slot)), f('flowSettings', () => window.open('/dashboard/social/studio?tab=settings', '_blank', 'noopener'))];
    case 'FLOW_DAILY_CAP':
      return [f('useVentaiq', () => a.useVentaiq(slot))];
    case 'RENDER_FAILED':
      return [f('rejoin', () => a.render())];
    case 'POST_TOKEN_EXPIRED':
      return [f('reconnect', () => window.open('/dashboard/social?tab=instagram', '_blank', 'noopener'))];
    default:
      return [f('rerun', () => a.rerun(String(issue.detail.step ?? '') || undefined)), ask];
  }
}

/** The words a card's sentences fill in (take number, size, language names, sound level). */
function paramsOf(t: LooseT, issue: StudioIssue): Record<string, string> {
  const d = issue.detail;
  const lang = wizardLanguageOf(String(d.language ?? ''));
  const spoken = wizardLanguageOf(String(d.scriptLanguage ?? ''));
  return {
    take: issue.takeNumber ? t('webStudioWizard.card.take', { n: issue.takeNumber }) : t('webStudioWizard.card.thisTake'),
    size: String(d.size ?? '').replace('x', '×'),
    aspect: String(d.aspect ?? ''),
    db: d.audioDb === null || d.audioDb === undefined ? '?' : String(d.audioDb),
    lang: t(LANG_NAME[lang]),
    spoken: t(LANG_NAME[spoken]),
  };
}

/** The developer detail as one copyable line: code · step · key=value … */
export function issueDevLine(issue: StudioIssue): string {
  const parts = [issue.code, ...Object.entries(issue.detail).filter(([, v]) => v !== null && v !== '').map(([k, v]) => `${k}=${v}`)];
  return parts.join(' · ');
}

const WHY_KEYS = ['why1', 'why2', 'why3'];

/**
 * One error card (canvas section 3): a plain title, what happened (and what is safe), the likely
 * reasons (most common first), one primary fix and up to three more, and the developer detail
 * (collapsed, with a copy button).
 */
export function StudioErrorCard({ issue, actions, askName }: { issue: StudioIssue; actions: StudioIssueActions; askName: string }) {
  const t = loose(useT().t);
  const [devOpen, setDevOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const params = paramsOf(t, issue);
  const base = `webStudioWizard.issue.${issue.code}`;
  const whys = WHY_KEYS.map((k) => `${base}.${k}`).filter(known).map((k) => t(k, params));
  const fixes = fixesFor(t, issue, actions, askName).slice(0, 4);
  const warn = issue.severity === 'warning';
  const dev = issueDevLine(issue);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(dev);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the text stays visible to select by hand.
    }
  };

  return (
    <Paper
      withBorder
      radius="md"
      p="sm"
      data-testid="studio-error-card"
      data-code={issue.code}
      style={{ borderColor: warn ? 'var(--mantine-color-warning-filled)' : 'var(--mantine-color-danger-filled)', background: warn ? 'var(--mantine-color-warning-light)' : 'var(--mantine-color-danger-light)' }}
    >
      <Stack gap={8}>
        <Group gap={8} wrap="nowrap" align="flex-start">
          <ThemeIcon size={24} radius="xl" color={warn ? 'warning' : 'danger'} variant="filled" style={{ flex: 'none' }}>
            {warn ? <IconAlertTriangle size={14} /> : <IconExclamationCircle size={14} />}
          </ThemeIcon>
          <Text fw={700} size="sm" style={{ flex: 1 }}>
            {t(`${base}.title`, params)}
          </Text>
        </Group>
        <Box>
          <Text size="xs" fw={600} c="dimmed">{t('webStudioWizard.card.what')}</Text>
          <Text size="sm">{t(`${base}.what`, params)}</Text>
        </Box>
        {whys.length > 0 && (
          <Box>
            <Text size="xs" fw={600} c="dimmed">{t('webStudioWizard.card.why')}</Text>
            <Stack gap={0}>
              {whys.map((w) => (
                <Text key={w} size="sm">• {w}</Text>
              ))}
            </Stack>
          </Box>
        )}
        {fixes.length > 0 && (
          <Group gap={6} wrap="wrap">
            {fixes.map((fix, i) => (
              <Button
                key={fix.key}
                size="xs"
                variant={i === 0 ? 'filled' : 'default'}
                color={i === 0 ? (warn ? 'warning' : 'danger') : undefined}
                loading={actions.busy === fix.key}
                onClick={fix.run}
                data-testid={`studio-fix-${fix.key}`}
              >
                {fix.label}
              </Button>
            ))}
          </Group>
        )}
        <Box>
          <UnstyledButton onClick={() => setDevOpen((o) => !o)} aria-expanded={devOpen}>
            <Group gap={4} wrap="nowrap">
              {devOpen ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
              <Text size="xs" c="dimmed">{t('webStudioWizard.card.dev')}</Text>
            </Group>
          </UnstyledButton>
          <Collapse expanded={devOpen}>
            <Group gap={4} wrap="nowrap" align="flex-start" mt={4}>
              <Text size="xs" ff="monospace" c="dimmed" style={{ flex: 1, wordBreak: 'break-all' }} data-testid="studio-error-dev">
                {dev}
              </Text>
              <Tooltip label={copied ? t('webStudioWizard.card.copied') : t('webStudioWizard.card.copy')} withArrow>
                <ActionIcon size="sm" variant="subtle" color="neutral" onClick={copy} aria-label={t('webStudioWizard.card.copy')}>
                  {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                </ActionIcon>
              </Tooltip>
            </Group>
          </Collapse>
        </Box>
      </Stack>
    </Paper>
  );
}

/** The open cards of one step (errors first). */
export function StudioIssueCards({
  issues,
  actions,
  askName,
}: {
  issues: StudioIssue[];
  actions: StudioIssueActions;
  askName: string;
  detail?: StudioProjectDetail;
}) {
  if (!issues.length) return null;
  return (
    <Stack gap="xs" data-testid="studio-issue-cards">
      {issues.map((i) => (
        <StudioErrorCard key={`${i.code}-${i.takeId ?? i.slotId ?? ''}`} issue={i} actions={actions} askName={askName} />
      ))}
    </Stack>
  );
}
