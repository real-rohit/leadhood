/**
 * Platform media library (Super Admin only): the platform-wide store of AI clips Video Studio
 * saves and reuses. Part of MCP_PLATFORM_TOOLS (hidden from every non Super Admin connection),
 * dispatched by McpMediaLibraryExecutor through McpPlatformExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({
  name,
  scope: annotations.readOnlyHint ? 'settings.read' : 'settings.write',
  description,
  inputSchema,
  annotations,
});

export const MCP_MEDIA_LIBRARY_TOOLS: McpToolDef[] = [
  tool(
    'list_media_library',
    'Leadhood Super Admin only: the platform media library — AI clips Video Studio made once and can reuse for any org (the reusing org pays the credits the clip first cost). Each item: prompt (what it shows), provider/model, aspect, seconds, vendor costUsd, credits, useCount, creditsEarned, source org and a 1-hour preview link. Filter with status (active / hidden) and q (text in the prompt, model or provider). Free to call.',
    obj({
      status: S('active or hidden (omit for both)'),
      q: S('Text to look for in the prompt, model or provider'),
      limit: N('How many (1-100, default 40)'),
      offset: N('Skip this many (paging)'),
    }),
    READ,
  ),
  tool(
    'get_media_library_stats',
    'Leadhood Super Admin only: totals of the platform media library — clips, reuses, credits earned from reuses, vendor USD saved, vendor USD spent — and its settings (saveEnabled, reuseEnabled, threshold = how similar a request must be to reuse a clip). Free to call.',
    obj({}),
    READ,
  ),
  tool(
    'update_media_library_item',
    'Leadhood Super Admin only: hide a library clip so Studio never reuses it again (status=hidden), or bring it back (status=active). Projects that already used it keep their copy. Show the clip to the user and get a yes before calling.',
    obj(
      {
        itemId: S('Clip id from list_media_library'),
        status: S('hidden or active'),
      },
      ['itemId', 'status'],
    ),
    WRITE,
  ),
  tool(
    'update_media_library_settings',
    'Leadhood Super Admin only: switch the platform media library. saveEnabled = keep new AI clips in the library; reuseEnabled = Studio reuses a stored clip instead of making a new one (the org still pays the clip\'s first credits, never less than making it again); threshold = similarity needed (0.85-0.99, default 0.90; higher = stricter). Show the change to the user and get a yes before calling.',
    obj({
      saveEnabled: B('Keep new AI clips in the library'),
      reuseEnabled: B('Reuse stored clips in Video Studio'),
      threshold: N('Similarity needed to reuse (0.85-0.99)'),
    }),
    WRITE,
  ),
];
