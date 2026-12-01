import { BadRequestException } from '@nestjs/common';
import type { StudioReviewService } from '../video-studio/review/studio-review.service.js';
import type { StudioActor } from '../video-studio/video-studio.service.js';
import { MCP_STUDIO_REVIEW_TOOLS } from './mcp-video-studio-review.tools.js';
import { requireConfirm } from './mcp-tool.util.js';

export const STUDIO_REVIEW_TOOL_NAMES = new Set(MCP_STUDIO_REVIEW_TOOLS.map((t) => t.name));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRACKS = ['aroll', 'broll', 'captions', 'overlays', 'voice', 'music'];

function uuid(v: unknown, label: string): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!UUID.test(s)) throw new BadRequestException(`${label} must be a valid id (uuid)`);
  return s;
}
const optNum = (v: unknown, label: string): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequestException(`${label} must be a number`);
  return v;
};
const optText = (v: unknown, label: string, max: number): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new BadRequestException(`${label} must be text`);
  if (v.length > max) throw new BadRequestException(`${label} can be at most ${max} characters`);
  return v;
};
const idList = (v: unknown, label: string): string[] | undefined => {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw new BadRequestException(`${label} must be a list of ids`);
  return v.map((x) => uuid(x, label));
};

/** The review tools (the caller already checked the module and permission). */
export async function dispatchStudioReviewTool(
  review: StudioReviewService,
  org: string,
  who: StudioActor,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case 'studio_list_comments':
      return review.listComments(org, uuid(args.projectId, 'projectId'));
    case 'studio_add_comment': {
      const track = optText(args.track, 'track', 20);
      if (track && !TRACKS.includes(track)) throw new BadRequestException(`track must be one of: ${TRACKS.join(', ')}`);
      const body = optText(args.body, 'body', 4000);
      if (!body?.trim()) throw new BadRequestException('body is required');
      return review.addComment(org, who, uuid(args.projectId, 'projectId'), {
        body,
        startMs: optNum(args.startMs, 'startMs'),
        endMs: optNum(args.endMs, 'endMs'),
        x: optNum(args.x, 'x'),
        y: optNum(args.y, 'y'),
        track: track as never,
        clipId: optText(args.clipId, 'clipId', 60),
        parentId: args.parentId === undefined || args.parentId === null ? undefined : uuid(args.parentId, 'parentId'),
      } as never);
    }
    case 'studio_resolve_comment': {
      const status = optText(args.status, 'status', 10);
      if (status && status !== 'open' && status !== 'resolved')
        throw new BadRequestException('status must be open or resolved');
      return review.updateComment(org, who, uuid(args.commentId, 'commentId'), {
        status: status as 'open' | 'resolved' | undefined,
        body: optText(args.body, 'body', 4000),
      } as never);
    }
    case 'studio_delete_comment':
      requireConfirm(args, 'studio_delete_comment');
      return review.deleteComment(org, who, uuid(args.commentId, 'commentId'));
    case 'studio_apply_comments': {
      const projectId = uuid(args.projectId, 'projectId');
      const commentIds = idList(args.commentIds, 'commentIds');
      if (args.dryRun !== false)
        return review.planRevision(org, who, projectId, {
          commentIds,
          ...(Array.isArray(args.ops) && args.ops.length ? { ops: args.ops } : {}),
        });
      requireConfirm(args, 'studio_apply_comments');
      if (!Array.isArray(args.ops) || !args.ops.length)
        throw new BadRequestException('Send the ops from the dry-run plan');
      const cost = optNum(args.confirmCostUsd, 'confirmCostUsd');
      if (cost !== undefined && cost < 0) throw new BadRequestException('confirmCostCredits must be 0 or more.');
      return review.applyRevision(org, who, projectId, {
        ops: args.ops,
        confirmCostUsd: cost,
        commentIds,
        note: optText(args.note, 'note', 500),
      } as never);
    }
    case 'studio_list_versions':
      return review.listVersions(org, uuid(args.projectId, 'projectId'));
    case 'studio_save_version':
      return review.createVersion(org, who, uuid(args.projectId, 'projectId'), optText(args.note, 'note', 500) ?? null);
    case 'studio_compare_versions': {
      const a = optNum(args.a, 'a');
      const b = optNum(args.b, 'b');
      if (!a || !b) throw new BadRequestException('a and b are version numbers');
      return review.compareVersions(org, uuid(args.projectId, 'projectId'), a, b);
    }
    case 'studio_restore_version':
      requireConfirm(args, 'studio_restore_version');
      return review.restoreVersion(org, who, uuid(args.versionId, 'versionId'));
    case 'studio_approve_version':
      requireConfirm(args, 'studio_approve_version');
      return review.approveVersion(org, who, uuid(args.versionId, 'versionId'));
    case 'studio_run_qa':
      return review.runQa(org, who, uuid(args.projectId, 'projectId'));
    case 'studio_run_critic':
      return review.critic(org, who, uuid(args.projectId, 'projectId'));
    default:
      throw new BadRequestException(`Unknown tool ${name}`);
  }
}
