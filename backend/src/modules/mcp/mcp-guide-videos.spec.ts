import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MCP_TOOLS } from './mcp-tools.catalog';
import { toolTierInfo } from '../ai-employees/policy/tiers';
import { McpGuideVideosExecutor } from './mcp-guide-videos.executor';
import { MCP_GUIDE_VIDEO_ADMIN_TOOLS, MCP_GUIDE_VIDEO_TOOLS } from './mcp-guide-videos.tools';

const ID = '11111111-1111-1111-1111-111111111111';

function makeExec(superAdmin = true) {
  const guides = {
    requireSuperAdmin: jest.fn(async () => {
      if (!superAdmin) throw new ForbiddenException('Super Admin privileges required');
    }),
    listForFeature: jest.fn(async () => ({ videos: [] })),
    availableFeatures: jest.fn(async () => ({ features: [] })),
    listAll: jest.fn(async () => ({ videos: [] })),
    createUpload: jest.fn(async () => ({ storageKey: 'guides/web/video-1-abcdef12.mp4' })),
    create: jest.fn(async () => ({ id: ID })),
    update: jest.fn(async () => ({ id: ID })),
    reorder: jest.fn(async () => ({ ok: true })),
    remove: jest.fn(async () => ({ ok: true })),
  };
  const exec = new McpGuideVideosExecutor(guides as never);
  const actor = { userId: 'u1', organizationId: 'org-1', role: 'owner' } as never;
  return { exec, guides, actor };
}

describe('guide video MCP tools', () => {
  it('are in the catalogue, handled by the executor and tiered', () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    const { exec } = makeExec();
    for (const t of MCP_GUIDE_VIDEO_TOOLS) {
      expect(names.has(t.name)).toBe(true);
      expect(exec.handles(t.name)).toBe(true);
      expect(toolTierInfo(t.name)).toBeTruthy();
    }
    expect(toolTierInfo('delete_guide_video')?.tier).toBe(6);
    expect(toolTierInfo('list_guide_videos')?.tier).toBe(0);
  });

  it('list: one feature, the available pages, or (Super Admin) everything', async () => {
    const { exec, guides, actor } = makeExec();
    await exec.dispatch(actor, 'list_guide_videos', { featureKey: 'video-studio', platform: 'web', language: 'hindi' });
    expect(guides.listForFeature).toHaveBeenCalledWith('video-studio', 'web', 'hindi');
    await exec.dispatch(actor, 'list_guide_videos', { platform: 'app' });
    expect(guides.availableFeatures).toHaveBeenCalledWith('app');
    await exec.dispatch(actor, 'list_guide_videos', { all: true, language: 'english' });
    expect(guides.listAll).toHaveBeenCalledWith({ featureKey: undefined, platform: undefined, language: 'english' });
  });

  it('members can list but not write', async () => {
    const { exec, guides, actor } = makeExec(false);
    await exec.dispatch(actor, 'list_guide_videos', { featureKey: 'leads' });
    for (const t of MCP_GUIDE_VIDEO_ADMIN_TOOLS) {
      await expect(exec.dispatch(actor, t.name, { confirm: true, videoId: ID })).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(exec.dispatch(actor, 'list_guide_videos', { all: true })).rejects.toBeInstanceOf(ForbiddenException);
    expect(guides.remove).not.toHaveBeenCalled();
  });

  it('add / update / delete need confirm and pass only guide fields', async () => {
    const { exec, guides, actor } = makeExec();
    await expect(exec.dispatch(actor, 'delete_guide_video', { videoId: ID })).rejects.toBeInstanceOf(ForbiddenException);
    await exec.dispatch(actor, 'add_guide_video', {
      featureKey: 'video-studio',
      platform: 'web',
      language: 'english',
      title: 'Make a video',
      videoKey: 'guides/web/video-1-abcdef12.mp4',
      confirm: true,
    });
    expect(guides.create).toHaveBeenCalledWith('u1', {
      featureKey: 'video-studio',
      platform: 'web',
      language: 'english',
      title: 'Make a video',
      videoKey: 'guides/web/video-1-abcdef12.mp4',
    });
    await exec.dispatch(actor, 'update_guide_video', { videoId: ID, title: 'New', confirm: true });
    expect(guides.update).toHaveBeenCalledWith(ID, { title: 'New' });
    await expect(exec.dispatch(actor, 'update_guide_video', { videoId: 'x', confirm: true })).rejects.toBeInstanceOf(BadRequestException);
    await exec.dispatch(actor, 'delete_guide_video', { videoId: ID, confirm: true });
    expect(guides.remove).toHaveBeenCalledWith(ID);
  });

  it('upload link passes kind, platform and type', async () => {
    const { exec, guides, actor } = makeExec();
    await exec.dispatch(actor, 'create_guide_video_upload', { kind: 'poster', platform: 'app', contentType: 'image/png' });
    expect(guides.createUpload).toHaveBeenCalledWith('u1', { kind: 'poster', platform: 'app', contentType: 'image/png', sizeBytes: undefined });
  });
});
