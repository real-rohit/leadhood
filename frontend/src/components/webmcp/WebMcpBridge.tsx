'use client';

/**
 * WebMCP: hands CRM tools to the AI agent built into the browser (Chrome
 * `document.modelContext`, older previews `navigator.modelContext`). The agent
 * calls them inside this logged-in session, so it acts as this person with the
 * same permissions as the app. Owner/admin switch it on in Settings → Live Connect.
 */
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';

export type WebMcpTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
};

export type WebMcpToolsResponse = {
  enabled: boolean;
  allowChanges: boolean;
  tools: WebMcpTool[];
};

export const WEBMCP_TOOLS_KEY = ['webmcp-tools'] as const;

type ModelContext = {
  /** Spec: returns a promise that rejects on a bad or duplicate tool; early previews return nothing. */
  registerTool: (
    tool: WebMcpTool & { execute: (input: unknown) => Promise<string> },
    options?: { signal?: AbortSignal },
  ) => unknown;
  getTools?: () => Promise<Array<{ name: string }>>;
};

/** What the page handed to the browser, readable in DevTools as `ventaiqWebMcp`. */
type WebMcpStatus = {
  supported: boolean;
  enabled?: boolean;
  offered: number;
  registered: number;
  failed: Array<{ name: string; error: string }>;
  error?: string;
  at?: string;
};

function report(status: WebMcpStatus) {
  (window as any).ventaiqWebMcp = status;
  const tag = '[Leadhood WebMCP]';
  if (status.error) console.warn(tag, status.error);
  else if (!status.enabled) console.info(tag, 'Browser AI is off for this organization (Settings → Live Connect).');
  else if (status.failed.length) console.warn(tag, `registered ${status.registered}/${status.offered} tools`, status.failed);
  else console.info(tag, `registered ${status.registered} tools`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One registration. A tool from the previous set may still be on its way out
 * (its abort is processed as a task), which rejects with "already exists": retry briefly.
 */
async function registerOne(mc: ModelContext, tool: WebMcpTool, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    try {
      await mc.registerTool({ ...tool, execute: (input) => runTool(tool.name, input) }, { signal });
      return;
    } catch (err: any) {
      if (signal.aborted) return;
      if (err?.name !== 'InvalidStateError' || attempt >= 5) throw err;
      await sleep(100 * (attempt + 1));
    }
  }
}

/** The browser's WebMCP entry point, or null where the browser has none. */
export function getModelContext(): ModelContext | null {
  if (typeof window === 'undefined') return null;
  const mc = (document as any).modelContext ?? (navigator as any).modelContext;
  return mc && typeof mc.registerTool === 'function' ? mc : null;
}

async function runTool(name: string, input: unknown): Promise<string> {
  // Early Chrome builds pass the arguments as a JSON string.
  const args = typeof input === 'string' ? (input ? JSON.parse(input) : {}) : input ?? {};
  const res = await api.post<{ ok: boolean; data?: unknown; error?: string }>(
    `webmcp/tools/${encodeURIComponent(name)}`,
    { args },
  );
  if (!res.ok) throw new Error(res.error || 'Tool failed');
  return JSON.stringify(res.data ?? null);
}

export function WebMcpBridge({ orgId }: { orgId: string | null }) {
  const supported = getModelContext() !== null;
  const { data, error } = useQuery({
    queryKey: [...WEBMCP_TOOLS_KEY, orgId],
    queryFn: () => api.get<WebMcpToolsResponse>('webmcp/tools'),
    enabled: supported && Boolean(orgId),
    staleTime: 10 * 60_000,
  });

  useEffect(() => {
    if (error) {
      report({ supported, offered: 0, registered: 0, failed: [], error: `Could not load tools: ${(error as Error).message}` });
    }
  }, [error, supported]);

  useEffect(() => {
    const mc = getModelContext();
    if (!mc || !data) return;
    if (!data.enabled || !data.tools.length) {
      report({ supported: true, enabled: data.enabled, offered: 0, registered: 0, failed: [] });
      return;
    }
    const controller = new AbortController();
    void (async () => {
      const results = await Promise.allSettled(
        data.tools.map((tool) => registerOne(mc, tool, controller.signal)),
      );
      if (controller.signal.aborted) return;
      const failed = results.flatMap((r, i) =>
        r.status === 'rejected'
          ? [{ name: data.tools[i].name, error: String(r.reason?.message || r.reason) }]
          : [],
      );
      report({
        supported: true,
        enabled: true,
        offered: data.tools.length,
        registered: data.tools.length - failed.length,
        failed,
        at: new Date().toISOString(),
      });
    })();
    return () => controller.abort();
  }, [data]);

  return null;
}
