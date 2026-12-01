/**
 * Comment Assist (Social Media → Comment queue): other people's public posts to comment on, with
 * AI drafts. A person always posts the comment with the platform's own Post button; no tool here
 * posts anything on Instagram or Facebook. Dispatched by McpCommentAssistExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};
const OPEN_WRITE = {
  openWorldHint: true,
  readOnlyHint: false,
  destructiveHint: false,
};

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({
  name,
  scope,
  description,
  inputSchema,
  annotations,
});

export const MCP_COMMENT_ASSIST_TOOLS: McpToolDef[] = [
  tool(
    'get_comment_assist',
    'products.read',
    'Comment queue overview: settings (hashtags, competitors on/off, daily limit per person, notes for the AI), how many posts wait / were posted / skipped, comments posted today per person, this week, and the last search for posts with any errors.',
    obj({}),
    READ,
  ),
  tool(
    'update_comment_assist_settings',
    'products.write',
    'Change Comment queue settings (owner or admin). Only the fields you give change. enabled = look for posts by itself every 6 hours. hashtags = Instagram hashtags without # (max 10; Meta allows 30 different ones a week). dailyLimit = comments one person may post a day (5–40). guidance = notes for the AI writing the comments. Show the change to the owner first.',
    obj({
      enabled: B('Look for posts by itself every 6 hours'),
      hashtags: {
        type: 'array',
        items: { type: 'string' },
        description: 'Instagram hashtags, without #. Replaces the list.',
      },
      includeCompetitors: B("Queue the competitors' recent Instagram posts"),
      dailyLimit: N('Comments per person per day, 5–40 (default 25)'),
      guidance: S(
        'Notes for the AI, e.g. "we sell Makrana marble; never mention price"',
      ),
    }),
    WRITE,
  ),
  tool(
    'list_comment_queue',
    'products.read',
    'Posts in the comment queue, newest first: link, platform, where it came from (hashtag / competitor / manual), caption, the AI drafts, status (new / claimed / posted / skipped), the posted text and who posted it.',
    obj({
      status: S('new, claimed, posted or skipped (default all)'),
      limit: N('1–200, default 50'),
    }),
    READ,
  ),
  tool(
    'add_comment_post',
    'products.write',
    'Add one Instagram or Facebook post (its link) to the comment queue. caption and author help the AI write a better comment. Says so when the post is already queued or already commented on.',
    obj(
      {
        url: S('Link to the post'),
        caption: S('The post caption, if known'),
        author: S('The account that posted it, if known'),
      },
      ['url'],
    ),
    WRITE,
  ),
  tool(
    'next_comment_post',
    'products.write',
    'Take the next post to comment on for the signed-in person, with 3 AI comment drafts. Stops at the daily limit (reason=limit) or when the queue is empty (reason=empty). The person posts the comment themselves on the platform, then calls mark_comment_post.',
    obj({ platform: S('instagram or facebook (default both)') }),
    OPEN_WRITE,
  ),
  tool(
    'claim_comment_post',
    'products.write',
    'Take one queued post by id (instead of the next one), with AI drafts.',
    obj({ id: S('Queue item id') }, ['id']),
    OPEN_WRITE,
  ),
  tool(
    'redraft_comment_post',
    'products.write',
    'Write 3 new AI comment drafts for one queued post.',
    obj({ id: S('Queue item id') }, ['id']),
    OPEN_WRITE,
  ),
  tool(
    'mark_comment_post',
    'products.write',
    'Record what happened to a queued post: result=posted with the exact text the person posted, or result=skipped. Never call posted unless the person really posted the comment.',
    obj(
      {
        id: S('Queue item id'),
        result: S('posted or skipped', { enum: ['posted', 'skipped'] }),
        text: S('The comment text that was posted (required for posted)'),
        author: S('The account that made the post, if known'),
      },
      ['id', 'result'],
    ),
    WRITE,
  ),
  tool(
    'find_comment_posts',
    'products.write',
    "Look for posts now (owner or admin): Instagram hashtag posts and the competitors' recent posts, added to the queue. Returns how many were added and any errors in plain words.",
    obj({}),
    OPEN_WRITE,
  ),
];
