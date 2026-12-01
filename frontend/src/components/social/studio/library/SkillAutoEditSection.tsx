'use client';

import { NumberInput, Select, SimpleGrid, Stack, Switch, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import {
  STUDIO_AUTO_EDIT_BG_FILLS,
  STUDIO_AUTO_EDIT_BG_REMOVALS,
  STUDIO_AUTO_EDIT_LEVELS,
  STUDIO_AUTO_EDIT_MAX_AI_CLIPS,
  STUDIO_AUTO_EDIT_QUALITIES,
  STUDIO_AUTO_EDIT_SCENES,
  STUDIO_DEFAULT_AUTO_EDIT,
  type StudioSkillAutoEdit,
} from '@/services/video-studio-library.service';

/**
 * "Auto edit settings" of a skill: how picking it sets up an uploaded talking-head video (edit
 * level, quality, scenes, AI clips, background, captions, music, sound effects, end card).
 * Off = the skill has none (the person's own settings stay; Auto edit uses the defaults).
 */
export function SkillAutoEditSection({
  value,
  onChange,
}: {
  value: StudioSkillAutoEdit | null | undefined;
  onChange: (v: StudioSkillAutoEdit | null) => void;
}) {
  const { t } = useT();
  const on = !!value;
  const a = value ?? STUDIO_DEFAULT_AUTO_EDIT;
  const set = (patch: Partial<StudioSkillAutoEdit>) => onChange({ ...a, ...patch });
  const setBg = (patch: Partial<StudioSkillAutoEdit['background']>) => {
    const bg = { ...a.background, ...patch };
    // Soft blur keeps the person's own background, so it can only be blurred.
    if (patch.removal === 'soft') bg.fill = 'blur';
    else if (patch.fill === 'blur') bg.removal = 'soft';
    else if (patch.removal && bg.fill === 'blur') bg.fill = 'ai_from_theme';
    else if (patch.fill && bg.removal === 'soft') bg.removal = 'portrait';
    if (bg.removal === 'soft') bg.polish = false;
    onChange({ ...a, background: bg });
  };
  const opts = <T extends string>(list: readonly T[], group: string) =>
    list.map((v) => ({ value: v, label: t(`webStudioAutoEdit.${group}.${v}` as Parameters<typeof t>[0]) }));

  return (
    <Stack gap="sm">
      <Text size="xs" c="dimmed">{t('webStudioAutoEdit.skill.help')}</Text>
      <Switch
        label={t('webStudioAutoEdit.skill.on')}
        description={t('webStudioAutoEdit.skill.onHelp')}
        checked={on}
        onChange={(e) => onChange(e.currentTarget.checked ? { ...STUDIO_DEFAULT_AUTO_EDIT, background: { ...STUDIO_DEFAULT_AUTO_EDIT.background } } : null)}
      />
      {on && (
        <>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <Select
              label={t('webStudioAutoEdit.skill.editLevel')}
              allowDeselect={false}
              value={a.editLevel}
              data={opts(STUDIO_AUTO_EDIT_LEVELS, 'level')}
              onChange={(v) => v && set({ editLevel: v as StudioSkillAutoEdit['editLevel'] })}
            />
            <Select
              label={t('webStudioAutoEdit.skill.quality')}
              allowDeselect={false}
              value={a.editQuality}
              data={opts(STUDIO_AUTO_EDIT_QUALITIES, 'quality')}
              onChange={(v) => v && set({ editQuality: v as StudioSkillAutoEdit['editQuality'] })}
            />
            <Select
              label={t('webStudioAutoEdit.skill.scenes')}
              allowDeselect={false}
              disabled={a.editLevel !== 'full'}
              value={a.scenes}
              data={opts(STUDIO_AUTO_EDIT_SCENES, 'scenes')}
              onChange={(v) => v && set({ scenes: v as StudioSkillAutoEdit['scenes'] })}
            />
          </SimpleGrid>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Switch
              label={t('webStudioAutoEdit.skill.aiVideo')}
              description={t('webStudioAutoEdit.skill.aiVideoHelp')}
              checked={a.aiVideo}
              onChange={(e) => set({ aiVideo: e.currentTarget.checked, maxAiVideoClips: e.currentTarget.checked ? Math.max(1, a.maxAiVideoClips) : 0 })}
            />
            <NumberInput
              label={t('webStudioAutoEdit.skill.maxClips')}
              min={0}
              max={STUDIO_AUTO_EDIT_MAX_AI_CLIPS}
              disabled={!a.aiVideo}
              value={a.maxAiVideoClips}
              onChange={(v) => set({ maxAiVideoClips: Math.max(0, Math.min(STUDIO_AUTO_EDIT_MAX_AI_CLIPS, Number(v) || 0)) })}
            />
          </SimpleGrid>
          <Switch
            label={t('webStudioAutoEdit.skill.bgReplace')}
            description={t('webStudioAutoEdit.skill.bgReplaceHelp')}
            checked={a.background.replace}
            onChange={(e) => setBg({ replace: e.currentTarget.checked })}
          />
          {a.background.replace && (
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <Select
                label={t('webStudioAutoEdit.skill.bgRemoval')}
                allowDeselect={false}
                value={a.background.removal}
                data={opts(STUDIO_AUTO_EDIT_BG_REMOVALS, 'removal')}
                onChange={(v) => v && setBg({ removal: v as StudioSkillAutoEdit['background']['removal'] })}
              />
              <Select
                label={t('webStudioAutoEdit.skill.bgFill')}
                allowDeselect={false}
                value={a.background.fill}
                data={opts(STUDIO_AUTO_EDIT_BG_FILLS, 'fill')}
                onChange={(v) => v && setBg({ fill: v as StudioSkillAutoEdit['background']['fill'] })}
              />
              <Switch
                mt={{ base: 0, sm: 28 }}
                label={t('webStudioAutoEdit.skill.bgPolish')}
                disabled={a.background.removal === 'soft'}
                checked={a.background.polish}
                onChange={(e) => setBg({ polish: e.currentTarget.checked })}
              />
            </SimpleGrid>
          )}
          <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
            <Switch label={t('webStudioAutoEdit.skill.captions')} checked={a.captions} onChange={(e) => set({ captions: e.currentTarget.checked })} />
            <Switch label={t('webStudioAutoEdit.skill.music')} checked={a.music} onChange={(e) => set({ music: e.currentTarget.checked })} />
            <Switch label={t('webStudioAutoEdit.skill.sfx')} checked={a.sfx} onChange={(e) => set({ sfx: e.currentTarget.checked })} />
            <Switch label={t('webStudioAutoEdit.skill.endCard')} checked={a.endCard} onChange={(e) => set({ endCard: e.currentTarget.checked })} />
            <Switch label={t('webStudioAutoEdit.skill.faceSafe')} checked={a.faceSafeOverlays} onChange={(e) => set({ faceSafeOverlays: e.currentTarget.checked })} />
          </SimpleGrid>
        </>
      )}
    </Stack>
  );
}
