'use client';

import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Accordion, ActionIcon, Alert, Anchor, Badge, Button, Card, Code, CopyButton, Group, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp, IconCheck, IconCopy, IconDownload, IconInfoCircle, IconWand } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { WebsiteCheckService, type FixPack, type WebsiteCheck } from '@/services/website-check.service';

type T = ReturnType<typeof useT>['t'];

const shortUrl = (url: string) => url.replace(/^https?:\/\/[^/]+/, '') || '/';

function Copy({ value }: { value: string }) {
  const { t } = useT();
  return (
    <CopyButton value={value}>
      {({ copied, copy }) => (
        <Tooltip label={copied ? t('app.copied') : t('app.copy')}>
          <ActionIcon variant="subtle" size="sm" onClick={copy} aria-label={t('app.copy')}>
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </ActionIcon>
        </Tooltip>
      )}
    </CopyButton>
  );
}

/** A line of new text with its copy button. */
function NewText({ label, value }: { label: string; value: string }) {
  return (
    <Group gap={4} wrap="nowrap" align="flex-start">
      <Text size="sm" style={{ minWidth: 0 }}>
        <Text span size="xs" c="dimmed">
          {label}:{' '}
        </Text>
        {value}
      </Text>
      <Copy value={value} />
    </Group>
  );
}

/** New text, or a note that the current text is fine as it is. */
function Changed({ label, value, current }: { label: string; value: string; current: string }) {
  const { t } = useT();
  if (value !== current) return <NewText label={label} value={value} />;
  return (
    <Text size="sm" c="dimmed">
      <Text span size="xs">
        {label}:
      </Text>{' '}
      {t('webCheck.fixKeep')}
    </Text>
  );
}

function CodeBlock({ value }: { value: string }) {
  return (
    <Group gap={4} wrap="nowrap" align="flex-start">
      <Code block style={{ flex: 1, minWidth: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 260, overflow: 'auto' }}>
        {value}
      </Code>
      <Copy value={value} />
    </Group>
  );
}

/**
 * G7.2: the fixes themselves — new titles and descriptions, FAQ answers, business info for
 * Google, a tracked WhatsApp button, photo descriptions and product page outlines — to paste in
 * or hand to the business's web person.
 */
export function WebsiteFixPack({ check }: { check: WebsiteCheck }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const pack = check.fixPack ?? null;

  const write = useMutation({
    mutationFn: () => WebsiteCheckService.writeFixes(check.id),
    onSuccess: (fixPack) => queryClient.setQueryData<WebsiteCheck>(['website-check', check.id], (c) => (c ? { ...c, fixPack } : c)),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <div style={{ flex: 1, minWidth: 240 }}>
          <Text fw={600}>{t('webCheck.fixTitle')}</Text>
          <Text size="sm" c="dimmed">
            {pack ? t('webCheck.fixWritten', { when: dayjs(pack.createdAt).format('D MMM, HH:mm') }) : t('webCheck.fixIntro')}
          </Text>
        </div>
        <Group gap="xs">
          {pack && (
            <>
              <Button size="xs" variant="default" leftSection={<IconDownload size={14} />} onClick={() => download(t, check, pack)}>
                {t('webCheck.fixDownload')}
              </Button>
              <Button
                size="xs"
                variant="default"
                leftSection={<IconBrandWhatsapp size={14} />}
                component="a"
                href={`https://wa.me/?text=${encodeURIComponent(shareText(t, check, pack))}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('webCheck.fixShare')}
              </Button>
            </>
          )}
          <Button size="xs" variant={pack ? 'subtle' : 'filled'} leftSection={<IconWand size={14} />} loading={write.isPending} onClick={() => write.mutate()}>
            {pack ? t('webCheck.fixAgain') : t('webCheck.fixWrite')}
          </Button>
        </Group>
      </Group>

      {pack && (
        <Stack gap="sm" mt="md">
          <Alert color="info" variant="light" icon={<IconInfoCircle size={16} />} p="xs">
            <Text size="xs">{pack.source === 'ai' ? t('webCheck.fixSourceAi') : t('webCheck.fixSourceTemplate')}</Text>
          </Alert>
          <FixSections pack={pack} />
        </Stack>
      )}
    </Card>
  );
}

function FixSections({ pack }: { pack: FixPack }) {
  const { t } = useT();
  const answered = pack.faqs.filter((f) => f.answer).length;
  return (
    <Accordion variant="contained" radius="md" multiple defaultValue={['pages']}>
      {pack.pages.length > 0 && (
        <Accordion.Item value="pages">
          <Accordion.Control>
            {t('webCheck.fixPages')} ({pack.pages.length})
          </Accordion.Control>
          <Accordion.Panel>
            <Stack gap="md">
              {pack.pages.map((p) => (
                <div key={p.url}>
                  <Group gap={6} mb={4}>
                    <Anchor href={p.url} target="_blank" rel="noopener noreferrer" size="sm" fw={600}>
                      {shortUrl(p.url)}
                    </Anchor>
                    {p.source === 'template' && (p.title !== p.current.title || p.description !== p.current.description) && (
                      <Badge size="xs" variant="light" color="neutral">
                        {t('webCheck.fixTemplateBadge')}
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {t('webCheck.fixNow')}: {p.current.title || t('webCheck.fixNone')} · {p.current.description || t('webCheck.fixNone')}
                  </Text>
                  <Changed label={t('webCheck.fixNewTitle')} value={p.title} current={p.current.title} />
                  <Changed label={t('webCheck.fixNewDescription')} value={p.description} current={p.current.description} />
                </div>
              ))}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      )}

      {pack.faqs.length > 0 && (
        <Accordion.Item value="faqs">
          <Accordion.Control>
            {t('webCheck.fixFaqs')} ({answered}/{pack.faqs.length})
          </Accordion.Control>
          <Accordion.Panel>
            <Stack gap="sm">
              {pack.faqs.map((f) => (
                <div key={f.question}>
                  <Text size="sm" fw={600}>
                    {f.question}
                  </Text>
                  {f.answer ? (
                    <NewText label={t('webCheck.fixAnswer')} value={f.answer} />
                  ) : (
                    <Text size="sm" c="warning">
                      {t('webCheck.fixFillIn')}: {f.fillIn}
                    </Text>
                  )}
                </div>
              ))}
              {pack.schema.faq && (
                <>
                  <Text size="xs" c="dimmed">
                    {t('webCheck.fixFaqSchema')}
                  </Text>
                  <CodeBlock value={pack.schema.faq} />
                </>
              )}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      )}

      {pack.whatsapp && (
        <Accordion.Item value="whatsapp">
          <Accordion.Control>{t('webCheck.fixWhatsapp')}</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="xs">
              <Text size="sm">{t('webCheck.fixWhatsappHelp')}</Text>
              <NewText label={t('webCheck.fixLink')} value={pack.whatsapp.url} />
              <CodeBlock value={pack.whatsapp.html} />
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      )}

      {pack.schema.localBusiness && (
        <Accordion.Item value="schema">
          <Accordion.Control>{t('webCheck.fixSchema')}</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="xs">
              <Text size="sm">{t('webCheck.fixSchemaHelp')}</Text>
              <CodeBlock value={pack.schema.localBusiness} />
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      )}

      {pack.altTexts.length > 0 && (
        <Accordion.Item value="alts">
          <Accordion.Control>
            {t('webCheck.fixAlts')} ({pack.altTexts.length})
          </Accordion.Control>
          <Accordion.Panel>
            <Stack gap="xs">
              <Text size="xs" c="dimmed">
                {t('webCheck.fixAltsHelp')}
              </Text>
              {pack.altTexts.map((a) => (
                <div key={a.image}>
                  <Anchor href={a.image} target="_blank" rel="noopener noreferrer" size="xs" style={{ wordBreak: 'break-all' }}>
                    {a.image.split('/').pop() || a.image}
                  </Anchor>{' '}
                  <Text span size="xs" c="dimmed">
                    ({shortUrl(a.page)})
                  </Text>
                  {a.suggestion ? (
                    <NewText label={t('webCheck.fixAltSuggestion')} value={a.suggestion} />
                  ) : (
                    <Text size="sm" c="warning">
                      {t('webCheck.fixAltDescribe')}
                    </Text>
                  )}
                </div>
              ))}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      )}

      {pack.products.length > 0 && (
        <Accordion.Item value="products">
          <Accordion.Control>
            {t('webCheck.fixProducts')} ({pack.products.length})
          </Accordion.Control>
          <Accordion.Panel>
            <Stack gap="md">
              {pack.products.map((p) => (
                <div key={p.name}>
                  <Group gap={4}>
                    <Text size="sm" fw={600}>
                      {p.name}
                    </Text>
                    <Copy value={productText(p)} />
                  </Group>
                  <NewText label={t('webCheck.fixNewTitle')} value={p.title} />
                  <NewText label={t('webCheck.fixNewDescription')} value={p.description} />
                  <Stack gap={0} mt={4}>
                    {p.outline.map((line) => (
                      <Text key={line} size="sm">
                        • {line}
                      </Text>
                    ))}
                  </Stack>
                </div>
              ))}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      )}
    </Accordion>
  );
}

const productText = (p: FixPack['products'][number]) => [p.title, p.description, '', ...p.outline.map((l) => `- ${l}`)].join('\n');

/** A short message to send the fixes' gist (and the download) to the web person. */
function shareText(t: T, check: WebsiteCheck, pack: FixPack): string {
  const site = (check.report?.finalUrl ?? check.url).replace(/^https?:\/\//, '').replace(/\/$/, '');
  const items = [
    pack.pages.length ? t('webCheck.fixShareTitles', { n: pack.pages.length }) : '',
    pack.faqs.length ? t('webCheck.fixShareFaqs', { n: pack.faqs.length }) : '',
    pack.schema.localBusiness ? t('webCheck.fixSchema') : '',
    pack.whatsapp ? t('webCheck.fixWhatsapp') : '',
    pack.altTexts.length ? t('webCheck.fixShareAlts', { n: pack.altTexts.length }) : '',
    pack.products.length ? t('webCheck.fixShareProducts', { n: pack.products.length }) : '',
  ].filter(Boolean);
  return [t('webCheck.fixShareIntro', { site }), ...items.map((i) => `• ${i}`), '', t('webCheck.fixShareEnd')].join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A printable document with every fix, for whoever edits the website. */
function download(t: T, check: WebsiteCheck, pack: FixPack) {
  const site = check.report?.finalUrl ?? check.url;
  const parts: string[] = [];
  const h2 = (s: string) => parts.push(`<h2>${esc(s)}</h2>`);
  const p = (s: string) => parts.push(`<p>${esc(s)}</p>`);
  const pre = (s: string) => parts.push(`<pre>${esc(s)}</pre>`);

  if (pack.pages.length) {
    h2(t('webCheck.fixPages'));
    for (const pg of pack.pages) {
      parts.push(`<h3>${esc(pg.url)}</h3>`);
      p(`${t('webCheck.fixNow')}: ${pg.current.title || t('webCheck.fixNone')} · ${pg.current.description || t('webCheck.fixNone')}`);
      pre(`<title>${pg.title}</title>\n<meta name="description" content="${pg.description.replace(/"/g, '&quot;')}">`);
    }
  }
  if (pack.faqs.length) {
    h2(t('webCheck.fixFaqs'));
    for (const f of pack.faqs) {
      parts.push(`<h3>${esc(f.question)}</h3>`);
      p(f.answer ?? `${t('webCheck.fixFillIn')}: ${f.fillIn}`);
    }
    if (pack.schema.faq) {
      p(t('webCheck.fixFaqSchema'));
      pre(pack.schema.faq);
    }
  }
  if (pack.whatsapp) {
    h2(t('webCheck.fixWhatsapp'));
    p(t('webCheck.fixWhatsappHelp'));
    pre(pack.whatsapp.html);
  }
  if (pack.schema.localBusiness) {
    h2(t('webCheck.fixSchema'));
    p(t('webCheck.fixSchemaHelp'));
    pre(pack.schema.localBusiness);
  }
  if (pack.altTexts.length) {
    h2(t('webCheck.fixAlts'));
    p(t('webCheck.fixAltsHelp'));
    parts.push(
      `<ul>${pack.altTexts.map((a) => `<li>${esc(a.image)} — <b>${esc(a.suggestion ?? t('webCheck.fixAltDescribe'))}</b></li>`).join('')}</ul>`,
    );
  }
  if (pack.products.length) {
    h2(t('webCheck.fixProducts'));
    for (const pr of pack.products) {
      parts.push(`<h3>${esc(pr.name)}</h3>`);
      pre(`<title>${pr.title}</title>\n<meta name="description" content="${pr.description.replace(/"/g, '&quot;')}">`);
      parts.push(`<ul>${pr.outline.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`);
    }
  }

  const title = `${t('webCheck.fixTitle')} — ${site.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:15px/1.5 system-ui,sans-serif;max-width:860px;margin:32px auto;padding:0 16px}
h2{margin-top:32px;border-bottom:1px solid;padding-bottom:4px}h3{margin:20px 0 4px;font-size:15px;word-break:break-all}
pre{white-space:pre-wrap;word-break:break-all;border:1px solid;padding:10px;font-size:12px}
</style></head><body><h1>${esc(title)}</h1><p>${esc(t('webCheck.fixDocIntro'))}</p>${parts.join('\n')}</body></html>`;

  const blob = new Blob([html], { type: 'text/html' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `website-fixes-${dayjs(pack.createdAt).format('YYYY-MM-DD')}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
