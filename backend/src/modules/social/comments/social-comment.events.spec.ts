import {
  parseFacebookCommentChange,
  parseInstagramCommentChange,
} from './social-comment.events.js';

describe('comment webhook parsing', () => {
  it('reads a Facebook Page comment', () => {
    const c = parseFacebookCommentChange({
      field: 'feed',
      value: {
        item: 'comment',
        verb: 'add',
        comment_id: '111_222',
        post_id: '111_100',
        parent_id: '111_100',
        message: 'Need 5000 sq ft',
        from: { id: '999', name: 'Asha Rao' },
        created_time: 1790000000,
      },
    });
    expect(c).toMatchObject({
      externalId: '111_222',
      postExternalId: '111_100',
      parentExternalId: null,
      authorExternalId: '999',
      authorName: 'Asha Rao',
      text: 'Need 5000 sq ft',
    });
    expect(c?.commentedAt.getTime()).toBe(1790000000 * 1000);
  });

  it('keeps the parent of a reply and skips non-comment events', () => {
    const reply = parseFacebookCommentChange({
      field: 'feed',
      value: {
        item: 'comment',
        verb: 'add',
        comment_id: 'c2',
        post_id: 'p1',
        parent_id: 'c1',
        message: 'ok',
        from: { id: '1' },
      },
    });
    expect(reply?.parentExternalId).toBe('c1');
    expect(
      parseFacebookCommentChange({
        field: 'feed',
        value: { item: 'like', verb: 'add' },
      }),
    ).toBeNull();
    expect(
      parseFacebookCommentChange({
        field: 'feed',
        value: {
          item: 'comment',
          verb: 'remove',
          comment_id: 'x',
          message: 'y',
        },
      }),
    ).toBeNull();
  });

  it('reads an Instagram comment', () => {
    const c = parseInstagramCommentChange({
      field: 'comments',
      value: {
        id: '1789',
        text: 'Price?',
        from: { id: '55', username: 'asha.r' },
        media: { id: 'm1', media_product_type: 'FEED' },
      },
    });
    expect(c).toMatchObject({
      externalId: '1789',
      postExternalId: 'm1',
      authorExternalId: '55',
      authorUsername: 'asha.r',
      text: 'Price?',
    });
    expect(
      parseInstagramCommentChange({ field: 'mentions', value: {} }),
    ).toBeNull();
  });
});
