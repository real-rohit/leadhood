import {
  labelsFromTagsUpdate,
  mergeLabelsAndTagsForBackfill,
  normalizeTagList,
  tagsFromLabelsUpdate,
  unionTagLists,
} from './labels-tags-sync.util.js';

describe('labels-tags-sync.util', () => {
  describe('normalizeTagList', () => {
    it('trims, drops empties, dedupes case-insensitively', () => {
      expect(normalizeTagList(['  VIP ', 'vip', '', 'Follow Up'])).toEqual([
        'VIP',
        'Follow Up',
      ]);
    });
  });

  describe('tagsFromLabelsUpdate', () => {
    it('keeps system tags and replaces user tags with labels', () => {
      expect(
        tagsFromLabelsUpdate(
          ['inbox-lead', 'Builder', 'Old Label'],
          ['Visit in Process', 'Follow Up'],
        ),
      ).toEqual(['inbox-lead', 'Visit in Process', 'Follow Up']);
    });

    it('does not invent system tags from labels alone', () => {
      expect(tagsFromLabelsUpdate([], ['VIP Client'])).toEqual(['VIP Client']);
    });
  });

  describe('labelsFromTagsUpdate', () => {
    it('mirrors non-system tags only', () => {
      expect(
        labelsFromTagsUpdate(['inbox-lead', 'indiamart', 'Visit in Process']),
      ).toEqual(['Visit in Process']);
    });
  });

  describe('union / backfill', () => {
    it('unions both sides', () => {
      expect(unionTagLists(['inbox-lead', 'A'], ['B', 'a'])).toEqual([
        'inbox-lead',
        'A',
        'B',
      ]);
    });

    it('backfill merges then derives labels without system tags', () => {
      expect(
        mergeLabelsAndTagsForBackfill(
          ['inbox-lead', 'Builder'],
          ['Visit in Process', 'Builder'],
        ),
      ).toEqual({
        tags: ['inbox-lead', 'Builder', 'Visit in Process'],
        labels: ['Builder', 'Visit in Process'],
      });
    });
  });
});
