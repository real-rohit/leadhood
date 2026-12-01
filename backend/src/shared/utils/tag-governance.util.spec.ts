import {
  DEFAULT_QUICK_NOTES,
  canCreateTags,
  keepAllowedTags,
  normalizeQuickNotes,
} from './tag-governance.util.js';

describe('tag-governance.util', () => {
  it('only owner, admin and super admin can create tags', () => {
    expect(canCreateTags('owner')).toBe(true);
    expect(canCreateTags('Admin')).toBe(true);
    expect(canCreateTags('super_admin')).toBe(true);
    expect(canCreateTags('manager')).toBe(false);
    expect(canCreateTags('agent')).toBe(false);
    expect(canCreateTags(undefined)).toBe(false);
  });

  it('keeps existing, catalog and system tags; rejects new ones', () => {
    const out = keepAllowedTags(
      ['Hot Lead'],
      ['hot lead', 'Italian Marble', 'speaking to someone else', 'spea', 'imported'],
      ['Italian Marble', 'Speaking to someone else'],
    );
    expect(out.tags).toEqual(['hot lead', 'Italian Marble', 'speaking to someone else', 'imported']);
    expect(out.rejected).toEqual(['spea']);
  });

  it('allows removing tags', () => {
    expect(keepAllowedTags(['A', 'B'], ['A'], []).tags).toEqual(['A']);
  });

  it('normalizes quick notes', () => {
    expect(normalizeQuickNotes([' Call not received ', 'call not received', '', 5, 'Busy'])).toEqual([
      'Call not received',
      'Busy',
    ]);
    expect(normalizeQuickNotes('nope')).toEqual([]);
  });

  it('default quick notes cover the common call outcomes', () => {
    expect(DEFAULT_QUICK_NOTES).toEqual(
      expect.arrayContaining(['Call not connected', 'Call disconnected', 'Number switched off', 'Out of coverage']),
    );
    expect(normalizeQuickNotes(DEFAULT_QUICK_NOTES)).toEqual(DEFAULT_QUICK_NOTES);
  });
});
