'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Badge,
  Box,
  Button,
  Card,
  Collapse,
  Group,
  MultiSelect,
  Stack,
  Switch,
  Text,
  Textarea,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBook2, IconChevronDown, IconChevronUp, IconFile, IconPhoto, IconRefresh, IconVideo } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { videoStudioService, type StudioProjectDetail, type StudioScriptSource } from '@/services/video-studio.service';
import {
  STUDIO_MAX_PROJECT_REFERENCES,
  STUDIO_MAX_PROJECT_SKILLS,
  STUDIO_REFERENCES_KEY,
  STUDIO_SKILLS_KEY,
  fromTokens,
  mentionsInText,
  studioLibraryService,
  toTokens,
  type StudioBrief,
} from '@/services/video-studio-library.service';
import { ProductMentionInput, type MentionValue } from '../start/ProductMentionInput';
import { StudioOwnAssets } from './StudioOwnAssets';

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The Script step's Brief: skills, reference videos, "Use my own script" (with @product), extra
 * instructions and extra pictures. Saved with `PUT projects/:id/brief`; "Write the plan again"
 * rewrites the script from it.
 */
export function StudioBriefCard({ detail, onChanged }: { detail: StudioProjectDetail; onChanged: () => void }) {
  const { t } = useT();
  const { project, takes } = detail;
  const source = (project.source ?? {}) as StudioScriptSource;
  const locked = takes.length > 0 || !['draft', 'ready_to_record', 'failed'].includes(project.status);
  const [open, setOpen] = useState(!project.script);

  const savedSkills = useMemo(() => source.skillIds ?? [], [source.skillIds]);
  const savedRefs = useMemo(() => source.referenceIds ?? [], [source.referenceIds]);
  const [skillIds, setSkillIds] = useState<string[]>(savedSkills);
  const [referenceIds, setReferenceIds] = useState<string[]>(savedRefs);
  const [ownScript, setOwnScript] = useState(!!source.userScript);
  const [script, setScript] = useState<MentionValue>(fromTokens(source.userScript));
  const [instructions, setInstructions] = useState(source.instructions ?? '');

  useEffect(() => {
    setSkillIds(savedSkills);
    setReferenceIds(savedRefs);
    setOwnScript(!!source.userScript);
    setScript(fromTokens(source.userScript));
    setInstructions(source.instructions ?? '');
  }, [savedSkills, savedRefs, source.userScript, source.instructions]);

  const { data: skillsData } = useQuery({ queryKey: STUDIO_SKILLS_KEY, queryFn: () => studioLibraryService.listSkills(), retry: false });
  const { data: refsData } = useQuery({ queryKey: STUDIO_REFERENCES_KEY, queryFn: () => studioLibraryService.listReferences(), retry: false });
  const skills = skillsData?.skills ?? [];
  const refs = refsData?.references ?? [];

  const userScript = ownScript && script.text.trim() ? toTokens(script.text.trim(), mentionsInText(script.text, script.mentions)) : null;
  const brief: StudioBrief = {
    skillIds: skillIds.length ? skillIds : null,
    referenceIds: referenceIds.length ? referenceIds : null,
    userScript,
    instructions: instructions.trim() || null,
  };
  const dirty =
    !same(skillIds, savedSkills) ||
    !same(referenceIds, savedRefs) ||
    (userScript ?? null) !== (source.userScript ?? null) ||
    (instructions.trim() || null) !== (source.instructions ?? null);

  const save = useMutation({
    mutationFn: async (rewrite: boolean) => {
      if (dirty) await studioLibraryService.setBrief(project.id, brief);
      if (rewrite) await videoStudioService.generateScript(project.id);
      return rewrite;
    },
    onSuccess: (rewrite) => {
      onChanged();
      notifications.show({ color: 'success', message: rewrite ? t('webStudioSkills.brief.rewritten') : t('webStudioSkills.brief.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const pickedSkillNames = skillIds.map((id) => skills.find((s) => s.id === id)?.name).filter(Boolean) as string[];
  const pickedRefNames = referenceIds.map((id) => refs.find((r) => r.id === id)?.title).filter(Boolean) as string[];
  const summary = [
    ...pickedSkillNames.map((n) => ({ icon: IconBook2, text: n })),
    ...pickedRefNames.map((n) => ({ icon: IconVideo, text: n })),
    ...(source.userScript ? [{ icon: IconFile, text: t('webStudioSkills.brief.ownScriptOn') }] : []),
    ...(source.extraAssetKeys?.length ? [{ icon: IconPhoto, text: t('webStudioSkills.assets.count', { n: source.extraAssetKeys.length, max: 10 }) }] : []),
  ];

  return (
    <Card withBorder radius="md" p="md">
      <UnstyledButton onClick={() => setOpen((v) => !v)} aria-expanded={open} w="100%">
        <Group justify="space-between" wrap="nowrap" gap="sm">
          <Box style={{ minWidth: 0 }}>
            <Title order={5}>{t('webStudioSkills.brief.title')}</Title>
            {!open && (
              <Group gap={6} mt={4} wrap="wrap">
                {summary.length ? (
                  summary.map((s, i) => (
                    <Badge key={i} variant="light" color="neutral" leftSection={<s.icon size={12} />} tt="none" maw={220}>
                      {s.text}
                    </Badge>
                  ))
                ) : (
                  <Text size="sm" c="dimmed">{t('webStudioSkills.brief.emptySummary')}</Text>
                )}
              </Group>
            )}
            {open && <Text size="sm" c="dimmed">{t('webStudioSkills.brief.subtitle')}</Text>}
          </Box>
          {open ? <IconChevronUp size={18} /> : <IconChevronDown size={18} />}
        </Group>
      </UnstyledButton>

      <Collapse expanded={open}>
        <Stack gap="md" mt="md">
          <MultiSelect
            label={t('webStudioSkills.brief.skills')}
            description={t('webStudioSkills.brief.skillsHelp', { max: STUDIO_MAX_PROJECT_SKILLS })}
            placeholder={skillIds.length ? undefined : t('webStudioSkills.brief.skillsPlaceholder')}
            maxValues={STUDIO_MAX_PROJECT_SKILLS}
            searchable
            clearable
            disabled={locked}
            value={skillIds}
            onChange={setSkillIds}
            data={[
              { group: t('webStudioSkills.skills.mine'), items: skills.filter((s) => !s.starter).map((s) => ({ value: s.id, label: s.name })) },
              { group: t('webStudioSkills.skills.starters'), items: skills.filter((s) => s.starter).map((s) => ({ value: s.id, label: s.name })) },
            ].filter((g) => g.items.length)}
          />
          <MultiSelect
            label={t('webStudioSkills.brief.references')}
            // With no references the "add one" hint goes in the help line: as a placeholder it is cut on a phone.
            description={
              refs.length
                ? t('webStudioSkills.brief.referencesHelp', { max: STUDIO_MAX_PROJECT_REFERENCES })
                : t('webStudioSkills.chip.noReferencesYet')
            }
            placeholder={referenceIds.length || !refs.length ? undefined : t('webStudioSkills.brief.referencesPlaceholder')}
            maxValues={STUDIO_MAX_PROJECT_REFERENCES}
            searchable
            clearable
            disabled={locked || !refs.length}
            value={referenceIds}
            onChange={setReferenceIds}
            data={refs.map((r) => ({
              value: r.id,
              label: r.status === 'ready' ? r.title : t('webStudioSkills.brief.refNotReady', { name: r.title }),
              disabled: r.status !== 'ready',
            }))}
          />

          <Stack gap="xs">
            <Switch
              label={t('webStudioSkills.brief.ownScript')}
              description={t('webStudioSkills.brief.ownScriptHelp')}
              checked={ownScript}
              disabled={locked}
              onChange={(e) => setOwnScript(e.currentTarget.checked)}
            />
            {ownScript && (
              <ProductMentionInput
                aria-label={t('webStudioSkills.brief.ownScript')}
                placeholder={t('webStudioSkills.brief.ownScriptPlaceholder')}
                value={script}
                onChange={setScript}
                autosize
                minRows={4}
                maxRows={14}
                maxLength={6000}
                disabled={locked}
              />
            )}
          </Stack>

          <Textarea
            label={t('webStudioSkills.brief.instructions')}
            description={t('webStudioSkills.brief.instructionsHelp')}
            placeholder={t('webStudioSkills.brief.instructionsPlaceholder')}
            autosize
            minRows={2}
            maxRows={6}
            maxLength={1500}
            disabled={locked}
            value={instructions}
            onChange={(e) => setInstructions(e.currentTarget.value)}
          />

          <StudioOwnAssets projectId={project.id} hasScript={!!project.script} locked={locked} onChanged={onChanged} />

          <Group justify="flex-end" gap="sm" wrap="wrap">
            <Button variant="default" disabled={locked || !dirty} loading={save.isPending && save.variables === false} onClick={() => save.mutate(false)}>
              {t('webStudioSkills.brief.save')}
            </Button>
            <Button
              leftSection={<IconRefresh size={16} />}
              disabled={locked}
              loading={save.isPending && save.variables === true}
              onClick={() => {
                if (!project.script) save.mutate(true);
                else void askConfirm(t('webStudioSkills.brief.rewriteConfirm')).then((ok) => ok && save.mutate(true));
              }}
            >
              {project.script ? t('webStudioSkills.brief.rewrite') : t('webStudioSkills.brief.write')}
            </Button>
          </Group>
        </Stack>
      </Collapse>
    </Card>
  );
}
