'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Stack } from '@mantine/core';
import type { MarketingVideo } from '@/services/videos.service';
import { STUDIO_NEW_VIDEO_HREF, VideoKindChooser } from '@/components/social/video/VideoKindChooser';
import { AvatarVideoDrawer } from '@/components/social/video/AvatarVideoDrawer';
import { VideoLibrary } from '@/components/social/video/VideoLibrary';
import { AddCaptionsDrawer } from '@/components/social/video/AddCaptionsDrawer';

type Props = {
  /** Open the post composer with this library video attached. */
  onUseInPost: (materialId: string) => void;
};

/**
 * The Videos tab: one card that opens the Video Studio (every kind of video is made there), and
 * below it every video made so far. Old deep links (?make=product|avatar) open the Studio too.
 */
export function SocialVideoMaker({ onUseInPost }: Props) {
  const router = useRouter();
  /** The HeyGen video the "Add captions" drawer is open for. */
  const [captionVideo, setCaptionVideo] = useState<MarketingVideo | null>(null);
  /** The caption defaults (older avatar videos), opened from the captions drawer. */
  const [captionDefaults, setCaptionDefaults] = useState(false);

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('make');
    if (wanted === 'product' || wanted === 'avatar') router.replace(STUDIO_NEW_VIDEO_HREF);
  }, [router]);

  return (
    <Stack gap="xl">
      <VideoKindChooser />
      <VideoLibrary
        onUseInPost={onUseInPost}
        onMakeAgain={() => router.push(STUDIO_NEW_VIDEO_HREF)}
        onAddCaptions={setCaptionVideo}
      />
      <AvatarVideoDrawer opened={captionDefaults} onClose={() => setCaptionDefaults(false)} initialTab="captions" />
      <AddCaptionsDrawer
        video={captionVideo}
        onClose={() => setCaptionVideo(null)}
        onChangeDefaults={() => {
          setCaptionVideo(null);
          setCaptionDefaults(true);
        }}
      />
    </Stack>
  );
}
