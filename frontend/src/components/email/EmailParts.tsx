'use client';

import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Group, Loader, Text } from '@mantine/core';
import { IconPaperclip, IconPhoto } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { fetchMediaBlob } from '@/hooks/useResolvedMediaUrl';

export type EmailAttachment = {
  key: string;
  fileName: string;
  mimeType?: string;
  size?: number;
  cid?: string;
};

function formatSize(n?: number) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function downloadAttachment(a: EmailAttachment) {
  try {
    const blob = await fetchMediaBlob('', a.key);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = a.fileName || 'file';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch {
    notifications.show({
      color: 'red',
      message: `Could not download ${a.fileName}`,
    });
  }
}

/** Attachment chips; click downloads through the logged-in media proxy. */
export function EmailAttachments({
  attachments,
}: {
  attachments?: EmailAttachment[] | null;
}) {
  const list = (attachments || []).filter((a) => a?.key && !a.cid);
  if (!list.length) return null;
  return (
    <Group gap={6} mt={6}>
      {list.map((a) => (
        <Badge
          key={a.key}
          variant="light"
          color="gray"
          radius="sm"
          leftSection={<IconPaperclip size={12} />}
          style={{ cursor: 'pointer', textTransform: 'none' }}
          onClick={() => downloadAttachment(a)}
        >
          {a.fileName}
          {a.size ? ` · ${formatSize(a.size)}` : ''}
        </Badge>
      ))}
    </Group>
  );
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

/**
 * Mail HTML from strangers, shown safely: a sandboxed iframe (no scripts, no same-origin),
 * a CSP that blocks remote loads (tracking pixels) until the person clicks "Show images",
 * links open in a new tab, inline cid: images are swapped for data: URLs.
 */
export function EmailHtmlFrame({
  html,
  text,
  attachments,
  minHeight = 320,
}: {
  html?: string | null;
  text?: string | null;
  attachments?: EmailAttachment[] | null;
  minHeight?: number;
}) {
  const [showRemote, setShowRemote] = useState(false);
  const [cidMap, setCidMap] = useState<Record<string, string>>({});
  const [loadingCid, setLoadingCid] = useState(false);
  const hasRemote = !!html && /<img[^>]+src=["']?https?:/i.test(html);

  useEffect(() => {
    const inline = (attachments || []).filter(
      (a) => a.cid && html?.includes(`cid:${a.cid}`),
    );
    if (!inline.length) return;
    let cancelled = false;
    setLoadingCid(true);
    Promise.all(
      inline.map(async (a) => {
        try {
          return [
            a.cid!,
            await blobToDataUrl(await fetchMediaBlob('', a.key)),
          ] as const;
        } catch {
          return [a.cid!, ''] as const;
        }
      }),
    ).then((pairs) => {
      if (!cancelled) setCidMap(Object.fromEntries(pairs.filter(([, v]) => v)));
      if (!cancelled) setLoadingCid(false);
    });
    return () => {
      cancelled = true;
    };
  }, [html, attachments]);

  const srcDoc = useMemo(() => {
    const csp = `default-src 'none'; img-src data:${showRemote ? ' https: http:' : ''}; style-src 'unsafe-inline'${showRemote ? ' https:' : ''}; font-src data:${showRemote ? ' https:' : ''}`;
    let body: string;
    if (html) {
      body = html
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
      for (const [cid, dataUrl] of Object.entries(cidMap)) {
        body = body.split(`cid:${cid}`).join(dataUrl);
      }
    } else {
      const esc = (text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      body = `<pre style="white-space:pre-wrap;font-family:inherit">${esc}</pre>`;
    }
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;margin:12px;word-wrap:break-word}img{max-width:100%;height:auto}</style></head><body>${body}</body></html>`;
  }, [html, text, cidMap, showRemote]);

  return (
    <div>
      {hasRemote && !showRemote && (
        <Group gap={8} mb={6}>
          <Text size="xs" c="dimmed">
            Pictures from the internet are hidden.
          </Text>
          <Button
            size="compact-xs"
            variant="light"
            leftSection={<IconPhoto size={12} />}
            onClick={() => setShowRemote(true)}
          >
            Show images
          </Button>
        </Group>
      )}
      {loadingCid && <Loader size="xs" />}
      <iframe
        title="Email"
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        srcDoc={srcDoc}
        style={{
          width: '100%',
          minHeight,
          border: '1px solid var(--color-border)',
          borderRadius: 8,
          background: 'var(--mantine-color-white)',
        }}
      />
    </div>
  );
}

export function formatAddress(
  a?: { address?: string; name?: string | null } | null,
) {
  if (!a?.address) return '';
  return a.name ? `${a.name} <${a.address}>` : a.address;
}
