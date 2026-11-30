import { buildDefaultPlaybookSteps, defaultPlaybookName } from '../utils/default-playbook-steps.util.js';

describe('buildDefaultPlaybookSteps', () => {
  it('creates Home Buyer–style 9-step ladder with 2h first touch', () => {
    const steps = buildDefaultPlaybookSteps('architect_designer', 'Architect');
    expect(steps).toHaveLength(9);
    expect(steps[0].after_silent_hours).toBe(2);
    expect(steps[0].match_engagement_status_slugs).toEqual([
      'new_lead',
      'cold_new',
    ]);
    expect(steps[0].strategy).toBe('send_related_catalog');
    expect(steps[1].match_engagement_status_slugs).toEqual(['photo_silent']);
    expect(steps[3].strategy).toBe('ask_meeting');
    expect(steps[8].match_engagement_status_slugs).toEqual([]);
    expect(steps[0].caption_hint).toMatch(/Architect/i);
  });

  it('uses detailed international buyer English hints', () => {
    const steps = buildDefaultPlaybookSteps('international_buyer');
    expect(steps).toHaveLength(9);
    expect(steps[0].caption_hint).toMatch(/Mirror their language/i);
  });

  it('falls back to generic detailed hints for unknown slug', () => {
    const steps = buildDefaultPlaybookSteps('unknown_seg');
    expect(steps).toHaveLength(9);
    expect(steps[0].caption_hint).toMatch(/interest/i);
  });

  it('names playbooks from segment label', () => {
    expect(defaultPlaybookName('Home Buyer')).toBe('Home Buyer nurture');
  });
});
