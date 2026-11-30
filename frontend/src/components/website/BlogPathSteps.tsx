'use client';

import React from 'react';
import { Code, CopyButton, Button, Group, Stack, Tabs, Text } from '@mantine/core';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

/** The forwarding rules for company.com/blog, filled in for this site (G11.6). */
export function blogPathSnippets(domain: string, forwardTo: string) {
  const host = forwardTo.replace(/^https?:\/\//, '');
  const routes = [`${domain}/blog*`, `${domain}/_next/*`];
  if (!domain.startsWith('www.')) routes.push(`www.${domain}/blog*`, `www.${domain}/_next/*`);
  return {
    routes,
    cloudflare: `// Leadhood blog at ${domain}/blog
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const target = '${forwardTo}' + url.pathname + url.search;
    return fetch(new Request(target, request), { redirect: 'manual' });
  },
};`,
    nginx: `# Leadhood blog at ${domain}/blog
location ~ ^/(blog|_next)(/|$) {
    proxy_pass https://${host};
    proxy_set_header Host ${host};
    proxy_ssl_server_name on;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}`,
    apache: `# Leadhood blog at ${domain}/blog
SSLProxyEngine on
ProxyPreserveHost Off
ProxyPass "/blog" "${forwardTo}/blog"
ProxyPassReverse "/blog" "${forwardTo}/blog"
ProxyPass "/_next/" "${forwardTo}/_next/"`,
    vercel: `{
  "rewrites": [
    { "source": "/blog", "destination": "${forwardTo}/blog" },
    { "source": "/blog/:path*", "destination": "${forwardTo}/blog/:path*" },
    { "source": "/_next/:path*", "destination": "${forwardTo}/_next/:path*" }
  ]
}`,
    netlify: `/blog       ${forwardTo}/blog         200
/blog/*     ${forwardTo}/blog/:splat  200
/_next/*    ${forwardTo}/_next/:splat 200`,
  };
}

function Snippet({ code }: { code: string }) {
  const { t } = useT();
  return (
    <Stack gap={4}>
      <Code block style={{ whiteSpace: 'pre', overflowX: 'auto' }}>
        {code}
      </Code>
      <Group justify="flex-end">
        <CopyButton value={code}>
          {({ copied, copy }) => (
            <Button size="compact-xs" variant="subtle" leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />} onClick={copy}>
              {copied ? t('webSiteDomain.copied') : t('webSiteDomain.copy')}
            </Button>
          )}
        </CopyButton>
      </Group>
    </Stack>
  );
}

/** G11.6: how to forward company.com/blog to Leadhood, for the usual kinds of hosting. */
export function BlogPathSteps({ domain, forwardTo, blogUrl }: { domain: string; forwardTo: string; blogUrl: string }) {
  const { t } = useT();
  const s = blogPathSnippets(domain, forwardTo);
  return (
    <Stack gap={6}>
      <Text size="sm" fw={500}>
        {t('webSiteDomain.pathStepsTitle')}
      </Text>
      <Tabs defaultValue="cloudflare" keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="cloudflare">Cloudflare</Tabs.Tab>
          <Tabs.Tab value="nginx">Nginx</Tabs.Tab>
          <Tabs.Tab value="apache">Apache</Tabs.Tab>
          <Tabs.Tab value="vercel">Vercel</Tabs.Tab>
          <Tabs.Tab value="netlify">Netlify</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="cloudflare" pt="xs">
          <Text size="xs" c="dimmed" mb={4}>
            {t('webSiteDomain.pathCloudflare', { routes: s.routes.join(', ') })}
          </Text>
          <Snippet code={s.cloudflare} />
        </Tabs.Panel>
        <Tabs.Panel value="nginx" pt="xs">
          <Text size="xs" c="dimmed" mb={4}>
            {t('webSiteDomain.pathNginx')}
          </Text>
          <Snippet code={s.nginx} />
        </Tabs.Panel>
        <Tabs.Panel value="apache" pt="xs">
          <Text size="xs" c="dimmed" mb={4}>
            {t('webSiteDomain.pathApache')}
          </Text>
          <Snippet code={s.apache} />
        </Tabs.Panel>
        <Tabs.Panel value="vercel" pt="xs">
          <Text size="xs" c="dimmed" mb={4}>
            {t('webSiteDomain.pathVercel')}
          </Text>
          <Snippet code={s.vercel} />
        </Tabs.Panel>
        <Tabs.Panel value="netlify" pt="xs">
          <Text size="xs" c="dimmed" mb={4}>
            {t('webSiteDomain.pathNetlify')}
          </Text>
          <Snippet code={s.netlify} />
        </Tabs.Panel>
      </Tabs>
      <Text size="xs" c="dimmed">
        {t('webSiteDomain.pathAfter', { url: blogUrl })}
      </Text>
    </Stack>
  );
}
