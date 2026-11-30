'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Center, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { videoStudioService } from '@/services/video-studio.service';
import { STUDIO_CONFIG_KEY, STUDIO_PROJECTS_KEY } from '../StudioShell';
import { StudioNotEnabled } from '../StudioNotEnabled';
import { loose } from './StudioErrorCard';
import { WizardFrame, type WizardStripItem } from './WizardFrame';
import { WizardPreview } from './WizardPreview';
import { AboutForm, MethodPicker, aboutLanguage, aboutReady, type AboutValue } from './WizardSteps';
import {
  WIZARD_LANGUAGE_SAMPLE,
  WIZARD_METHOD_INFO,
  rememberMethod,
  saveView,
  scriptFromPasted,
  scriptSeconds,
  splitPastedBrief,
  wizardLanguageOf,
  wizardStepsFor,
  type WizardMethod,
} from './wizard.util';

/** The title a video starts with when it is made before its topic (the person can rename it; stored data is English). */
const UPLOAD_TITLE = 'My video';
/** Ways whose next step is in the video itself (the upload, or the avatar), not the topic. */
const STARTS_IN_PROJECT: WizardMethod[] = ['camera', 'upload', 'myavatar', 'stockavatar'];

/**
 * "New video", step by step: the way (step 1) and what it is about (step 2) before anything is
 * made; "Next: Write the script" makes the project, writes the script and opens the video at the
 * script step. Nothing paid happens here.
 */
export function StudioWizardNew() {
  const { t, lang } = useT();
  const tk = loose(t);
  const router = useRouter();
  const queryClient = useQueryClient();
  const configQuery = useQuery({ queryKey: STUDIO_CONFIG_KEY, queryFn: () => videoStudioService.config(), retry: false, staleTime: 60_000 });
  const config = configQuery.data;
  const [step, setStep] = useState<'method' | 'about'>('method');
  const [method, setMethod] = useState<WizardMethod | null>(null);
  const [about, setAbout] = useState<AboutValue | null>(null);
  const value: AboutValue = about ?? {
    mode: 'paste',
    script: '',
    topic: '',
    productId: null,
    offer: '',
    seconds: config?.settings.targetSeconds ?? 30,
    // The reader's own language first (a Hinglish reader speaks Hinglish), then the Studio default.
    language: lang === 'hinglish' ? 'hinglish' : lang === 'hindi' ? 'hi' : wizardLanguageOf(config?.settings.language),
    aspect: '9:16',
  };

  const create = useMutation({
    mutationFn: async () => {
      const m = method as WizardMethod;
      if (STARTS_IN_PROJECT.includes(m)) {
        // "A video I already have" / an avatar: the video or the avatar comes before the topic.
        const project = await videoStudioService.createProject({ title: UPLOAD_TITLE, aspect: value.aspect, language: value.language, preset: WIZARD_METHOD_INFO[m].preset, source: {} });
        rememberMethod(project.id, m);
        saveView(project.id, 'steps');
        return project;
      }
      const language = aboutLanguage(value);
      if (value.mode === 'paste') {
        // The person's own script: its language and length are read from it; the AI writes nothing.
        const text = value.script.trim();
        const script = scriptFromPasted(text, language);
        const { directions } = splitPastedBrief(text);
        const project = await videoStudioService.createProject({
          title: script.title || UPLOAD_TITLE,
          aspect: value.aspect,
          language,
          preset: WIZARD_METHOD_INFO[m].preset,
          source: {
            topic: script.title || UPLOAD_TITLE,
            productIds: [],
            targetSeconds: Math.max(5, scriptSeconds(text)),
            // A pasted brief's directions (Scene, SFX…) guide the scenes; they are not spoken.
            ...(directions ? { instructions: directions.slice(0, 2000) } : {}),
          },
        });
        rememberMethod(project.id, m);
        saveView(project.id, 'steps');
        await videoStudioService.updateProject(project.id, { script, language });
        return project;
      }
      const project = await videoStudioService.createProject({
        aspect: value.aspect,
        language,
        preset: WIZARD_METHOD_INFO[m].preset,
        source: {
          topic: value.topic.trim(),
          productIds: value.productId ? [value.productId] : [],
          targetSeconds: value.seconds,
          ...(value.offer.trim() ? { brief: `Offer to mention: ${value.offer.trim()}` } : {}),
        },
      });
      rememberMethod(project.id, m);
      saveView(project.id, 'steps');
      try {
        await videoStudioService.generateScript(project.id);
      } catch (e) {
        notifications.show({ color: 'warning', message: (e as Error)?.message || t('webStudio.new.scriptFailedBody') });
      }
      return project;
    },
    onSuccess: (project) => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
      router.replace(`/dashboard/social/studio/${project.id}`);
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  if (configQuery.isLoading) {
    return (
      <Center mih={320}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (configQuery.isError) {
    return (
      <Box p="md">
        <Alert color="danger" title={t('webStudio.error.loadTitle')}>
          <Button size="xs" variant="light" onClick={() => configQuery.refetch()}>{t('webStudio.action.retry')}</Button>
        </Alert>
      </Box>
    );
  }
  if (!config?.enabled) return <StudioNotEnabled />;

  // The script step of this page is "about" (paste the script or a line for the AI).
  const isHere = (s: string) => (s === 'script' && !STARTS_IN_PROJECT.includes(method as WizardMethod) ? 'about' : s) === step;
  const strip: WizardStripItem[] = wizardStepsFor(method).map((s) => ({
    key: s,
    label: tk(`webStudioWizard.step.${
      s === 'present'
        ? method === 'upload' ? 'upload' : method === 'faceless' || method === 'pureai' ? 'voice' : 'record'
        : s === 'script' && method === 'upload' ? 'heard' : s === 'script' && (method === 'camera' || method === 'myavatar' || method === 'stockavatar') ? 'paste' : s === 'avatar' ? 'pickAvatar' : s
    }`),
    active: isHere(s),
    state: isHere(s) ? 'now' : s === 'method' && step === 'about' ? 'done' : 'later',
    onClick: s === 'method' ? () => setStep('method') : s === 'script' && method && !STARTS_IN_PROJECT.includes(method) ? () => setStep('about') : undefined,
  }));

  return (
    <Box p={{ base: 'xs', sm: 'md' }}>
      <Stack gap="sm">
        <Group gap="xs" wrap="nowrap">
          <Button component={Link} href="/dashboard/social/studio" variant="subtle" color="neutral" size="xs" leftSection={<IconArrowLeft size={14} />}>
            {t('webStudio.shell.back')}
          </Button>
        </Group>
        <Box>
          <Title order={3}>{t('webStudioWizard.newTitle')}</Title>
          <Text size="sm" c="dimmed">{t('webStudioWizard.newIntro')}</Text>
        </Box>
        <WizardFrame
          strip={strip}
          title={step === 'about' ? t('webStudioWizard.step.write.title') : tk(`webStudioWizard.step.${step}.title`)}
          help={step === 'about' ? t('webStudioWizard.step.write.help') : tk(`webStudioWizard.step.${step}.help`)}
          preview={
            <WizardPreview
              aspect={value.aspect}
              lines={step === 'about' ? [(value.mode === 'paste' ? splitPastedBrief(value.script).spoken.split(/\n|(?<=[.!?।])\s+/)[0] : value.topic) || WIZARD_LANGUAGE_SAMPLE[value.language]] : []}
            />
          }
          height={null}
          onBack={step === 'about' ? () => setStep('method') : null}
          next={
            step === 'method'
              ? method && STARTS_IN_PROJECT.includes(method)
                ? {
                    label: t('webStudioWizard.next', { step: t(method === 'upload' ? 'webStudioWizard.step.upload' : method === 'camera' ? 'webStudioWizard.step.script' : 'webStudioWizard.step.pickAvatar') }),
                    loading: create.isPending,
                    onClick: () => create.mutate(),
                  }
                : {
                    label: t('webStudioWizard.next', { step: t('webStudioWizard.step.script') }),
                    disabled: !method,
                    blockReason: t('webStudioWizard.block.method'),
                    onClick: () => setStep('about'),
                  }
              : {
                  label: value.mode === 'paste' ? t('webStudioWizard.about.usePasted') : t('webStudioWizard.next', { step: t('webStudioWizard.about.create') }),
                  disabled: !aboutReady(value),
                  blockReason: value.mode === 'paste' ? t('webStudioWizard.block.paste') : t('webStudioWizard.block.topic'),
                  loading: create.isPending,
                  onClick: () => create.mutate(),
                }
          }
        >
          {step === 'method' ? (
            <MethodPicker value={method} onPick={setMethod} />
          ) : (
            <Stack gap="sm">
              {create.isPending && <Text size="sm" c="dimmed">{t('webStudioWizard.about.creating')}</Text>}
              <AboutForm value={value} onChange={setAbout} />
            </Stack>
          )}
        </WizardFrame>
      </Stack>
    </Box>
  );
}
