import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { MCP_VIDEO_STUDIO_TOOLS } from './mcp-video-studio.tools.js';
import { MCP_STUDIO_AVATAR_TOOLS } from './mcp-video-studio-avatars.tools.js';
import {
  McpVideoStudioExecutor,
  studioConfirmCost,
  studioCostConfirmEstimate,
} from './mcp-video-studio.executor.js';
import { VIDEO_STUDIO_NOT_ENABLED } from '../video-studio/video-studio-flags.js';
import { toolTierInfo } from '../ai-employees/policy/tiers.js';
import type { McpActor } from './mcp-tool.util.js';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const PLAN = '33333333-3333-4333-8333-333333333333';
const MEMBER = '44444444-4444-4444-8444-444444444444';

const actor = (over: Partial<McpActor> = {}) =>
  ({
    organizationId: 'org-1',
    userId: 'user-1',
    role: 'owner',
    grantedPermissions: [],
    ...over,
  }) as unknown as McpActor;

function setup(over: Record<string, jest.Mock> = {}) {
  const studio = {
    assertEnabled: jest.fn().mockResolvedValue({}),
    config: jest.fn().mockResolvedValue({ enabled: true }),
    process: jest.fn().mockResolvedValue({ id: PROJECT, status: 'processing' }),
    regenerateBroll: jest.fn().mockResolvedValue({ id: 'a1' }),
    swapBroll: jest.fn().mockResolvedValue(null),
    updateProject: jest.fn().mockResolvedValue({ id: PROJECT }),
    approveScript: jest
      .fn()
      .mockResolvedValue({ id: PROJECT, status: 'ready_to_record' }),
    handoff: jest.fn().mockResolvedValue({ ok: true }),
    deleteProject: jest.fn().mockResolvedValue({ deleted: true }),
    render: jest.fn().mockResolvedValue({ id: PROJECT }),
    setProjectVoice: jest.fn().mockResolvedValue({ id: PROJECT }),
    setProjectBuild: jest.fn().mockResolvedValue({ id: PROJECT }),
    setProjectAvatar: jest.fn().mockResolvedValue({ id: PROJECT }),
    createProject: jest.fn().mockResolvedValue({ id: PROJECT }),
    ...over,
  };
  const voices = {
    list: jest.fn().mockResolvedValue([]),
    ttsVoices: jest.fn().mockResolvedValue([]),
    remove: jest.fn().mockResolvedValue({ deleted: true }),
    update: jest.fn().mockResolvedValue({ id: 'v1', isDefault: true }),
  };
  const avatars = {
    list: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 'a1' }),
    update: jest.fn().mockResolvedValue({ id: 'a1' }),
    remove: jest.fn().mockResolvedValue({ deleted: true }),
  };
  const briefPlans = {
    list: jest.fn().mockResolvedValue({ plans: [] }),
    create: jest.fn().mockResolvedValue({ id: PLAN }),
    update: jest.fn().mockResolvedValue({ id: PLAN }),
    remove: jest.fn().mockResolvedValue({ deleted: true, id: PLAN }),
    runNow: jest.fn().mockResolvedValue({ made: 2, results: [] }),
    morningBrief: jest.fn().mockResolvedValue({ items: [] }),
  };
  const brainstorms = {
    brainstorm: jest.fn().mockResolvedValue({ reply: 'ok', ideas: [] }),
  };
  const flow = {
    status: jest.fn().mockResolvedValue({ usable: true }),
    jobs: jest.fn().mockResolvedValue([]),
    cancel: jest.fn().mockResolvedValue({ id: 'j', status: 'cancelled' }),
    importFromSource: jest.fn().mockResolvedValue({ id: 'a', status: 'ready' }),
  };
  const clips = {
    presenters: jest.fn().mockResolvedValue({ heygen: { connected: false, looks: [] } }),
    status: jest.fn().mockResolvedValue({ status: 'none' }),
    start: jest.fn().mockResolvedValue({ status: 'queued' }),
  };
  return {
    studio,
    voices,
    briefPlans,
    brainstorms,
    flow,
    avatars,
    clips,
    exec: new McpVideoStudioExecutor(
      studio as never,
      voices as never,
      briefPlans as never,
      brainstorms as never,
      flow as never,
      undefined,
      undefined,
      undefined,
      undefined,
      avatars as never,
      clips as never,
    ),
  };
}

describe('Video Studio MCP tools', () => {
  it('lists the plan tools once each, all in the catalogue with a studio_ name', () => {
    const names = MCP_VIDEO_STUDIO_TOOLS.map((t) => t.name);
    expect(names).toEqual([
      'studio_list_caption_styles',
      'studio_get_config',
      'studio_list_ai_models',
      'studio_update_settings',
      'studio_list_projects',
      'studio_create_project',
      'studio_get_project',
      'studio_get_activity',
      'studio_write_script',
      'studio_update_project',
      'studio_keep_take',
      'studio_update_script',
      'studio_estimate_cost',
      'studio_list_video_providers',
      'studio_process_project',
      'studio_update_timeline',
      'studio_get_edit_options',
      'studio_set_transitions',
      'studio_set_effects',
      'studio_set_clip_motion',
      'studio_set_voice_enhance',
      'studio_add_graphic',
      'studio_swap_broll',
      'studio_regenerate_broll',
      'studio_list_generate_tools',
      'studio_generate_broll',
      'studio_render_project',
      'studio_handoff_project',
      'studio_list_voices',
      'studio_list_tts_voices',
      'studio_set_project_build',
      'studio_remove_watermark',
      'studio_listen_video',
      'studio_set_edit_level',
      'studio_set_edit_quality',
      'studio_set_project_voice',
      'studio_delete_voice',
      'studio_update_voice',
      'studio_delete_project',
      'studio_brainstorm',
      'studio_list_brief_plans',
      'studio_save_brief_plan',
      'studio_delete_brief_plan',
      'studio_run_brief_plan',
      'studio_get_morning_brief',
      'studio_flow_status',
      'studio_flow_jobs',
      'studio_flow_cancel_job',
      'studio_import_flow_clip',
    ]);
    const catalogue = MCP_TOOLS.map((t) => t.name);
    for (const n of names)
      expect(catalogue.filter((c) => c === n)).toHaveLength(1);
  });

  it('marks reads read-only and uses the marketing scopes', () => {
    for (const t of MCP_VIDEO_STUDIO_TOOLS) {
      const read = Boolean(t.annotations?.readOnlyHint);
      expect(t.scope).toBe(read ? 'products.read' : 'products.write');
    }
    const reads = MCP_VIDEO_STUDIO_TOOLS.filter(
      (t) => t.annotations?.readOnlyHint,
    ).map((t) => t.name);
    expect(reads.sort()).toEqual([
      'studio_estimate_cost',
      'studio_flow_jobs',
      'studio_flow_status',
      'studio_get_activity',
      'studio_get_config',
      'studio_get_edit_options',
      'studio_get_morning_brief',
      'studio_get_project',
      'studio_list_ai_models',
      'studio_list_brief_plans',
      'studio_list_caption_styles',
      'studio_list_generate_tools',
      'studio_list_projects',
      'studio_list_tts_voices',
      'studio_list_video_providers',
      'studio_list_voices',
    ]);
  });

  it('tells the AI to get a yes before it spends, changes, posts or deletes', () => {
    for (const t of MCP_VIDEO_STUDIO_TOOLS) {
      if (t.annotations?.readOnlyHint) continue;
      if (
        t.name === 'studio_create_project' ||
        t.name === 'studio_write_script'
      )
        continue;
      expect(t.description).toMatch(/get a (clear )?yes|Ask the person/);
    }
  });

  it('holds the paid tools for a person when an AI employee calls them', () => {
    for (const n of ['studio_process_project', 'studio_regenerate_broll'])
      expect(toolTierInfo(n)).toMatchObject({
        tier: 5,
        spend: true,
        ask: true,
      });
    expect(toolTierInfo('studio_update_settings')?.tier).toBe(7);
    expect(toolTierInfo('studio_delete_project')?.tier).toBe(6);
    expect(toolTierInfo('studio_handoff_project')?.tier).toBe(4);
    expect(toolTierInfo('studio_get_project')?.tier).toBe(0);
    expect(toolTierInfo('studio_delete_voice')).toMatchObject({
      tier: 6,
      ask: true,
    });
    expect(toolTierInfo('studio_set_project_voice')?.tier).toBe(2);
    expect(toolTierInfo('studio_set_project_build')?.tier).toBe(2);
    expect(toolTierInfo('studio_list_voices')?.tier).toBe(0);
    expect(toolTierInfo('studio_list_tts_voices')?.tier).toBe(0);
    expect(toolTierInfo('studio_update_voice')?.tier).toBe(2);
    expect(toolTierInfo('studio_list_avatars')?.tier).toBe(0);
    expect(toolTierInfo('studio_add_avatar')?.tier).toBe(2);
    expect(toolTierInfo('studio_update_avatar')?.tier).toBe(2);
    expect(toolTierInfo('studio_set_project_avatar')?.tier).toBe(2);
    expect(toolTierInfo('studio_delete_avatar')).toMatchObject({ tier: 6, ask: true });
  });

  it('describes the three modes on studio_create_project and has no tool that clones a voice', () => {
    const create = MCP_VIDEO_STUDIO_TOOLS.find(
      (t) => t.name === 'studio_create_project',
    );
    expect(create?.description).toMatch(/faceless/);
    expect(create?.description).toMatch(/avatar/);
    expect(create?.description).toMatch(/pure_ai/);
    expect(
      MCP_VIDEO_STUDIO_TOOLS.some((t) => /clone_voice|record/.test(t.name)),
    ).toBe(false);
  });
});

describe('McpVideoStudioExecutor', () => {
  it('answers exactly VIDEO_STUDIO_NOT_ENABLED while the module is off', async () => {
    const { exec, studio } = setup({
      assertEnabled: jest
        .fn()
        .mockRejectedValue(new ForbiddenException(VIDEO_STUDIO_NOT_ENABLED)),
    });
    for (const t of MCP_VIDEO_STUDIO_TOOLS) {
      await expect(
        exec.dispatch(actor(), t.name, { projectId: PROJECT }),
      ).rejects.toThrow(VIDEO_STUDIO_NOT_ENABLED);
    }
    expect(studio.config).not.toHaveBeenCalled();
  });

  it('needs the marketing permission', async () => {
    const { exec } = setup();
    await expect(
      exec.dispatch(actor({ role: 'agent' }), 'studio_get_config', {}),
    ).rejects.toThrow(ForbiddenException);
  });

  it('never invents a confirmed cost and passes a given one through', async () => {
    const { exec, studio } = setup();
    await exec.dispatch(actor(), 'studio_process_project', {
      projectId: PROJECT,
    });
    expect(studio.process.mock.calls[0][3]).toEqual({});
    await exec.dispatch(actor(), 'studio_process_project', {
      projectId: PROJECT,
      fromStep: 'broll',
      confirmCostUsd: 0.9,
    });
    expect(studio.process.mock.calls[1][3]).toEqual({
      fromStep: 'broll',
      confirmCostUsd: 0.9,
    });
    await expect(
      exec.dispatch(actor(), 'studio_process_project', {
        projectId: PROJECT,
        confirmCostUsd: 'yes',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('turns "confirm the cost" into an answer with the estimate, and makes nothing', async () => {
    const refusal = new BadRequestException({
      message: 'This will cost about $0.90. Confirm the cost to go ahead.',
      code: 'studio_cost_confirm_needed',
      estimateUsd: 0.9,
    });
    const { exec } = setup({
      regenerateBroll: jest.fn().mockRejectedValue(refusal),
    });
    const out = await exec.dispatch(actor(), 'studio_regenerate_broll', {
      projectId: PROJECT,
      slotId: 's1',
    });
    expect(out).toMatchObject({
      started: false,
      needsCostConfirm: true,
      estimateUsd: 0.9,
    });
  });

  it('lets other refusals through unchanged', async () => {
    const { exec } = setup({
      process: jest
        .fn()
        .mockRejectedValue(new BadRequestException('Write the script first.')),
    });
    await expect(
      exec.dispatch(actor(), 'studio_process_project', { projectId: PROJECT }),
    ).rejects.toThrow('Write the script first.');
  });

  it('deletes only with confirm=true', async () => {
    const { exec, studio } = setup();
    await expect(
      exec.dispatch(actor(), 'studio_delete_project', { projectId: PROJECT }),
    ).rejects.toThrow(ForbiddenException);
    expect(studio.deleteProject).not.toHaveBeenCalled();
    await exec.dispatch(actor(), 'studio_delete_project', {
      projectId: PROJECT,
      confirm: true,
    });
    expect(studio.deleteProject).toHaveBeenCalledWith('org-1', PROJECT);
  });

  it('sends only the given hand-off fields and checks the channels', async () => {
    const { exec, studio } = setup();
    await exec.dispatch(actor(), 'studio_handoff_project', {
      projectId: PROJECT,
      channels: ['instagram', 'instagram', 'whatsapp_status'],
      placement: 'reel',
    });
    expect(studio.handoff.mock.calls[0][3]).toEqual({
      channels: ['instagram', 'whatsapp_status'],
      placement: 'reel',
    });
    await expect(
      exec.dispatch(actor(), 'studio_handoff_project', {
        projectId: PROJECT,
        channels: ['tiktok'],
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      exec.dispatch(actor(), 'studio_handoff_project', {
        projectId: PROJECT,
        channels: ['instagram'],
        scheduleAt: 'tomorrow',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('saves the script, approves it, or both', async () => {
    const { exec, studio } = setup();
    await expect(
      exec.dispatch(actor(), 'studio_update_script', { projectId: PROJECT }),
    ).rejects.toThrow(BadRequestException);
    const out = await exec.dispatch(actor(), 'studio_update_script', {
      projectId: PROJECT,
      script: { lines: [{ id: 'l1', text: 'Hello' }] },
      approve: true,
    });
    expect(studio.updateProject).toHaveBeenCalledWith('org-1', PROJECT, {
      script: { lines: [{ id: 'l1', text: 'Hello' }] },
    });
    expect(studio.approveScript).toHaveBeenCalledWith('org-1', PROJECT);
    expect(out).toMatchObject({ status: 'ready_to_record' });
  });

  it('says a slot was cleared when the swap leaves no clip', async () => {
    const { exec } = setup();
    const out = await exec.dispatch(actor(), 'studio_swap_broll', {
      projectId: PROJECT,
      slotId: 's2',
      kind: 'none',
    });
    expect(out).toEqual({ cleared: true, slotId: 's2' });
  });
});

describe('Video Studio saved avatar tools', () => {
  const AVATAR = '22222222-2222-4222-8222-222222222222';

  it('are in the catalogue once each, with marketing scopes and a yes before changes', () => {
    const names = MCP_STUDIO_AVATAR_TOOLS.map((t) => t.name);
    expect(names).toEqual([
      'studio_list_avatars',
      'studio_add_avatar',
      'studio_update_avatar',
      'studio_delete_avatar',
      'studio_set_project_avatar',
      'studio_list_presenters',
      'studio_make_avatar_clip',
      'studio_set_avatar_voice',
      'studio_listen_avatar_voice',
      'studio_set_own_voice',
      'studio_get_avatar_clip',
    ]);
    const catalogue = MCP_TOOLS.map((t) => t.name);
    for (const t of MCP_STUDIO_AVATAR_TOOLS) {
      expect(catalogue.filter((c) => c === t.name)).toHaveLength(1);
      const read = Boolean(t.annotations?.readOnlyHint);
      expect(t.scope).toBe(read ? 'products.read' : 'products.write');
      if (!read) expect(t.description).toMatch(/get a yes/);
    }
    const { exec } = setup();
    for (const n of names) expect(exec.handles(n)).toBe(true);
  });

  it('lists, adds (stock only), renames and sets the default as the caller', async () => {
    const { exec, avatars } = setup();
    await exec.dispatch(actor(), 'studio_list_avatars', {});
    expect(avatars.list).toHaveBeenCalledWith('org-1', { userId: 'user-1', role: 'owner' });
    await exec.dispatch(actor(), 'studio_add_avatar', { name: ' Aarav sales ', stockId: 'aarav' });
    expect(avatars.create).toHaveBeenCalledWith(
      'org-1',
      { userId: 'user-1', role: 'owner' },
      { name: 'Aarav sales', kind: 'stock', stockId: 'aarav' },
    );
    await expect(
      exec.dispatch(actor(), 'studio_add_avatar', { name: 'x', stockId: 'bob' }),
    ).rejects.toThrow(BadRequestException);
    await exec.dispatch(actor(), 'studio_update_avatar', { avatarId: AVATAR, isDefault: true });
    expect(avatars.update).toHaveBeenCalledWith(
      'org-1',
      { userId: 'user-1', role: 'owner' },
      AVATAR,
      { isDefault: true },
    );
    await expect(
      exec.dispatch(actor(), 'studio_update_avatar', { avatarId: AVATAR, isDefault: false }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      exec.dispatch(actor(), 'studio_update_avatar', { avatarId: AVATAR }),
    ).rejects.toThrow(/name or isDefault/);
  });

  it('deletes an avatar only with confirm=true', async () => {
    const { exec, avatars } = setup();
    await expect(
      exec.dispatch(actor(), 'studio_delete_avatar', { avatarId: AVATAR }),
    ).rejects.toThrow(ForbiddenException);
    expect(avatars.remove).not.toHaveBeenCalled();
    await exec.dispatch(actor(), 'studio_delete_avatar', { avatarId: AVATAR, confirm: true });
    expect(avatars.remove).toHaveBeenCalledWith('org-1', { userId: 'user-1', role: 'owner' }, AVATAR);
  });

  it('picks the avatar of a project: saved, stock or cleared, one at a time', async () => {
    const { exec, studio } = setup();
    const who = { userId: 'user-1', role: 'owner' };
    await exec.dispatch(actor(), 'studio_set_project_avatar', { projectId: PROJECT, avatarId: AVATAR });
    expect(studio.setProjectAvatar).toHaveBeenLastCalledWith('org-1', PROJECT, { avatarId: AVATAR }, who);
    await exec.dispatch(actor(), 'studio_set_project_avatar', { projectId: PROJECT, stockId: 'priya' });
    expect(studio.setProjectAvatar).toHaveBeenLastCalledWith('org-1', PROJECT, { stockId: 'priya' }, who);
    await exec.dispatch(actor(), 'studio_set_project_avatar', { projectId: PROJECT, clear: true });
    expect(studio.setProjectAvatar).toHaveBeenLastCalledWith('org-1', PROJECT, null, who);
    await expect(
      exec.dispatch(actor(), 'studio_set_project_avatar', {
        projectId: PROJECT,
        stockId: 'priya',
        avatarId: AVATAR,
      }),
    ).rejects.toThrow(/either/);
    await expect(
      exec.dispatch(actor(), 'studio_set_project_avatar', { projectId: PROJECT }),
    ).rejects.toThrow(/either/);
  });

  it('lists presenters and makes a presenter clip from the narration', async () => {
    const { exec, clips } = setup();
    const who = { userId: 'user-1', role: 'owner' };
    await exec.dispatch(actor(), 'studio_list_presenters', {});
    expect(clips.presenters).toHaveBeenCalledWith('org-1');
    await exec.dispatch(actor(), 'studio_get_avatar_clip', { projectId: PROJECT });
    expect(clips.status).toHaveBeenCalledWith('org-1', PROJECT);
    await exec.dispatch(actor(), 'studio_make_avatar_clip', {
      projectId: PROJECT,
      source: 'heygen',
      lookId: 'look_1',
      confirm: true,
    });
    expect(clips.start).toHaveBeenLastCalledWith('org-1', who, PROJECT, {
      source: 'heygen',
      lookId: 'look_1',
      stockId: undefined,
      backgroundId: undefined,
      confirm: true,
    });
    await exec.dispatch(actor(), 'studio_make_avatar_clip', { projectId: PROJECT, source: 'studio', stockId: 'meera' });
    expect(clips.start).toHaveBeenLastCalledWith(
      'org-1',
      who,
      PROJECT,
      expect.objectContaining({ source: 'studio', stockId: 'meera', confirm: false }),
    );
    await expect(
      exec.dispatch(actor(), 'studio_make_avatar_clip', { projectId: PROJECT, source: 'veo' }),
    ).rejects.toThrow(/source must be one of/);
    expect(toolTierInfo('studio_list_presenters')?.tier).toBe(0);
    expect(toolTierInfo('studio_get_avatar_clip')?.tier).toBe(0);
    expect(toolTierInfo('studio_make_avatar_clip')?.tier).toBeGreaterThanOrEqual(2);
  });

  it('needs the marketing permission like the app', async () => {
    const { exec, avatars } = setup();
    await expect(
      exec.dispatch(actor({ role: 'agent' }), 'studio_list_avatars', {}),
    ).rejects.toThrow(ForbiddenException);
    expect(avatars.list).not.toHaveBeenCalled();
  });
});

describe('McpVideoStudioExecutor voices', () => {
  it('renames a voice or makes it the default, and never sets isDefault false', async () => {
    const { exec, voices } = setup();
    const VOICE = '22222222-2222-4222-8222-222222222222';
    await exec.dispatch(actor(), 'studio_update_voice', {
      voiceId: VOICE,
      name: 'Hindi - warm',
      isDefault: true,
    });
    expect(voices.update).toHaveBeenCalledWith(
      'org-1',
      { userId: 'user-1', role: 'owner' },
      VOICE,
      { name: 'Hindi - warm', isDefault: true },
    );
    await expect(
      exec.dispatch(actor(), 'studio_update_voice', { voiceId: VOICE, isDefault: false }),
    ).rejects.toThrow(BadRequestException);
  });

  it('deletes a voice only with confirm=true', async () => {
    const { exec, voices } = setup();
    const VOICE = '22222222-2222-4222-8222-222222222222';
    await expect(
      exec.dispatch(actor(), 'studio_delete_voice', { voiceId: VOICE }),
    ).rejects.toThrow(ForbiddenException);
    expect(voices.remove).not.toHaveBeenCalled();
    await exec.dispatch(actor(), 'studio_delete_voice', {
      voiceId: VOICE,
      confirm: true,
    });
    expect(voices.remove).toHaveBeenCalledWith(
      'org-1',
      { userId: 'user-1', role: 'owner' },
      VOICE,
    );
  });

  it('sets a project voice with only the given fields and checks them', async () => {
    const { exec, studio } = setup();
    await exec.dispatch(actor(), 'studio_set_project_voice', {
      projectId: PROJECT,
      voiceId: 'abc123',
      speed: 1.1,
    });
    expect(studio.setProjectVoice).toHaveBeenCalledWith(
      'org-1',
      PROJECT,
      { voiceId: 'abc123', speed: 1.1 },
      expect.objectContaining({ userId: expect.any(String) }),
    );
    await expect(
      exec.dispatch(actor(), 'studio_set_project_voice', {
        projectId: PROJECT,
        voiceId: 'abc123',
        provider: 'polly',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      exec.dispatch(actor(), 'studio_set_project_voice', {
        projectId: PROJECT,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('sets a project build with only the given choices', async () => {
    const { exec, studio } = setup();
    await exec.dispatch(actor(), 'studio_set_project_build', {
      projectId: PROJECT,
      preset: 'pure_ai',
      voice: 'music',
    });
    expect(studio.setProjectBuild).toHaveBeenCalledWith('org-1', PROJECT, {
      preset: 'pure_ai',
      voice: 'music',
    });
  });

  it('passes preset and build through on studio_create_project', async () => {
    const { exec, studio } = setup();
    await exec.dispatch(actor(), 'studio_create_project', {
      source: { topic: 'New arrivals' },
      preset: 'pure_ai',
      build: { sceneTool: 'flow:flow-veo' },
    });
    expect(studio.createProject).toHaveBeenCalledWith(
      'org-1',
      expect.anything(),
      expect.objectContaining({
        preset: 'pure_ai',
        build: { sceneTool: 'flow:flow-veo' },
      }),
    );
  });

  it('lists voices and TTS voices through the voices service', async () => {
    const { exec, voices } = setup();
    await exec.dispatch(actor(), 'studio_list_voices', {});
    expect(voices.list).toHaveBeenCalled();
    await exec.dispatch(actor(), 'studio_list_tts_voices', {
      provider: 'elevenlabs',
    });
    expect(voices.ttsVoices).toHaveBeenCalledWith(
      'org-1',
      'elevenlabs',
      expect.any(String),
    );
  });
});

describe('studio cost helpers', () => {
  it('studioConfirmCost keeps a missing value missing', () => {
    expect(studioConfirmCost(undefined)).toBeUndefined();
    expect(studioConfirmCost(null)).toBeUndefined();
    expect(studioConfirmCost(0)).toBe(0);
    expect(studioConfirmCost(1.5)).toBe(1.5);
    expect(() => studioConfirmCost(-1)).toThrow(BadRequestException);
    expect(() => studioConfirmCost('1.5')).toThrow(BadRequestException);
    expect(() => studioConfirmCost(Number.NaN)).toThrow(BadRequestException);
  });

  it('studioCostConfirmEstimate reads only the cost-confirm refusal', () => {
    expect(studioCostConfirmEstimate(new Error('x'))).toBeNull();
    expect(
      studioCostConfirmEstimate(new BadRequestException('nope')),
    ).toBeNull();
    expect(
      studioCostConfirmEstimate(
        new BadRequestException({
          code: 'studio_cost_confirm_needed',
          estimateUsd: 1.2,
        }),
      ),
    ).toBe(1.2);
  });
});

describe('McpVideoStudioExecutor brainstorm + morning briefs', () => {
  it('tiers the new tools: brainstorm and run cost AI, run and delete ask a person', () => {
    expect(toolTierInfo('studio_brainstorm')).toMatchObject({
      tier: 2,
      aiCost: true,
    });
    expect(toolTierInfo('studio_run_brief_plan')).toMatchObject({
      tier: 2,
      aiCost: true,
      ask: true,
    });
    expect(toolTierInfo('studio_delete_brief_plan')).toMatchObject({
      tier: 6,
      ask: true,
    });
    expect(toolTierInfo('studio_save_brief_plan')?.tier).toBe(2);
    expect(toolTierInfo('studio_list_brief_plans')?.tier).toBe(0);
    expect(toolTierInfo('studio_get_morning_brief')?.tier).toBe(0);
  });

  it('passes the brainstorm chat to the brainstorm service and needs a message', async () => {
    const { exec, brainstorms } = setup();
    const messages = [{ role: 'user', text: 'Ideas for marble reels' }];
    const out = await exec.dispatch(actor(), 'studio_brainstorm', {
      messages,
      productIds: [PROJECT],
      targetSeconds: 30,
    });
    expect(out).toEqual({ reply: 'ok', ideas: [] });
    expect(brainstorms.brainstorm).toHaveBeenCalledWith(
      'org-1',
      { userId: 'user-1', role: 'owner' },
      expect.objectContaining({
        messages,
        productIds: [PROJECT],
        targetSeconds: 30,
      }),
    );
    await expect(
      exec.dispatch(actor(), 'studio_brainstorm', { messages: [] }),
    ).rejects.toThrow(BadRequestException);
  });

  it('creates a plan without planId, updates one with it, and maps tone brand to null', async () => {
    const { exec, briefPlans } = setup();
    await exec.dispatch(actor(), 'studio_save_brief_plan', {
      plan: { name: 'Mine', tone: 'brand' },
    });
    expect(briefPlans.create).toHaveBeenCalledWith(
      'org-1',
      { userId: 'user-1', role: 'owner' },
      { name: 'Mine', tone: null },
    );
    await exec.dispatch(actor(), 'studio_save_brief_plan', {
      planId: PLAN,
      plan: { count: 3 },
    });
    expect(briefPlans.update).toHaveBeenCalledWith(
      'org-1',
      expect.any(Object),
      PLAN,
      { count: 3 },
    );
    await expect(
      exec.dispatch(actor(), 'studio_save_brief_plan', { plan: 'x' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      exec.dispatch(actor(), 'studio_save_brief_plan', {
        planId: 'nope',
        plan: {},
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('deletes and runs a plan only with confirm=true', async () => {
    const { exec, briefPlans } = setup();
    await expect(
      exec.dispatch(actor(), 'studio_delete_brief_plan', { planId: PLAN }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      exec.dispatch(actor(), 'studio_run_brief_plan', { planId: PLAN }),
    ).rejects.toThrow(ForbiddenException);
    expect(briefPlans.remove).not.toHaveBeenCalled();
    expect(briefPlans.runNow).not.toHaveBeenCalled();
    await exec.dispatch(actor(), 'studio_run_brief_plan', {
      planId: PLAN,
      userId: MEMBER,
      confirm: true,
    });
    expect(briefPlans.runNow).toHaveBeenCalledWith(
      'org-1',
      expect.any(Object),
      PLAN,
      MEMBER,
    );
    await exec.dispatch(actor(), 'studio_delete_brief_plan', {
      planId: PLAN,
      confirm: true,
    });
    expect(briefPlans.remove).toHaveBeenCalledWith(
      'org-1',
      expect.any(Object),
      PLAN,
    );
  });

  it('lists plans and the morning brief of the caller', async () => {
    const { exec, briefPlans } = setup();
    await exec.dispatch(actor(), 'studio_list_brief_plans', {});
    await exec.dispatch(actor(), 'studio_get_morning_brief', {});
    expect(briefPlans.list).toHaveBeenCalledWith('org-1', {
      userId: 'user-1',
      role: 'owner',
    });
    expect(briefPlans.morningBrief).toHaveBeenCalledWith('org-1', {
      userId: 'user-1',
      role: 'owner',
    });
  });
});

describe('Google Flow MCP tools', () => {
  const JOB = '55555555-5555-4555-8555-555555555555';

  it('passes the caller to the status and lists only their own jobs unless all=true', async () => {
    const { exec, flow } = setup();
    await exec.dispatch(actor(), 'studio_flow_status', {});
    expect(flow.status).toHaveBeenCalledWith('org-1', 'user-1');
    await exec.dispatch(
      actor({
        role: 'agent',
        grantedPermissions: ['manage_marketing'],
      }),
      'studio_flow_jobs',
      { all: true, limit: 5 },
    );
    expect(flow.jobs).toHaveBeenCalledWith(
      'org-1',
      { userId: 'user-1', role: 'agent' },
      { all: true, limit: 5 },
    );
  });

  it('stops a job and imports a clip only with confirm=true', async () => {
    const { exec, flow } = setup();
    await expect(
      exec.dispatch(actor(), 'studio_flow_cancel_job', { jobId: JOB }),
    ).rejects.toThrow(ForbiddenException);
    expect(flow.cancel).not.toHaveBeenCalled();
    await exec.dispatch(actor(), 'studio_flow_cancel_job', {
      jobId: JOB,
      confirm: true,
    });
    expect(flow.cancel).toHaveBeenCalledWith(
      'org-1',
      { userId: 'user-1', role: 'owner' },
      JOB,
    );

    await expect(
      exec.dispatch(actor(), 'studio_import_flow_clip', {
        projectId: PROJECT,
        fileUrl: 'https://x.test/a.mp4',
      }),
    ).rejects.toThrow(ForbiddenException);
    await exec.dispatch(actor(), 'studio_import_flow_clip', {
      projectId: PROJECT,
      fileUrl: 'https://x.test/a.mp4',
      slotId: 's2',
      confirm: true,
    });
    expect(flow.importFromSource).toHaveBeenCalledWith('org-1', PROJECT, {
      fileUrl: 'https://x.test/a.mp4',
      slotId: 's2',
    });
  });

  it('offers flow as a provider for one B-roll clip', () => {
    const regen = MCP_VIDEO_STUDIO_TOOLS.find(
      (t) => t.name === 'studio_regenerate_broll',
    );
    const props = (
      regen?.inputSchema as { properties: Record<string, { enum?: string[] }> }
    ).properties;
    expect(props.provider.enum).toContain('flow');
  });
});
