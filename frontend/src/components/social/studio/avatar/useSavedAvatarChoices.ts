'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { videoStudioService, type StudioSavedAvatar } from '@/services/video-studio.service';
import type { AvatarChoice } from '@/components/video-studio/avatar/AvatarPicker';

/**
 * Saved avatars as renderer choices. A stock avatar is ready at once; a photo / VRM file is private,
 * so it is fetched with the session and shown as an object URL (freed when the list changes or the
 * component goes). `choices[id]` stays missing while the file loads or when it failed.
 */
export function useSavedAvatarChoices(saved: readonly StudioSavedAvatar[]): {
  choices: Record<string, AvatarChoice>;
  urls: Record<string, string>;
  /** Avatars whose file could not be loaded. */
  failed: Record<string, true>;
} {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, true>>({});
  const urlsRef = useRef<Record<string, string>>({});
  const wanted = useMemo(
    () => saved.filter((a) => a.ready && a.kind !== 'stock' && a.filePath).map((a) => a.id),
    [saved],
  );
  const wantedKey = wanted.join(',');

  useEffect(() => {
    let cancelled = false;
    const keep = new Set(wanted);
    // Free the files of avatars that left the list.
    for (const [id, url] of Object.entries(urlsRef.current)) {
      if (!keep.has(id)) {
        URL.revokeObjectURL(url);
        delete urlsRef.current[id];
      }
    }
    setUrls({ ...urlsRef.current });
    void (async () => {
      for (const id of wanted) {
        if (urlsRef.current[id]) continue;
        try {
          const blob = await videoStudioService.avatarFileBlob(id);
          if (cancelled) return;
          urlsRef.current[id] = URL.createObjectURL(blob);
          setUrls({ ...urlsRef.current });
        } catch {
          // A file that cannot load leaves that avatar out of the picker.
          if (!cancelled) setFailed((f) => ({ ...f, [id]: true }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // `wanted` is captured through its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey]);

  useEffect(
    () => () => {
      for (const url of Object.values(urlsRef.current)) URL.revokeObjectURL(url);
      urlsRef.current = {};
    },
    [],
  );

  const choices = useMemo(() => {
    const out: Record<string, AvatarChoice> = {};
    for (const a of saved) {
      if (!a.ready) continue;
      if (a.kind === 'stock' && a.stockId) out[a.id] = { kind: 'stock', id: a.stockId, savedId: a.id };
      else if (a.kind === 'photo' && urls[a.id] && a.landmarks)
        out[a.id] = { kind: 'photo', src: urls[a.id], landmarks: a.landmarks, savedId: a.id };
      else if (a.kind === 'vrm' && urls[a.id]) out[a.id] = { kind: 'vrm', url: urls[a.id], name: a.name, savedId: a.id };
    }
    return out;
  }, [saved, urls]);

  // A selfie without its face points can never be drawn: count it as failed, so a video that opens
  // with it falls back to a stock presenter instead of waiting for ever.
  const failedAll = useMemo(() => {
    const out: Record<string, true> = { ...failed };
    for (const a of saved) if (a.ready && a.kind === 'photo' && !a.landmarks) out[a.id] = true;
    return out;
  }, [saved, failed]);

  return { choices, urls, failed: failedAll };
}
