'use client';

import { useState, type ReactNode } from 'react';
import type { MessagePhotoMatch } from '@/services/vendors.service';
import { messageEventTime } from '@/utils/call-timeline';
import { Box, Text, Button, Group, Loader } from '@mantine/core';
import {
  IconPhoto,
  IconMaximize,
  IconVideo,
  IconFile,
  IconDownload,
  IconShare,
  IconLock,
  IconCheck,
  IconChecks,
  IconAlertCircle,
  IconRefresh,
} from '@tabler/icons-react';
import { MessageRenderer } from '@/components/chat/MessageRenderer';
import { EmailBubbleBody } from '@/components/email/EmailBubbleBody';
import { MediaLightbox } from '@/components/media/MediaLightbox';
import { formatBubbleTime } from '@/utils/chat-datetime';
import { formatInternalNoteForDisplay } from '@/utils/internal-note-display';
import { ExpandableCallNote } from '@/components/chat/ExpandableCallNote';
import {
  CHAT_PHOTO_PREVIEW_WIDTH,
  useResolvedMediaUrl,
  fetchMediaBlob,
  type ActionCardMediaContext,
} from '@/hooks/useResolvedMediaUrl';
import { notifications } from '@mantine/notifications';
import {
  CallRecordingPlayer,
  getCallRecordingMeta,
} from '@/components/calls/CallRecordingPlayer';
import { useT, type AppT } from '@/i18n/app';

type DeliveryStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

function DeliveryTicks({
  status,
  isDashboard,
}: {
  status?: string | null;
  isDashboard: boolean;
}) {
  const { t } = useT();
  if (!status) return null;
  const dim = isDashboard ? 'color-mix(in srgb, var(--mantine-color-neutral-0) 75%, transparent)' : 'var(--color-text-secondary)';
  const read = isDashboard ? 'var(--mantine-color-info-2)' : 'var(--mantine-color-info-5)';
  const normalized = status.toLowerCase();

  if (normalized === 'pending' || normalized === 'sending') {
    return (
      <Group gap={4} wrap="nowrap" align="center">
        <Loader size={10} color={dim} type="dots" />
        <Text size="10px" c={isDashboard ? 'dimmed' : 'var(--color-text-secondary)'} style={{ lineHeight: 1 }}>
          {t('webWork.chat.sending')}
        </Text>
      </Group>
    );
  }
  if (normalized === 'sent') {
    return <IconCheck size={14} color={dim} stroke={2.5} />;
  }
  if (normalized === 'delivered') {
    return <IconChecks size={14} color={dim} stroke={2.5} />;
  }
  if (normalized === 'read') {
    return <IconChecks size={14} color={read} stroke={2.5} />;
  }
  return null;
}
function mediaTypeLabel(t: AppT, mediaType?: string | null): string {
  switch (mediaType) {
    case 'image':
      return t('webWork.chat.image');
    case 'video':
      return t('webWork.chat.video');
    case 'audio':
      return t('webWork.chat.audio');
    case 'document':
      return t('webWork.chat.document');
    default:
      return t('webWork.chat.media');
  }
}

function isMediaPlaceholder(content: string): boolean {
  if (!content) return false;
  const normalized = content.toLowerCase();
  return (
    normalized === '[image]' ||
    normalized === '[video]' ||
    normalized.startsWith('[image') ||
    normalized.startsWith('[video') ||
    normalized === '[document]' ||
    normalized.startsWith('[document') ||
    normalized === '[audio]' ||
    normalized.startsWith('[audio')
  );
}

function isDocumentContent(content: string, mediaType?: string): boolean {
  if (mediaType === 'document') return true;
  const normalized = content.toLowerCase();
  if (normalized.includes('[document')) return true;
  return /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|csv|zip)$/i.test(content.trim());
}

function defaultDownloadName(
  mediaType?: string | null,
  fileName?: string | null,
): string {
  if (fileName) return fileName;
  switch (mediaType) {
    case 'image':
      return 'image.jpg';
    case 'video':
      return 'video.mp4';
    case 'audio':
      return 'audio.mp3';
    case 'document':
      return 'document.pdf';
    default:
      return 'download';
  }
}

function MediaExportButtons({
  url,
  fileName,
  storageKey,
}: {
  url?: string | null;
  fileName: string;
  storageKey?: string | null;
}) {
  const { t } = useT();
  const [loading, setLoading] = useState<'download' | 'share' | null>(null);

  if (!url) return null;

  const loadBlob = async () => fetchMediaBlob(url, storageKey);

  const handleDownload = async () => {
    setLoading('download');
    try {
      const blob = await loadBlob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      notifications.show({
        color: 'danger',
        title: t('webWork.chat.downloadFailed'),
        message: t('webWork.chat.downloadFailedBody'),
      });
    } finally {
      setLoading(null);
    }
  };

  const handleShare = async () => {
    setLoading('share');
    try {
      const blob = await loadBlob();
      const file = new File([blob], fileName, {
        type: blob.type || 'application/octet-stream',
      });
      const nav = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (nav.share && (!nav.canShare || nav.canShare({ files: [file] }))) {
        await nav.share({ files: [file], title: fileName });
        return;
      }
      await handleDownload();
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      notifications.show({
        color: 'danger',
        title: t('webWork.chat.shareFailed'),
        message: t('webWork.chat.shareFailedBody'),
      });
    } finally {
      setLoading(null);
    }
  };

  return (
    <Group gap={6} grow mt={6}>
      <Button
        size="xs"
        variant="light"
        color="primary"
        leftSection={<IconDownload size={14} />}
        loading={loading === 'download'}
        onClick={() => void handleDownload()}
      >
        {t('webWork.chat.download')}
      </Button>
      <Button
        size="xs"
        variant="light"
        color="primary"
        leftSection={<IconShare size={14} />}
        loading={loading === 'share'}
        onClick={() => void handleShare()}
      >
        {t('app.share')}
      </Button>
    </Group>
  );
}

export interface ChatMessageBubbleProps {
  msg: {
    id?: string;
    senderType: string;
    content?: string | null;
    createdAt: string | Date;
    isInternal?: boolean | null;
    metadata?: {
      mediaUrl?: string;
      mediaType?: string;
      fileName?: string;
      storageKey?: string;
      mediaExpired?: boolean;
      mediaIngestFailed?: boolean;
      thumbnailDataUrl?: string;
      deliveryStatus?: DeliveryStatus | string;
      deliveryError?: string;
      channel?: string;
      /** Missed task → DoubleTick fallback template (sent because the agent's task went overdue). */
      autoFallback?: { reason?: string; taskId?: string } | null;
      /** Email channel: subject, addresses, attachments, HTML (see components/email). */
      email?: any;
      /**
       * Customer photo match (stock + team-only vendor matches). vendorMatches is stripped by the server
       * for members without the Vendors page; the inbox draws it under the bubble, never inside it.
       */
      photoMatch?: MessagePhotoMatch | null;
    } | null;
  };
  variant?: 'whatsapp' | 'dashboard';
  onMediaLoad?: () => void;
  actionCardMedia?: ActionCardMediaContext | null;
  onRetry?: (messageId: string) => void | Promise<void>;
  retrying?: boolean;
  /** Extra controls rendered inside the bubble (e.g. message actions menu). */
  actions?: ReactNode;
}

export function ChatMessageBubble({
  msg,
  variant = 'whatsapp',
  onMediaLoad,
  actionCardMedia,
  onRetry,
  retrying = false,
  actions,
}: ChatMessageBubbleProps) {
  const isCustomer = msg.senderType === 'customer';
  const isAgent = msg.senderType === 'user';
  const isOutbound = msg.senderType === 'user' || msg.senderType === 'ai';
  const deliveryStatus = msg.metadata?.deliveryStatus;
  const deliveryError =
    typeof msg.metadata?.deliveryError === 'string'
      ? msg.metadata.deliveryError
      : null;
  const showDelivery =
    isOutbound && !msg.isInternal && Boolean(deliveryStatus);
  const mediaUrl =
    typeof msg.metadata?.mediaUrl === 'string' ? msg.metadata.mediaUrl : null;
  const storageKey =
    typeof msg.metadata?.storageKey === 'string'
      ? msg.metadata.storageKey
      : null;
  const thumbnailDataUrl =
    typeof msg.metadata?.thumbnailDataUrl === 'string' &&
    msg.metadata.thumbnailDataUrl.startsWith('data:image/')
      ? msg.metadata.thumbnailDataUrl
      : null;
  const mediaType =
    typeof msg.metadata?.mediaType === 'string' ? msg.metadata.mediaType : null;
  const {
    url: resolvedMediaUrl,
    loading: mediaLoading,
    failed: mediaLoadFailed,
  } = useResolvedMediaUrl(mediaUrl, storageKey, actionCardMedia, {
    previewWidth: mediaType === 'image' ? CHAT_PHOTO_PREVIEW_WIDTH : undefined,
  });
  const [viewerOpen, setViewerOpen] = useState(false);
  const { t } = useT();
  const content = msg.content || '';

  if (msg.isInternal) {
    const callMeta = getCallRecordingMeta(
      msg.metadata as Record<string, unknown> | undefined,
    );
    const note = formatInternalNoteForDisplay(content, {
      isCallRecording: callMeta.isCallRecording,
    });
    return (
      <Box
        style={{
          background: callMeta.isCallRecording
            ? 'color-mix(in srgb, var(--mantine-color-primary-6) 8%, transparent)'
            : 'color-mix(in srgb, var(--mantine-color-warning-6) 8%, transparent)',
          border: callMeta.isCallRecording
            ? '1px solid color-mix(in srgb, var(--mantine-color-primary-6) 25%, transparent)'
            : '1px solid color-mix(in srgb, var(--mantine-color-warning-6) 22%, transparent)',
          borderRadius: 8,
          alignSelf: 'stretch',
          margin: '2px 0',
          padding: callMeta.isCallRecording ? '4px 8px' : '10px 12px',
        }}
      >
        <Group justify="space-between" mb={callMeta.isCallRecording ? 0 : 4} wrap="nowrap">
          <Group gap={6} wrap="nowrap">
            <IconLock
              size={12}
              color={callMeta.isCallRecording ? 'var(--color-action-primary)' : 'var(--mantine-color-caution-5)'}
            />
            <Text
              size="xs"
              fw={700}
              style={{ color: callMeta.isCallRecording ? 'var(--mantine-color-primary-7)' : 'var(--color-status-warning-fg)' }}
            >
              {note.label}
            </Text>
          </Group>
          <Text size="10px" c="dimmed">
            {formatBubbleTime(
              callMeta.isCallRecording
                ? messageEventTime({
                    id: msg.id || '',
                    createdAt: new Date(msg.createdAt).toISOString(),
                    isInternal: true,
                    metadata: msg.metadata as Record<string, unknown> | null,
                  })
                : msg.createdAt,
            )}
          </Text>
        </Group>
        {note.body ? (
          callMeta.isCallRecording ? (
            <ExpandableCallNote body={note.body} color="primary.7" />
          ) : (
            <Text
              size="sm"
              style={{
                color: 'var(--mantine-color-warning-7)',
                wordBreak: 'break-word',
                whiteSpace: 'pre-wrap',
              }}
            >
              {note.body}
            </Text>
          )
        ) : null}
        {callMeta.isCallRecording && (callMeta.mediaUrl || callMeta.storageKey) ? (
          <CallRecordingPlayer
            mediaUrl={callMeta.mediaUrl}
            storageKey={callMeta.storageKey}
            fileName={callMeta.fileName}
            compact
          />
        ) : null}
      </Box>
    );
  }

  const isDocument = isDocumentContent(content, mediaType || undefined);
  const isVideo =
    mediaType === 'video' ||
    content.toLowerCase().includes('video') ||
    content.toLowerCase().includes('[video');
  const isAudio =
    mediaType === 'audio' || content.toLowerCase().includes('[audio');
  const mediaExpired = msg.metadata?.mediaExpired === true;
  const mediaIngestFailed = msg.metadata?.mediaIngestFailed === true;
  const hasMediaType = !!mediaType && ['image', 'video', 'audio', 'document'].includes(mediaType);
  const displayImageUrl = resolvedMediaUrl || thumbnailDataUrl;
  // The bubble shows a small preview; viewing and downloading use the full photo.
  const fullImageUrl = mediaUrl || storageKey || displayImageUrl;
  const mediaUnavailable =
    hasMediaType && !displayImageUrl && !mediaExpired && !mediaLoading;
  const showMedia =
    !mediaExpired &&
    !!displayImageUrl &&
    (isMediaPlaceholder(content) ||
      !content.trim() ||
      isDocument ||
      mediaType === 'image' ||
      mediaType === 'video' ||
      mediaType === 'audio');
  const showMediaPlaceholder =
    mediaExpired ||
    (mediaIngestFailed && !thumbnailDataUrl) ||
    (mediaLoadFailed && !thumbnailDataUrl) ||
    (mediaLoading && !thumbnailDataUrl) ||
    mediaUnavailable ||
    (isMediaPlaceholder(content) && !displayImageUrl);
  const placeholderLabel = mediaExpired
    ? t('webWork.chat.mediaRemoved')
    : mediaLoading
      ? t('webWork.chat.loadingMedia')
      : mediaIngestFailed
        ? `[${t('webWork.chat.uploadPending', { type: mediaTypeLabel(t, mediaType) })}]`
        : mediaLoadFailed
          ? `[${t('webWork.chat.failedToLoad', { type: mediaTypeLabel(t, mediaType) })}]`
          : mediaUnavailable
            ? `[${mediaTypeLabel(t, mediaType)}]`
            : content.replace(/[\[\]]/g, '');
  const showCaptionWithPlaceholder =
    showMediaPlaceholder &&
    content.trim() &&
    !isMediaPlaceholder(content) &&
    !mediaExpired;

  const isDashboard = variant === 'dashboard';
  // Customer bubbles use the card colour: the inbox chat area itself is bg-subtle, so a bg-subtle
  // bubble had no visible background.
  const background = isDashboard
    ? isCustomer
      ? 'var(--color-bg-card)'
      : 'var(--color-action-primary)'
    : isCustomer
      ? 'var(--color-bg-card)'
      : isAgent
        ? 'var(--color-action-primary-soft)'
        : 'var(--color-bg-card)';
  const textColor = isDashboard
    ? isCustomer
      ? 'var(--color-text-primary)'
      : 'var(--color-bg-card)'
    : 'var(--color-bg-inverse)';
  const borderRadius = isDashboard
    ? isCustomer
      ? '4px 12px 12px 12px'
      : '12px 4px 12px 12px'
    : isCustomer
      ? '0 8px 8px 8px'
      : '8px 0 8px 8px';
  const downloadName = defaultDownloadName(
    mediaType,
    msg.metadata?.fileName || (isDocument ? content.trim() : null),
  );

  return (
    <Box
      style={{
        alignSelf: isCustomer ? 'flex-start' : 'flex-end',
        maxWidth: isDashboard ? '100%' : 'min(82%, 320px)',
        width: showMedia ? (isDashboard ? 'min(100%, 380px)' : 'min(82%, 320px)') : 'auto',
      }}
    >
      {msg.senderType === 'ai' && !isDashboard && (
        <Text
          size="10px"
          c={isDashboard ? 'dimmed' : 'var(--color-text-secondary)'}
          mb={4}
          ta="right"
          pr={4}
        >
          {t('webWork.chat.aiAssistant')}
        </Text>
      )}
      <Box
        style={{
          background,
          color: textColor,
          borderRadius,
          // One shorthand only: a separate paddingRight that goes back to undefined makes React clear
          // the right padding the shorthand set, and text / images touched the bubble's edge.
          padding: showMedia
            ? '4px 4px 6px'
            : isDashboard
              ? `7px ${actions ? 28 : 11}px 5px 11px`
              : `6px ${actions ? 28 : 10}px 4px 10px`,
          boxShadow: isDashboard
            ? 'none'
            : '0 1px 0.5px color-mix(in srgb, var(--mantine-color-ink-9) 13%, transparent)',
          border: isDashboard && isCustomer ? '1px solid var(--color-border-strong)' : 'none',
          position: 'relative',
        }}
      >
        {actions ? (
          <Box
            style={{
              position: 'absolute',
              top: 2,
              right: 2,
              zIndex: 2,
              borderRadius: 6,
              lineHeight: 0,
            }}
          >
            {actions}
          </Box>
        ) : null}
        {showMedia ? (
          <Box>
            {viewerOpen && (resolvedMediaUrl || displayImageUrl) && (
              <MediaLightbox
                items={[
                  {
                    // Photos: the bubble shows a preview, so the viewer loads the full photo.
                    url: (isVideo ? resolvedMediaUrl : fullImageUrl) as string,
                    type: isVideo ? 'video' : 'image',
                    storageKey,
                    fileName: downloadName,
                  },
                ]}
                index={0}
                opened={viewerOpen}
                onClose={() => setViewerOpen(false)}
              />
            )}
            {isDocument ? (
              <Box px={8} py={10}>
                <Group gap={8} wrap="nowrap" align="center">
                  <IconFile size={22} color={isDashboard ? undefined : 'var(--color-text-secondary)'} />
                  <Text size="sm" fw={500} style={{ flex: 1 }} lineClamp={2}>
                    {content.trim() ||
                      msg.metadata?.fileName ||
                      t('webWork.chat.document')}
                  </Text>
                </Group>
                <MediaExportButtons
                  url={resolvedMediaUrl}
                  fileName={downloadName}
                  storageKey={storageKey}
                />
              </Box>
            ) : isAudio ? (
              <Box px={6} py={6}>
                <audio controls src={resolvedMediaUrl || undefined} style={{ width: '100%' }} />
                {(msg.metadata as any)?.transcript && (
                  <Box
                    mt={6}
                    p={8}
                    style={{
                      backgroundColor: isCustomer ? 'color-mix(in srgb, var(--mantine-color-ink-9) 5%, transparent)' : 'color-mix(in srgb, var(--mantine-color-neutral-0) 8%, transparent)',
                      borderRadius: 6,
                      borderLeft: '3px solid var(--color-action-primary)',
                    }}
                  >
                    <Text size="11px" fw={600} c="dimmed" mb={2}>
                      🎙️ {t('webWork.chat.transcript')}
                    </Text>
                    <Text size="xs" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.4 }}>
                      {String((msg.metadata as any).transcript)}
                    </Text>
                  </Box>
                )}
                <Box mt={8} px={2}>
                  <MediaExportButtons
                    url={resolvedMediaUrl}
                    fileName={downloadName}
                    storageKey={storageKey}
                  />
                </Box>
              </Box>
            ) : isVideo && resolvedMediaUrl ? (
              <Box style={{ position: 'relative' }}>
                <Box
                  onClick={() => setViewerOpen(true)}
                  title={t('webWork.chat.fullScreen')}
                  style={{ position: 'absolute', top: 8, right: 8, zIndex: 2, background: 'color-mix(in srgb, var(--color-overlay-media) 55%, transparent)', borderRadius: 6, padding: 3, lineHeight: 0, cursor: 'pointer' }}
                >
                  <IconMaximize size={16} color="var(--color-overlay-on-media)" />
                </Box>
                <video
                  src={resolvedMediaUrl}
                  controls
                  playsInline
                  preload="metadata"
                  onLoadedData={onMediaLoad}
                  style={{
                    width: '100%',
                    maxHeight: 280,
                    borderRadius: 6,
                    display: 'block',
                    background: 'var(--color-overlay-media)',
                  }}
                />
                <Box px={6} pt={6}>
                  <MediaExportButtons
                    url={resolvedMediaUrl}
                    fileName={downloadName}
                    storageKey={storageKey}
                  />
                </Box>
              </Box>
            ) : (
              <Box>
                <Box
                  component="img"
                  src={displayImageUrl || undefined}
                  alt={t('webWork.chat.sharedMedia')}
                  onLoad={onMediaLoad}
                  onClick={() => (resolvedMediaUrl || displayImageUrl) && setViewerOpen(true)}
                  style={{
                    cursor: 'zoom-in',
                    width: '100%',
                    maxHeight: 280,
                    display: 'block',
                    borderRadius: 6,
                    objectFit: 'cover',
                  }}
                />
                <Box px={6} pt={6}>
                  <MediaExportButtons
                    url={fullImageUrl}
                    fileName={downloadName}
                    storageKey={storageKey}
                  />
                </Box>
              </Box>
            )}
            {!isMediaPlaceholder(content) &&
              content.trim() &&
              !isDocument && (
                <Box px={6} pt={6}>
                  <MessageRenderer
                    content={content}
                    isCustomer={isCustomer}
                  />
                </Box>
              )}
          </Box>
        ) : showMediaPlaceholder ? (
          <Box px={8} py={12}>
            <Box
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                color: isDashboard ? 'dimmed' : 'var(--color-text-secondary)',
              }}
            >
              {mediaLoading ? (
                <Loader size="sm" />
              ) : isVideo || mediaType === 'video' ? (
                <IconVideo size={20} />
              ) : isDocument || mediaType === 'document' ? (
                <IconFile size={20} />
              ) : (
                <IconPhoto size={20} />
              )}
              <Text size="sm" fs="italic">
                {placeholderLabel}
              </Text>
            </Box>
            {showCaptionWithPlaceholder && (
              <Box mt={8}>
                <MessageRenderer content={content} isCustomer={isCustomer} />
              </Box>
            )}
          </Box>
        ) : msg.metadata?.email ? (
          <EmailBubbleBody content={content} email={msg.metadata.email} isCustomer={isCustomer} />
        ) : (
          <MessageRenderer content={content} isCustomer={isCustomer} />
        )}

        {(() => {
          // Where a customer message came from: a reply to our WhatsApp Status, or an Instagram story.
          const m = msg.metadata as Record<string, any> | undefined;
          const story = m?.igStory as { kind?: string; url?: string | null } | undefined;
          const label = m?.statusReply
            ? t('webWork.chat.statusReplyTag')
            : story?.kind === 'mention'
              ? t('webWork.chat.storyMentionTag')
              : story?.kind === 'reply'
                ? t('webWork.chat.storyReplyTag')
                : null;
          if (!label) return null;
          return (
            <Text size="10px" fw={600} mt={4} px={2} c="var(--color-text-secondary)">
              {label}
              {story?.url && story.kind === 'reply' && (
                <>
                  {' · '}
                  <a href={story.url} target="_blank" rel="noreferrer">{t('webWork.chat.storyOpen')}</a>
                </>
              )}
            </Text>
          );
        })()}
        {msg.metadata?.autoFallback && (
          <Text
            size="10px"
            fw={600}
            mt={4}
            px={2}
            c={isDashboard ? 'color-mix(in srgb, var(--mantine-color-neutral-0) 85%, transparent)' : 'var(--color-text-secondary)'}
          >
            {t('webWork.chat.autoFallbackTag')}
          </Text>
        )}
        <Group
          gap={4}
          justify="flex-end"
          wrap="nowrap"
          mt={4}
          pr={2}
          style={{ lineHeight: 1.2 }}
        >
          <Text
            size="10px"
            c={isDashboard ? (isCustomer ? 'dimmed' : 'color-mix(in srgb, var(--mantine-color-neutral-0) 75%, transparent)') : 'var(--color-text-secondary)'}
            style={{ lineHeight: 1.2 }}
          >
            {formatBubbleTime(msg.createdAt)}
          </Text>
          {showDelivery && deliveryStatus !== 'failed' && (
            <DeliveryTicks status={deliveryStatus} isDashboard={isDashboard} />
          )}
          {showDelivery && deliveryStatus === 'failed' && (
            <IconAlertCircle
              size={14}
              color={isDashboard ? 'var(--color-status-danger-border)' : 'var(--color-status-danger-fg)'}
              stroke={2}
            />
          )}
        </Group>
        {showDelivery && deliveryStatus === 'failed' && (
          <Box mt={6} px={2}>
            <Text
              size="11px"
              c={isDashboard ? 'var(--color-status-danger-border)' : 'var(--mantine-color-danger-7)'}
              style={{ lineHeight: 1.3 }}
            >
              {deliveryError || t('webWork.chat.failedToSend')}
            </Text>
            {msg.id && onRetry && (
              <Button
                size="compact-xs"
                variant={isDashboard ? 'white' : 'light'}
                color="danger"
                mt={6}
                leftSection={
                  retrying ? (
                    <Loader size={12} color="danger" />
                  ) : (
                    <IconRefresh size={12} />
                  )
                }
                loading={retrying}
                onClick={() => onRetry(msg.id!)}
              >
                {t('app.retry')}
              </Button>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}
