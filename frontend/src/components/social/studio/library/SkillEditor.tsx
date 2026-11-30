'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Accordion,
  ActionIcon,
  Alert,
  Avatar,
  Badge,
  Box,
  Button,
  Group,
  Modal,
  Paper,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconFileText, IconPhoto, IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  STUDIO_SKILL_ASSET_ROLES,
  STUDIO_SKILL_LIMITS,
  studioLibraryService,
  templateSlots,
  type StudioSkill,
  type StudioSkillAsset,
  type StudioSkillAssetRole,
  type StudioSkillDraft,
} from '@/services/video-studio-library.service';
import { cssVar } from '@/theme/tokens.generated';
import { StringListEditor } from './StringListEditor';
import { SkillAutoEditSection } from './SkillAutoEditSection';

const clean = (list: string[]) => list.map((s) => s.trim()).filter(Boolean);

/** A skill image with its role (logo / screenshot / end card / other). Saved skills show a thumbnail. */
function AssetRow({
  skillId,
  asset,
  onRole,
  onRemove,
}: {
  skillId: string | null;
  asset: StudioSkillAsset;
  onRole: (role: StudioSkillAssetRole) => void;
  onRemove: () => void;
}) {
  const { t } = useT();
  const { data: url } = useQuery({
    queryKey: ['video-studio', 'skill-asset', skillId, asset.id],
    queryFn: () => studioLibraryService.skillAssetUrl(skillId!, asset.id),
    enabled: !!skillId,
    retry: false,
    staleTime: 10 * 60_000,
  });
  return (
    <Group gap="sm" wrap="nowrap">
      <Avatar src={url ?? null} radius="sm" size={48} alt="">
        <IconPhoto size={20} />
      </Avatar>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" lineClamp={1}>{asset.name}</Text>
        <Text size="xs" c="dimmed">{Math.max(1, Math.round(asset.bytes / 1024))} KB</Text>
      </Box>
      <Select
        aria-label={t('webStudioSkills.editor.assetRole', { name: asset.name })}
        w={150}
        size="xs"
        allowDeselect={false}
        value={asset.role}
        onChange={(v) => v && onRole(v as StudioSkillAssetRole)}
        data={STUDIO_SKILL_ASSET_ROLES.map((r) => ({ value: r, label: t(`webStudioSkills.role.${r}`) }))}
      />
      <ActionIcon variant="subtle" color="neutral" aria-label={t('webStudioSkills.editor.removeAsset', { name: asset.name })} onClick={onRemove}>
        <IconTrash size={16} />
      </ActionIcon>
    </Group>
  );
}

/** Section title with a count badge (the review screen's accordion items). */
function SectionTitle({ title, count }: { title: string; count?: number }) {
  return (
    <Group gap="xs">
      <Text fw={600} size="sm">{title}</Text>
      {count !== undefined && <Badge size="sm" variant="light" color={count ? 'primary' : 'neutral'}>{count}</Badge>}
    </Group>
  );
}

/**
 * Review / edit one skill: every parsed part (name, description, output steps, templates with
 * [SLOT] chips, brand rules, QA, variety, docs, images with roles), then Save. Used after an
 * import or an AI draft (nothing is saved until Save), for "Write my own" and for editing.
 */
export function SkillEditor({
  opened,
  onClose,
  initial,
  skill,
  notes,
  onSaved,
}: {
  opened: boolean;
  onClose: () => void;
  /** The draft to review (parse / AI / empty form). */
  initial: StudioSkillDraft | null;
  /** Set when editing a saved skill. */
  skill?: StudioSkill | null;
  notes?: string[];
  onSaved: (skill: StudioSkill) => void;
}) {
  const { t } = useT();
  const phone = useMediaQuery('(max-width: 48em)');
  const [draft, setDraft] = useState<StudioSkillDraft | null>(initial);
  useEffect(() => setDraft(initial), [initial]);

  const set = <K extends keyof StudioSkillDraft>(key: K, v: StudioSkillDraft[K]) => setDraft((d) => (d ? { ...d, [key]: v } : d));

  const save = useMutation({
    mutationFn: async () => {
      if (!draft) throw new Error('No skill');
      // Only the draft's own keys (a saved skill also carries id, learnedRules, dates).
      const body: StudioSkillDraft = {
        slug: draft.slug,
        source: draft.source,
        instructions: draft.instructions,
        docs: draft.docs,
        assets: draft.assets,
        autoEdit: draft.autoEdit ?? null,
        name: draft.name.trim(),
        description: draft.description.trim(),
        outputSteps: clean(draft.outputSteps),
        brandRules: clean(draft.brandRules),
        qaChecklist: clean(draft.qaChecklist),
        varietyRules: clean(draft.varietyRules),
        promptTemplates: draft.promptTemplates
          .filter((p) => p.body.trim())
          .map((p) => ({ ...p, title: p.title.trim() || t('webStudioSkills.editor.templateUntitled'), slots: templateSlots(p.body) })),
      };
      return skill && !skill.starter ? studioLibraryService.updateSkill(skill.id, body) : studioLibraryService.createSkill(body);
    },
    onSuccess: (saved) => {
      notifications.show({ color: 'success', message: t('webStudioSkills.editor.saved', { name: saved.name }) });
      onSaved(saved);
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  if (!draft) return null;
  const busy = save.isPending;
  const isNew = !skill || skill.starter;

  return (
    <Modal
      opened={opened}
      onClose={() => !busy && onClose()}
      fullScreen={phone}
      size={860}
      title={<Text fw={700}>{isNew ? t('webStudioSkills.editor.reviewTitle') : t('webStudioSkills.editor.editTitle')}</Text>}
      closeOnClickOutside={false}
    >
      <Stack gap="md" pb={72}>
        {isNew && <Text size="sm" c="dimmed">{t('webStudioSkills.editor.reviewIntro')}</Text>}
        {!!notes?.length && (
          <Alert color="info" title={t('webStudioSkills.editor.notesTitle')} p="sm">
            <Stack gap={2}>
              {notes.map((n, i) => (
                <Text key={i} size="sm">{n}</Text>
              ))}
            </Stack>
          </Alert>
        )}

        <TextInput
          label={t('webStudioSkills.editor.name')}
          placeholder={t('webStudioSkills.editor.namePlaceholder')}
          required
          maxLength={STUDIO_SKILL_LIMITS.nameChars}
          value={draft.name}
          onChange={(e) => set('name', e.currentTarget.value)}
        />
        <Textarea
          label={t('webStudioSkills.editor.description')}
          description={t('webStudioSkills.editor.descriptionHelp')}
          autosize
          minRows={2}
          maxRows={5}
          maxLength={STUDIO_SKILL_LIMITS.descriptionChars}
          value={draft.description}
          onChange={(e) => set('description', e.currentTarget.value)}
        />

        <Accordion multiple variant="separated" radius="md" defaultValue={['steps', 'templates', 'brand']}>
          <Accordion.Item value="instructions">
            <Accordion.Control><SectionTitle title={t('webStudioSkills.editor.instructions')} /></Accordion.Control>
            <Accordion.Panel>
              <Textarea
                aria-label={t('webStudioSkills.editor.instructions')}
                description={t('webStudioSkills.editor.instructionsHelp')}
                autosize
                minRows={4}
                maxRows={16}
                maxLength={STUDIO_SKILL_LIMITS.instructionsChars}
                value={draft.instructions}
                onChange={(e) => set('instructions', e.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 13 } }}
              />
            </Accordion.Panel>
          </Accordion.Item>

          <Accordion.Item value="steps">
            <Accordion.Control><SectionTitle title={t('webStudioSkills.editor.outputSteps')} count={clean(draft.outputSteps).length} /></Accordion.Control>
            <Accordion.Panel>
              <StringListEditor
                hideLabel
                label={t('webStudioSkills.editor.outputSteps')}
                help={t('webStudioSkills.editor.outputStepsHelp')}
                numbered
                items={draft.outputSteps}
                onChange={(v) => set('outputSteps', v)}
              />
            </Accordion.Panel>
          </Accordion.Item>

          <Accordion.Item value="templates">
            <Accordion.Control><SectionTitle title={t('webStudioSkills.editor.templates')} count={draft.promptTemplates.length} /></Accordion.Control>
            <Accordion.Panel>
              <Stack gap="sm">
                <Text size="xs" c="dimmed">{t('webStudioSkills.editor.templatesHelp')}</Text>
                {draft.promptTemplates.map((p, i) => {
                  const slots = templateSlots(p.body);
                  const patch = (next: Partial<typeof p>) =>
                    set('promptTemplates', draft.promptTemplates.map((x, j) => (j === i ? { ...x, ...next } : x)));
                  return (
                    <Paper key={p.id || i} withBorder radius="md" p="sm">
                      <Stack gap={6}>
                        <Group gap="xs" wrap="nowrap">
                          <TextInput
                            aria-label={t('webStudioSkills.editor.templateTitle')}
                            placeholder={t('webStudioSkills.editor.templateTitle')}
                            value={p.title}
                            onChange={(e) => patch({ title: e.currentTarget.value })}
                            style={{ flex: 1 }}
                          />
                          <ActionIcon
                            variant="subtle"
                            color="neutral"
                            aria-label={t('webStudioSkills.editor.removeTemplate')}
                            onClick={() => set('promptTemplates', draft.promptTemplates.filter((_, j) => j !== i))}
                          >
                            <IconTrash size={16} />
                          </ActionIcon>
                        </Group>
                        <Textarea
                          aria-label={t('webStudioSkills.editor.templateBody')}
                          autosize
                          minRows={3}
                          maxRows={12}
                          maxLength={STUDIO_SKILL_LIMITS.templateChars}
                          value={p.body}
                          onChange={(e) => patch({ body: e.currentTarget.value })}
                          styles={{ input: { fontSize: 13 } }}
                        />
                        <Group gap={6}>
                          <Text size="xs" c="dimmed">{t('webStudioSkills.editor.slots')}</Text>
                          {slots.length ? (
                            slots.map((s) => (
                              <Badge key={s} size="sm" variant="outline" color="accent" radius="sm" tt="none">[{s}]</Badge>
                            ))
                          ) : (
                            <Text size="xs" c="dimmed">{t('webStudioSkills.editor.noSlots')}</Text>
                          )}
                        </Group>
                      </Stack>
                    </Paper>
                  );
                })}
                <Group>
                  <Button
                    variant="subtle"
                    size="compact-sm"
                    leftSection={<IconPlus size={14} />}
                    disabled={draft.promptTemplates.length >= STUDIO_SKILL_LIMITS.templates}
                    onClick={() =>
                      set('promptTemplates', [
                        ...draft.promptTemplates,
                        { id: `t${Date.now().toString(36)}`, title: '', body: '', slots: [] },
                      ])
                    }
                  >
                    {t('webStudioSkills.editor.addTemplate')}
                  </Button>
                </Group>
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>

          <Accordion.Item value="brand">
            <Accordion.Control><SectionTitle title={t('webStudioSkills.editor.brandRules')} count={clean(draft.brandRules).length} /></Accordion.Control>
            <Accordion.Panel>
              <StringListEditor
                hideLabel
                label={t('webStudioSkills.editor.brandRules')}
                help={t('webStudioSkills.editor.brandRulesHelp')}
                items={draft.brandRules}
                onChange={(v) => set('brandRules', v)}
              />
            </Accordion.Panel>
          </Accordion.Item>

          <Accordion.Item value="qa">
            <Accordion.Control><SectionTitle title={t('webStudioSkills.editor.qa')} count={clean(draft.qaChecklist).length} /></Accordion.Control>
            <Accordion.Panel>
              <StringListEditor
                hideLabel
                label={t('webStudioSkills.editor.qa')}
                help={t('webStudioSkills.editor.qaHelp')}
                items={draft.qaChecklist}
                onChange={(v) => set('qaChecklist', v)}
              />
            </Accordion.Panel>
          </Accordion.Item>

          <Accordion.Item value="variety">
            <Accordion.Control><SectionTitle title={t('webStudioSkills.editor.variety')} count={clean(draft.varietyRules).length} /></Accordion.Control>
            <Accordion.Panel>
              <StringListEditor
                hideLabel
                label={t('webStudioSkills.editor.variety')}
                help={t('webStudioSkills.editor.varietyHelp')}
                items={draft.varietyRules}
                onChange={(v) => set('varietyRules', v)}
              />
            </Accordion.Panel>
          </Accordion.Item>

          <Accordion.Item value="autoEdit">
            <Accordion.Control><SectionTitle title={t('webStudioAutoEdit.skill.title')} /></Accordion.Control>
            <Accordion.Panel>
              <SkillAutoEditSection value={draft.autoEdit} onChange={(v) => set('autoEdit', v)} />
            </Accordion.Panel>
          </Accordion.Item>

          <Accordion.Item value="docs">
            <Accordion.Control><SectionTitle title={t('webStudioSkills.editor.docs')} count={draft.docs.length} /></Accordion.Control>
            <Accordion.Panel>
              <Stack gap="xs">
                <Text size="xs" c="dimmed">{t('webStudioSkills.editor.docsHelp')}</Text>
                {!draft.docs.length && <Text size="xs" c="dimmed">{t('webStudioSkills.list.empty')}</Text>}
                {draft.docs.map((d, i) => (
                  <Paper key={d.path || i} withBorder radius="md" p="sm">
                    <Group gap="sm" wrap="nowrap">
                      <IconFileText size={18} color={cssVar.text.muted} />
                      <Box style={{ flex: 1, minWidth: 0 }}>
                        <Text size="sm" fw={500} lineClamp={1}>{d.title || d.path}</Text>
                        <Text size="xs" c="dimmed" lineClamp={2}>{d.content}</Text>
                      </Box>
                      <ActionIcon
                        variant="subtle"
                        color="neutral"
                        aria-label={t('webStudioSkills.editor.removeDoc', { name: d.title || d.path })}
                        onClick={() => set('docs', draft.docs.filter((_, j) => j !== i))}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  </Paper>
                ))}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>

          <Accordion.Item value="images">
            <Accordion.Control><SectionTitle title={t('webStudioSkills.editor.images')} count={draft.assets.length} /></Accordion.Control>
            <Accordion.Panel>
              <Stack gap="sm">
                <Text size="xs" c="dimmed">{t('webStudioSkills.editor.imagesHelp')}</Text>
                {!draft.assets.length && <Text size="xs" c="dimmed">{t('webStudioSkills.editor.noImages')}</Text>}
                {draft.assets.map((a) => (
                  <AssetRow
                    key={a.id}
                    skillId={skill && !skill.starter ? skill.id : null}
                    asset={a}
                    onRole={(role) => set('assets', draft.assets.map((x) => (x.id === a.id ? { ...x, role } : x)))}
                    onRemove={() => set('assets', draft.assets.filter((x) => x.id !== a.id))}
                  />
                ))}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>

          {!!skill?.learnedRules?.length && (
            <Accordion.Item value="learned">
              <Accordion.Control><SectionTitle title={t('webStudioSkills.editor.learned')} count={skill.learnedRules.length} /></Accordion.Control>
              <Accordion.Panel>
                <Stack gap={4}>
                  {skill.learnedRules.map((r, i) => (
                    <Text key={i} size="sm">• {r.text}</Text>
                  ))}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          )}
        </Accordion>
      </Stack>

      {/* Sticky footer: the one main action stays in reach on a phone. */}
      <Box
        pos="sticky"
        bottom={0}
        py="sm"
        mx={-16}
        px={16}
        bg={cssVar.bg.card}
        style={{ borderTop: `1px solid ${cssVar.border.default}`, zIndex: 2 }}
      >
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose} disabled={busy}>{t('webStudio.action.cancel')}</Button>
          <Button onClick={() => save.mutate()} loading={busy} disabled={!draft.name.trim()}>
            {t('webStudioSkills.editor.save')}
          </Button>
        </Group>
      </Box>
    </Modal>
  );
}
