import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { MCP_STUDIO_REVIEW_TOOLS } from './mcp-video-studio-review.tools.js';
import { McpVideoStudioExecutor } from './mcp-video-studio.executor.js';
import { toolTierInfo } from '../ai-employees/policy/tiers.js';
import type { McpActor } from './mcp-tool.util.js';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const VERSION = '22222222-2222-4222-8222-222222222222';
const COMMENT = '33333333-3333-4333-8333-333333333333';

const actor = () =>
  ({ organizationId: 'org-1', userId: 'user-1', role: 'owner', grantedPermissions: [] }) as unknown as McpActor;

function setup() {
  const studio = { assertEnabled: jest.fn().mockResolvedValue({}) };
  const review = {
    listComments: jest.fn().mockResolvedValue({ comments: [], openCount: 0 }),
    addComment: jest.fn().mockResolvedValue({ id: COMMENT }),
    updateComment: jest.fn().mockResolvedValue({ id: COMMENT }),
    deleteComment: jest.fn().mockResolvedValue({ deleted: true }),
    planRevision: jest.fn().mockResolvedValue({ ops: [{ type: 'note', text: 'x' }], confirmCostUsd: 0 }),
    applyRevision: jest.fn().mockResolvedValue({ version: { number: 2 } }),
    listVersions: jest.fn().mockResolvedValue({ versions: [] }),
    createVersion: jest.fn().mockResolvedValue({ number: 1 }),
    compareVersions: jest.fn().mockResolvedValue({ changes: [] }),
    restoreVersion: jest.fn().mockResolvedValue({ number: 3 }),
    approveVersion: jest.fn().mockResolvedValue({ version: {} }),
    runQa: jest.fn().mockResolvedValue({ results: [] }),
    critic: jest.fn().mockResolvedValue({}),
  };
  const none = {} as never;
  const exec = new McpVideoStudioExecutor(studio as never, none, none, none, none, none, none, review as never);
  return { review, exec };
}

describe('Video Studio review MCP tools', () => {
  it('are in the catalogue, handled and tiered', () => {
    const { exec } = setup();
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const t of MCP_STUDIO_REVIEW_TOOLS) {
      expect(names.has(t.name)).toBe(true);
      expect(exec.handles(t.name)).toBe(true);
      expect(toolTierInfo(t.name)).toBeTruthy();
    }
  });

  it('apply comments is a dry run unless dryRun=false with confirm and ops', async () => {
    const { exec, review } = setup();
    await exec.dispatch(actor(), 'studio_apply_comments', { projectId: PROJECT });
    expect(review.planRevision).toHaveBeenCalledWith('org-1', expect.anything(), PROJECT, { commentIds: undefined });
    expect(review.applyRevision).not.toHaveBeenCalled();
    await expect(exec.dispatch(actor(), 'studio_apply_comments', { projectId: PROJECT, dryRun: false, ops: [{}] })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(exec.dispatch(actor(), 'studio_apply_comments', { projectId: PROJECT, dryRun: false, confirm: true })).rejects.toBeInstanceOf(BadRequestException);
    await exec.dispatch(actor(), 'studio_apply_comments', { projectId: PROJECT, dryRun: false, confirm: true, ops: [{ type: 'note' }], confirmCostUsd: 0.4 });
    expect(review.applyRevision).toHaveBeenCalledWith('org-1', expect.anything(), PROJECT, expect.objectContaining({ confirmCostUsd: 0.4 }));
  });

  it('comments check their fields; approve and restore need confirm', async () => {
    const { exec, review } = setup();
    await expect(exec.dispatch(actor(), 'studio_add_comment', { projectId: PROJECT, body: 'x', track: 'nope' })).rejects.toBeInstanceOf(BadRequestException);
    await exec.dispatch(actor(), 'studio_add_comment', { projectId: PROJECT, body: 'Music too loud', startMs: 1000, endMs: 3000, track: 'music' });
    expect(review.addComment).toHaveBeenCalled();
    await expect(exec.dispatch(actor(), 'studio_approve_version', { versionId: VERSION })).rejects.toBeInstanceOf(ForbiddenException);
    await exec.dispatch(actor(), 'studio_approve_version', { versionId: VERSION, confirm: true });
    expect(review.approveVersion).toHaveBeenCalled();
    await exec.dispatch(actor(), 'studio_restore_version', { versionId: VERSION, confirm: true });
    expect(review.restoreVersion).toHaveBeenCalled();
  });
});
