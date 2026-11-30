'use client';

import { useState } from 'react';
import { Button } from '@mantine/core';
import { IconPlayerPlay } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { GuideVideoPlayerModal, useAvailableGuidePages } from './GuideVideosButton';

/** Guide-video key of a Studio skill's sample videos: `studio-skill.<slug>` (Super Admin → Guide videos). */
export const skillSampleKey = (slug: string) => `studio-skill.${slug.toLowerCase()}`;

/**
 * "Watch a sample" next to a skill (recipe) picker: a finished video made with that recipe, in the
 * reader's language with a switch to every other language it exists in. Hidden when the recipe
 * has no sample yet.
 */
export function SkillSampleButton({ slug, name }: { slug: string | null | undefined; name: string }) {
  const { t } = useT();
  const { data: pages } = useAvailableGuidePages();
  const [open, setOpen] = useState(false);
  if (!slug) return null;
  const key = skillSampleKey(slug);
  if (!pages?.has(key)) return null;
  return (
    <>
      <Button variant="light" size="sm" leftSection={<IconPlayerPlay size={16} />} onClick={() => setOpen(true)} data-testid="studio-skill-sample">
        {t('guideVideos.sample')}
      </Button>
      {open ? (
        <GuideVideoPlayerModal
          featureKey={key}
          platform="web"
          languagePick
          title={t('guideVideos.sampleTitle', { name })}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
