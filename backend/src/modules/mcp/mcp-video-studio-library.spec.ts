import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { MCP_STUDIO_LIBRARY_TOOLS } from './mcp-video-studio-library.tools.js';
import { McpVideoStudioExecutor } from './mcp-video-studio.executor.js';
import { toolTierInfo } from '../ai-employees/policy/tiers.js';
import type { McpActor } from './mcp-tool.util.js';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const SKILL = '22222222-2222-4222-8222-222222222222';
const REF = '33333333-3333-4333-8333-333333333333';

const actor = (over: Partial<McpActor> = {}) =>
  ({ organizationId: 'org-1', userId: 'user-1', role: 'owner', grantedPermissions: [], ...over }) as unknown as McpActor;

function setup() {
  const studio = {
    assertEnabled: jest.fn().mockResolvedValue({}),
    setBrief: jest.fn().mockResolvedValue({ id: PROJECT }),
    makeVoiceover: jest.fn().mockResolvedValue({ key: 'k', durationMs: 1000 }),
    listProjectAssets: jest.fn().mockResolvedValue({ assets: [], max: 10 }),
    addProjectAsset: jest.fn().mockResolvedValue({ key: 'studio/org-1/assets/p/a.png' }),
    removeProjectAsset: jest.fn().mockResolvedValue({ id: PROJECT }),
    placeProjectAssets: jest.fn().mockResolvedValue({ id: PROJECT }),
  };
  const skills = {
    list: jest.fn().mockResolvedValue({ skills: [] }),
    get: jest.fn().mockResolvedValue({ id: SKILL }),
    parseUpload: jest.fn().mockResolvedValue({ draft: { name: 'x' }, notes: [] }),
    draftWithAi: jest.fn().mockResolvedValue({ draft: {}, notes: [] }),
    create: jest.fn().mockResolvedValue({ id: SKILL }),
    update: jest.fn().mockResolvedValue({ id: SKILL }),
    remove: jest.fn().mockResolvedValue({ deleted: true }),
    copyStarter: jest.fn().mockResolvedValue({ id: SKILL }),
    addRule: jest.fn().mockResolvedValue({ id: SKILL }),
  };
  const references = {
    list: jest.fn().mockResolvedValue({ references: [] }),
    get: jest.fn().mockResolvedValue({ id: REF }),
    upload: jest.fn().mockResolvedValue({ id: REF }),
    addFromLink: jest.fn().mockResolvedValue({ id: REF }),
    analyze: jest.fn().mockResolvedValue({ id: REF, status: 'queued' }),
    remove: jest.fn().mockResolvedValue({ deleted: true }),
  };
  const none = {} as never;
  const exec = new McpVideoStudioExecutor(studio as never, none, none, none, none, skills as never, references as never);
  return { studio, skills, references, exec };
}

describe('Video Studio library MCP tools', () => {
  it('are in the catalogue, handled by the studio executor and tiered', () => {
    const { exec } = setup();
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const t of MCP_STUDIO_LIBRARY_TOOLS) {
      expect(names.has(t.name)).toBe(true);
      expect(exec.handles(t.name)).toBe(true);
      expect(toolTierInfo(t.name)).toBeTruthy();
    }
  });

  it('checks the studio switch first, then the marketing permission', async () => {
    const { exec, studio } = setup();
    studio.assertEnabled.mockRejectedValueOnce(new ForbiddenException('off'));
    await expect(exec.dispatch(actor(), 'studio_list_skills', {})).rejects.toThrow('off');
    await expect(
      exec.dispatch(actor({ role: 'agent' } as never), 'studio_list_skills', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('import parses base64 or text without saving; save needs confirm', async () => {
    const { exec, skills } = setup();
    await exec.dispatch(actor(), 'studio_import_skill', { fileData: Buffer.from('PK').toString('base64'), fileName: 'a.zip' });
    expect(skills.parseUpload).toHaveBeenCalledWith('org-1', expect.any(Buffer), 'a.zip');
    await exec.dispatch(actor(), 'studio_import_skill', { text: '---\nname: x\n---' });
    expect(skills.create).not.toHaveBeenCalled();
    await expect(exec.dispatch(actor(), 'studio_save_skill', { skill: { name: 'x' } })).rejects.toBeInstanceOf(ForbiddenException);
    await exec.dispatch(actor(), 'studio_save_skill', { skill: { name: 'x' }, confirm: true });
    expect(skills.create).toHaveBeenCalled();
    await exec.dispatch(actor(), 'studio_save_skill', { skillId: SKILL, skill: { name: 'y' }, confirm: true });
    expect(skills.update).toHaveBeenCalledWith('org-1', expect.anything(), SKILL, { name: 'y' });
  });

  it('references: link or base64, analyse and delete need confirm', async () => {
    const { exec, references } = setup();
    await exec.dispatch(actor(), 'studio_upload_reference', { fileUrl: 'https://cdn.example.com/a.mp4' });
    expect(references.addFromLink).toHaveBeenCalled();
    await exec.dispatch(actor(), 'studio_upload_reference', { fileData: Buffer.from('x').toString('base64') });
    expect(references.upload).toHaveBeenCalled();
    await expect(exec.dispatch(actor(), 'studio_analyze_reference', { referenceId: REF })).rejects.toBeInstanceOf(ForbiddenException);
    await exec.dispatch(actor(), 'studio_analyze_reference', { referenceId: REF, confirm: true });
    expect(references.analyze).toHaveBeenCalled();
    await expect(exec.dispatch(actor(), 'studio_get_reference', { referenceId: 'nope' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('brief: only sent keys, null clears', async () => {
    const { exec, studio } = setup();
    await exec.dispatch(actor(), 'studio_set_project_brief', { projectId: PROJECT, skillIds: ['starter:product-showcase'], referenceIds: null });
    expect(studio.setBrief).toHaveBeenCalledWith('org-1', PROJECT, expect.objectContaining({ skillIds: ['starter:product-showcase'], referenceIds: null, userScript: undefined }));
    await expect(exec.dispatch(actor(), 'studio_set_project_brief', { projectId: PROJECT, skillIds: 'x' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('voice-over needs confirm and checks the provider', async () => {
    const { exec, studio } = setup();
    await expect(exec.dispatch(actor(), 'studio_make_voiceover', { text: 'नमस्ते' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(exec.dispatch(actor(), 'studio_make_voiceover', { text: 'x', provider: 'openai', confirm: true })).rejects.toBeInstanceOf(BadRequestException);
    await exec.dispatch(actor(), 'studio_make_voiceover', { text: 'नमस्ते', voiceId: 'Kore', language: 'hi', confirm: true });
    expect(studio.makeVoiceover).toHaveBeenCalledWith('org-1', expect.anything(), expect.objectContaining({ text: 'नमस्ते', voiceId: 'Kore', provider: null }));
  });

  it('own pictures / clips: add by link or base64, note, remove and place (both with confirm)', async () => {
    const { exec, studio } = setup();
    await exec.dispatch(actor(), 'studio_list_project_assets', { projectId: PROJECT });
    expect(studio.listProjectAssets).toHaveBeenCalledWith('org-1', PROJECT);
    await exec.dispatch(actor(), 'studio_add_project_asset', { projectId: PROJECT, fileUrl: 'https://x.test/a.png', note: 'Home' });
    expect(studio.addProjectAsset).toHaveBeenCalledWith('org-1', PROJECT, { url: 'https://x.test/a.png', fileName: null, note: 'Home' });
    await exec.dispatch(actor(), 'studio_add_project_asset', { projectId: PROJECT, fileData: Buffer.from('png').toString('base64'), fileName: 'a.png' });
    expect(studio.addProjectAsset).toHaveBeenLastCalledWith('org-1', PROJECT, expect.objectContaining({ file: expect.any(Buffer), fileName: 'a.png' }));
    await expect(exec.dispatch(actor(), 'studio_add_project_asset', { projectId: PROJECT })).rejects.toBeInstanceOf(BadRequestException);
    await exec.dispatch(actor(), 'studio_update_project_asset', { projectId: PROJECT, key: 'k1', note: 'New' });
    expect(studio.setBrief).toHaveBeenLastCalledWith('org-1', PROJECT, { extraAssetNotes: { k1: 'New' } });
    await expect(exec.dispatch(actor(), 'studio_remove_project_asset', { projectId: PROJECT, key: 'k1' })).rejects.toThrow();
    await exec.dispatch(actor(), 'studio_remove_project_asset', { projectId: PROJECT, key: 'k1', confirm: true });
    expect(studio.removeProjectAsset).toHaveBeenCalledWith('org-1', PROJECT, 'k1');
    await expect(exec.dispatch(actor(), 'studio_place_project_assets', { projectId: PROJECT })).rejects.toThrow();
    await exec.dispatch(actor(), 'studio_place_project_assets', { projectId: PROJECT, confirm: true });
    expect(studio.placeProjectAssets).toHaveBeenCalledWith('org-1', PROJECT);
  });
});
