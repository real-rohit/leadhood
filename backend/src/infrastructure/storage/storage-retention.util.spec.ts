import {
  retentionCutoff,
  selectExpiredChatObjects,
} from './storage-retention.util.js';

const now = new Date('2026-09-30T00:00:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
const obj = (key: string, age: number) => ({
  key,
  sizeBytes: 10,
  lastModified: daysAgo(age),
});

describe('selectExpiredChatObjects', () => {
  const cutoff = retentionCutoff(now, 90);

  it('expires chat media older than the cutoff, oldest first', () => {
    const out = selectExpiredChatObjects(
      [
        obj('inbound/org/a.jpg', 91),
        obj('outbound/org/b.jpg', 120),
        obj('action-card/org/c.jpg', 95),
        obj('inbound/org/fresh.jpg', 89),
      ],
      cutoff,
    );
    expect(out.map((o) => o.key)).toEqual([
      'outbound/org/b.jpg',
      'action-card/org/c.jpg',
      'inbound/org/a.jpg',
    ]);
  });

  it('never touches product or ops media however old', () => {
    const out = selectExpiredChatObjects(
      [obj('products/org/p/x.jpg', 400), obj('ops/org/y.pdf', 400)],
      cutoff,
    );
    expect(out).toEqual([]);
  });
});
