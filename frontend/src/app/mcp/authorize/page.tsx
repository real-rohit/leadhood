'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Button,
  Card,
  Checkbox,
  Container,
  Stack,
  Text,
  Title,
  Alert,
  Badge,
} from '@mantine/core';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';

/** Mirror of backend inferMcpClientTypeFromOAuth — keep labels honest on consent UI. */
function inferClientFromRedirect(redirectUri: string): {
  id: string;
  label: string;
} {
  let host = '';
  try {
    host = new URL(redirectUri).hostname.toLowerCase();
  } catch {
    host = '';
  }
  const rules: Array<{ id: string; label: string; hosts: string[] }> = [
    {
      id: 'chatgpt',
      label: 'ChatGPT',
      hosts: [
        'chatgpt.com',
        'chat.openai.com',
        'openai.com',
        'platform.openai.com',
      ],
    },
    {
      id: 'claude',
      label: 'Claude',
      hosts: ['claude.ai', 'claude.com', 'anthropic.com'],
    },
    {
      id: 'gemini',
      label: 'Google Gemini',
      hosts: [
        'gemini.google.com',
        'aistudio.google.com',
        'oauth-redirect.googleusercontent.com',
      ],
    },
    {
      id: 'cursor',
      label: 'Cursor',
      hosts: ['cursor.com'],
    },
    {
      id: 'copilot',
      label: 'GitHub Copilot / VS Code',
      hosts: ['copilot.microsoft.com', 'github.com', 'vscode.dev'],
    },
    {
      id: 'capture',
      label: 'Leadhood Capture (browser extension)',
      hosts: ['chromiumapp.org'],
    },
  ];
  for (const rule of rules) {
    if (rule.hosts.some((h) => host === h || host.endsWith(`.${h}`))) {
      return { id: rule.id, label: rule.label };
    }
  }
  return { id: 'custom', label: 'MCP client' };
}

function McpAuthorizeInner() {
  const params = useSearchParams();
  const { isAuthenticated, authLoading, checkAuth } = useAuthStore();
  const [fullAccess, setFullAccess] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) checkAuth();
  }, [isAuthenticated, checkAuth]);

  const clientId = params.get('client_id') || '';
  const redirectUri = params.get('redirect_uri') || '';
  const state = params.get('state') || '';
  const codeChallenge = params.get('code_challenge') || '';
  const explicitType = params.get('client_type') || '';
  const inferred = useMemo(
    () => inferClientFromRedirect(redirectUri),
    [redirectUri],
  );
  // Prefer redirect host over stale client_type=claude defaults from older links.
  const clientType =
    inferred.id !== 'custom' ? inferred.id : explicitType || 'custom';
  // Leadhood Capture browser extension: the server gives it only its capture tools (24 h, renews itself).
  const isCapture = useMemo(() => {
    try {
      return new URL(redirectUri).hostname.endsWith('.chromiumapp.org');
    } catch {
      return false;
    }
  }, [redirectUri]);
  const clientLabel = isCapture
    ? 'Leadhood Capture'
    : inferred.id !== 'custom'
      ? inferred.label
      : explicitType === 'claude'
        ? 'Claude'
        : explicitType === 'chatgpt'
          ? 'ChatGPT'
          : 'MCP client';

  const returnPath = useMemo(() => {
    const q = params.toString();
    return `/mcp/authorize${q ? `?${q}` : ''}`;
  }, [params]);

  if (authLoading) {
    return <Text p="xl">Checking session…</Text>;
  }

  if (!isAuthenticated) {
    return (
      <Container py="xl">
        <Card withBorder p="lg">
          <Title order={3}>Connect Leadhood</Title>
          <Text mt="sm">
            Log in to Leadhood first, then allow {clientLabel}.
          </Text>
          <Button
            mt="md"
            component="a"
            href={`/login?next=${encodeURIComponent(returnPath)}`}
          >
            Login
          </Button>
        </Card>
      </Container>
    );
  }

  const allow = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ redirectUrl: string }>(
        'mcp/admin/oauth/consent',
        {
          clientId,
          redirectUri,
          state,
          codeChallenge,
          clientType,
          scopes: fullAccess
            ? ['*']
            : ['leads.read', 'analytics.read', 'inbox.read'],
        },
      );
      window.location.href = res.redirectUrl;
    } catch (err: any) {
      setError(err.message || 'Consent failed');
      setBusy(false);
    }
  };

  return (
    <Container py="xl" size="sm">
      <Card withBorder p="lg">
        <Title order={3}>Allow Live Connect?</Title>
        <Text mt="sm" c="dimmed">
          <Badge mr="xs" variant="light">
            {clientLabel}
          </Badge>
          {isCapture
            ? 'The browser extension can save suppliers, leads and list rows, buy the IndiaMART BuyLeads you confirm, and draft comments. It gets only these tools, in this organization, and its sign-in renews itself every day.'
            : 'It can use the Leadhood tools you allow here. Each AI (Claude / ChatGPT) gets its own key.'}
        </Text>
        {error && (
          <Alert color="danger" mt="md">
            {error}
          </Alert>
        )}
        <Stack mt="md">
          {!isCapture && (
            <Checkbox
              checked={fullAccess}
              onChange={(e) => setFullAccess(e.currentTarget.checked)}
              label="Full access (read, write, delete)"
              description="Only what your own role allows in the app."
            />
          )}
          <Text size="xs" c="dimmed">
            Client: {clientId || '—'} · Redirect: {redirectUri || '—'}
          </Text>
          <Button
            onClick={allow}
            loading={busy}
            disabled={!clientId || !redirectUri}
          >
            Allow {clientLabel}
          </Button>
        </Stack>
      </Card>
    </Container>
  );
}

export default function McpAuthorizePage() {
  return (
    <Suspense fallback={<Text p="xl">Loading…</Text>}>
      <McpAuthorizeInner />
    </Suspense>
  );
}
