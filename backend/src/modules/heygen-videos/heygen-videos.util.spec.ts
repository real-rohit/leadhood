import {
  buildToolArgs,
  estimateSeconds,
  pickList,
  pickString,
  remainingCredits,
  videoState,
} from './heygen-videos.util.js';
import { toolResultJson } from '../connected-apps/connected-apps.util.js';

describe('heygen video util', () => {
  it('estimates length from words', () => {
    expect(estimateSeconds('a b c d e f g h i j')).toBe(4);
    expect(estimateSeconds('hi')).toBe(3);
  });

  it('matches argument names to the tool schema and fills pinned fields', () => {
    const schema = {
      properties: { type: { const: 'avatar' }, avatar_id: {}, script: {}, voice_id: {}, aspect_ratio: {} },
      required: ['type', 'avatar_id'],
    };
    expect(
      buildToolArgs(schema, [
        { aliases: ['avatar_look_id', 'avatar_id'], value: 'look1' },
        { aliases: ['script', 'text'], value: 'Namaste' },
        { aliases: ['voice_id'], value: undefined },
        { aliases: ['resolution'], value: '1080p' },
      ]),
    ).toEqual({ avatar_id: 'look1', script: 'Namaste', type: 'avatar' });
    // No schema: first alias, empty values dropped.
    expect(buildToolArgs(null, [{ aliases: ['video_id', 'id'], value: 'v1' }, { aliases: ['x'], value: '' }])).toEqual({ video_id: 'v1' });
  });

  it('reads tool results: structured, text JSON, data wrapper and errors', () => {
    expect(toolResultJson({ structuredContent: { data: { video_id: 'v1', status: 'waiting' } } })).toEqual({ video_id: 'v1', status: 'waiting' });
    expect(toolResultJson({ content: [{ type: 'text', text: 'note' }, { type: 'text', text: '{"status":"completed","video_url":"https://x/v.mp4"}' }] }))
      .toEqual({ status: 'completed', video_url: 'https://x/v.mp4' });
    expect(pickList(toolResultJson({ content: [{ type: 'text', text: '{"data":[{"id":"l1"}],"has_more":false,"next_token":null}' }] }))).toEqual([{ id: 'l1' }]);
    expect(() => toolResultJson({ isError: true, content: [{ type: 'text', text: 'Insufficient credits' }] })).toThrow('Insufficient credits');
  });

  it('picks ids and states', () => {
    expect(pickString({ data: { video_id: 'v9' } }, ['video_id', 'data.video_id'])).toBe('v9');
    expect(videoState('waiting')).toBe('pending');
    expect(videoState('completed')).toBe('completed');
    expect(videoState('weird')).toBe('unknown');
  });

  it('reads remaining credits for each billing type', () => {
    expect(remainingCredits({ billing_type: 'subscription', subscription: { credits: { premium_credits: { remaining: 480 } } } })).toEqual({ unit: 'credits', value: 480 });
    expect(remainingCredits({ billing_type: 'wallet', wallet: { currency: 'usd', remaining_balance: 4.5 } })).toEqual({ unit: 'usd', value: 4.5 });
    expect(remainingCredits(null)).toBeNull();
  });
});

describe('buildToolArgs camelCase / oneOf schemas', () => {
  it('matches avatarId when the tool lists camelCase names', () => {
    const { buildToolArgs } = require('./heygen-videos.util');
    expect(
      buildToolArgs({ properties: { avatarId: {}, script: {} }, required: ['avatarId'] }, [
        { aliases: ['avatar_id', 'look_id'], value: 'look1' },
        { aliases: ['script'], value: 'Hi' },
      ]),
    ).toEqual({ avatarId: 'look1', script: 'Hi' });
  });
  it('reads fields listed inside oneOf', () => {
    const { buildToolArgs } = require('./heygen-videos.util');
    expect(
      buildToolArgs({ oneOf: [{ properties: { avatarId: {} } }] }, [{ aliases: ['avatar_id'], value: 'x' }]),
    ).toEqual({ avatarId: 'x' });
  });
});
