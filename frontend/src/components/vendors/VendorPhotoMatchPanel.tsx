'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Anchor, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBuildingWarehouse, IconSend } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { VendorPhotoMatchApi, type MessagePhotoMatch, type PhotoMatchVendor } from '@/services/vendors.service';
import { getPendingFiles, loadInboxDraft, saveInboxDraft, setPendingFiles } from '@/utils/inbox-chat-draft';
import { fetchMediaBlob } from '@/hooks/useResolvedMediaUrl';
import { useT } from '@/i18n/app';
import { errText } from './vendor-format';
import { VendorImage } from './VendorImage';

/**
 * The photo to attach to the vendor draft; text-only when the link cannot be read here. The link is our
 * login-protected media proxy, so the bytes are fetched with the token.
 */
async function photoFile(url: string, mimeType: string): Promise<File | null> {
  try {
    const blob = await fetchMediaBlob(url);
    const ext = (mimeType.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    return new File([blob], `photo.${ext}`, { type: mimeType || blob.type || 'image/jpeg' });
  } catch {
    return null;
  }
}

/**
 * Agent-only panel under a customer photo: vendors who may supply what the photo shows. The server strips
 * vendorMatches for members without the Vendors page (and from socket updates), so this fetches the full
 * match when only the count is present. Never shown to the customer and never sent to the AI.
 */
export function VendorPhotoMatchPanel({ messageId, photoMatch }: { messageId: string; photoMatch: MessagePhotoMatch }) {
  const { t } = useT();
  const router = useRouter();
  const inline = photoMatch.vendorMatches;
  const count = photoMatch.vendorMatchCount ?? inline?.length ?? 0;
  const { data } = useQuery({
    queryKey: ['vendor-photo-match', messageId, photoMatch.at],
    queryFn: () => VendorPhotoMatchApi.get(messageId),
    enabled: !inline?.length && count > 0,
    staleTime: 10 * 60_000,
  });
  const matches: PhotoMatchVendor[] = inline?.length ? inline : data?.vendorMatches ?? [];

  const ask = useMutation({
    mutationFn: async (vendorId: string) => {
      const draft = await VendorPhotoMatchApi.ask(messageId, vendorId);
      if (!draft.conversationId) throw new Error(t('webMore.vendors.askNoChat'));
      const file = draft.attachment ? await photoFile(draft.attachment.url, draft.attachment.mimeType) : null;
      // Add to what the agent already has in that chat (text and files), never replace it.
      const files = [...getPendingFiles(draft.conversationId), ...(file ? [file] : [])];
      const existing = loadInboxDraft(draft.conversationId)?.text?.trim() ?? '';
      const text = existing ? `${existing}\n\n${draft.draftText}` : draft.draftText;
      setPendingFiles(draft.conversationId, files);
      saveInboxDraft(draft.conversationId, text, files.length);
      return draft.conversationId;
    },
    onSuccess: (conversationId) => {
      notifications.show({ color: 'success', title: t('webMore.vendors.askReady'), message: t('webMore.vendors.askReadyMsg') });
      router.push(`/dashboard/inbox?conversationId=${conversationId}`);
    },
    onError: (err) => notifications.show({ color: 'danger', title: t('webMore.vendors.askFailed'), message: errText(err, t) }),
  });

  if (!matches.length) return null;
  return (
    <Paper withBorder p={8} radius="md" mt={4} maw={360} style={{ borderStyle: 'dashed' }}>
      <Group gap={6} mb={4}>
        <IconBuildingWarehouse size={14} style={{ color: 'var(--color-text-secondary)' }} />
        <Text size="xs" fw={600}>
          {t('webMore.vendors.possibleSuppliers')}
        </Text>
      </Group>
      <Stack gap={6}>
        {matches.slice(0, 5).map((m) => (
          <Group key={m.vendorId} gap={8} wrap="nowrap" align="center">
            {m.thumbUrl ? <VendorImage src={m.thumbUrl} w={36} h={36} radius="sm" fit="cover" alt="" /> : null}
            <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
              <Anchor component={Link} href={`/dashboard/vendors/${m.vendorId}`} size="xs" fw={600} lineClamp={1}>
                {m.name}
              </Anchor>
              <Text size="xs" c="dimmed" lineClamp={1}>
                {[m.offeringName, m.city, t('webMore.vendors.matchPct', { n: Math.round(m.score * 100) })].filter(Boolean).join(' · ')}
              </Text>
            </Stack>
            <Button
              size="compact-xs"
              variant="light"
              leftSection={<IconSend size={12} />}
              loading={ask.isPending && ask.variables === m.vendorId}
              onClick={() => ask.mutate(m.vendorId)}
            >
              {t('webMore.vendors.askVendor')}
            </Button>
          </Group>
        ))}
      </Stack>
    </Paper>
  );
}
