import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { MCP_STUDIO_TRANSLATE_TOOLS } from './mcp-video-studio-translate.tools.js';
import { McpVideoStudioExecutor } from './mcp-video-studio.executor.js';
import { toolTierInfo } from '../ai-employees/policy/tiers.js';
import type { McpActor } from './mcp-tool.util.js';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const actor = () =>
  ({ organizationId: 'org-1', userId: 'user-1', role: 'owner', grantedPermissions: [] }) as unknown as McpActor;

function setup() {
  const translate = {
    library: jest.fn().mockResolvedValue({ videos: [] }),
    importVideo: jest.fn().mockResolvedValue({ project: { id: PROJECT }, next: 'upload' }),
    languages: jest.fn().mockResolvedValue({ languages: [] }),
    quote: jest.fn().mockResolvedValue({ canStart: true, _source: 'secret', _targets: [] }),
    start: jest.fn().mockResolvedValue({ translations: [], quote: { totalUsd: 0, _source: 'x' } }),
    get: jest.fn().mockResolvedValue({ id: 't' }),
    listForProject: jest.fn().mockResolvedValue([]),
  };
  const none = {} as never;
  const exec = new McpVideoStudioExecutor(
    { assertEnabled: jest.fn().mockResolvedValue({}) } as never,
    none, none, none, none, none, none, none, translate as never,
  );
  return { translate, exec };
}

describe('Video Studio translate MCP tools', () => {
  it('are in the catalogue, handled and tiered', () => {
    const { exec } = setup();
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const t of MCP_STUDIO_TRANSLATE_TOOLS) {
      expect(names.has(t.name)).toBe(true);
      expect(exec.handles(t.name)).toBe(true);
      expect(toolTierInfo(t.name)).toBeTruthy();
    }
  });

  it('quote hides internal fields; translate needs confirm', async () => {
    const { exec, translate } = setup();
    const q = await exec.dispatch(actor(), 'studio_translate_quote', { projectId: PROJECT, targets: ['en'] });
    expect(q).toEqual({ canStart: true });
    await expect(exec.dispatch(actor(), 'studio_translate_video', { projectId: PROJECT, targets: ['en'] })).rejects.toBeInstanceOf(ForbiddenException);
    const out = await exec.dispatch(actor(), 'studio_translate_video', { projectId: PROJECT, targets: ['en'], lipSync: true, confirm: true });
    expect(translate.start).toHaveBeenCalledWith('org-1', expect.anything(), PROJECT, expect.objectContaining({ targets: ['en'], lipSync: true, confirm: true }));
    expect(out).toEqual({ translations: [], quote: { totalUsd: 0 } });
    await expect(exec.dispatch(actor(), 'studio_translate_quote', { projectId: PROJECT, targets: [] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('import checks ids', async () => {
    const { exec, translate } = setup();
    await expect(exec.dispatch(actor(), 'studio_import_video', { libraryVideoId: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    await exec.dispatch(actor(), 'studio_import_video', { libraryVideoId: PROJECT, aspect: '9:16' });
    expect(translate.importVideo).toHaveBeenCalled();
  });
});
